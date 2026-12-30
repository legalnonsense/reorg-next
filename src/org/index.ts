import type { Fields, Origin, RecordKey, Snapshot } from "../index.js"
import { acquire, str, check, map, exchange, fail, OrgError, decode, digest, list, type Input } from "./wire.js"
import type { Options, Source } from "./wire.js"
import { normalize } from "./normalize.js"

export { OrgError }
export type { Options, Settings, Source, Issue, Span } from "./wire.js"

function freeze<T>(value: T, depth = 0): T {
  if (typeof value === "number") check(Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value)), "Invalid numeric value")
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    check(depth <= 512, "Nesting exceeds JSON depth limit")
    for (const v of Object.values(value)) freeze(v, depth+1)
    Object.freeze(value)
  }
  return value
}

export const describe = freeze({
  adapter:"org", version:1, capabilities:["snapshot","lookup"],
  fields:{
    order:"number", level:"number", parentId:"string|null", outlinePath:"string[]",
    headingLine:"string", title:"string", orgId:"string?", commented:"boolean", archived:"boolean",
    todo:"string?", todoType:"string?", priority:"string?", effectivePriority:"string",
    localTags:"string[]", tags:"string[]", propertyEntries:"object[]", properties:"object",
    localProperties:"object", inheritedProperties:"object", file:"object",
    sectionText:"string", body:"string", drawers:"object[]", events:"object[]"
  }
})

// Proposed bytes are supplied only by the authorized source provider. The
// disk revision must still match before we even parse a candidate generation.
export type Replacement={alias:string, before:Uint8Array, after:Uint8Array}
export async function readOrg(request: Record<string, Source>, options: Options = {}, proposed:Replacement[] = []) {
  const start = performance.now()
  const {maxInputBytes = 16 * 1024 * 1024, maxSlots = 100_000, signal} = options
  for (const n of [maxInputBytes,maxSlots,options.maxReplyBytes ?? 0,options.timeoutMs ?? 0])
    if (!Number.isSafeInteger(n) || n < 0 || n > 2_147_483_647) fail("LIMIT","Invalid adapter limit")
  if (signal?.aborted) fail("CANCELLED","Read cancelled")
  const {inputs,aliases} = await acquire(request,maxInputBytes).catch(e => {
    if (e instanceof OrgError) throw e
    return fail("SOURCE","Cannot open or read the requested local file")
  })
  for(const change of proposed) {
    const input=inputs.get(aliases.get(change.alias)!)
    if(!input || !input.bytes.equals(change.before)) fail("STALE","Org file changed outside this session. Reload and review.")
    const bytes=Buffer.from(change.after)
    inputs.set(input.key,{...input,...decode(bytes,input.key),hash:digest(bytes)})
  }
  if([...inputs.values()].reduce((n,i)=>n+i.bytes.length,0)>maxInputBytes) fail("INPUT_LIMIT","Input byte limit exceeded")
  return parseInputs(inputs,aliases,options,start,maxSlots)
}

async function parseInputs(inputs:Map<string,Input>,aliases:Map<string,string>,options:Options,start:number,maxSlots:number) {
  const acquired = performance.now()
  const {backend, results, warnings, parseMs, readerMs, received, replyBytes} = await exchange(inputs,options)
  const decoded = performance.now()
  const files = new Map<string, ReturnType<typeof normalize>>()
  const budget = {remaining:maxSlots}
  const seen = new Set<string | number>()
  for (const result of results) {
    const input = inputs.get(String(result.key))!
    const data = normalize(input,result,backend,budget,warnings)
    for (const row of data.snapshot.records) if (row.fields.orgId) {
      if (seen.has(row.id)) warnings.push({code:"AMBIGUOUS_ID",key:input.key,
        message:"Unqualified Org ID occurs in multiple sources",span:row.origins?.find(o => o.path[0] === "orgId")?.spans?.[0]})
      seen.add(row.id)
    }
    files.set(input.key,freeze(data))
  }
  const snapshots: Record<string,Snapshot> = Object.fromEntries(
    Array.from(aliases,([alias,key]) => [alias,files.get(key)!.snapshot]))
  const metadata = Object.fromEntries(Array.from(inputs,([key,input],i) => [key,{
    sequences:list(results[i].sequences??[]).map(raw=>{
      const seq=map(raw)
      return {open:list(seq.open).map(str),done:list(seq.done).map(str)}
    }),
    todos:list(results[i].todoKeywords??[]).map(str), priorities:list(results[i].priorities??[]).map(str),
    settings:input.settings, hash:input.hash, preamble:files.get(key)!.preamble, properties:files.get(key)!.publicProperties
  }]))
  function lookup(record: RecordKey, revision: string, target: Origin["path"] | string = []) {
    const [adapter,key,id] = record
    const source = files.get(key)?.snapshot
    if (adapter !== "org" || !source) return {status:"unavailable" as const}
    if (source.revision !== revision) return {status:"stale" as const}
    const row = source.records.find(r => r.id === id)
    const matches = row?.origins?.filter(o => typeof target === "string" ?
      target === o.objectId : JSON.stringify(o.path) === JSON.stringify(target)) ?? []
    if (matches.length !== 1 || !matches[0].spans?.length)
      return {status:matches.length > 1 ? "ambiguous" as const : "unavailable" as const}
    const origin = matches[0]
    const bytes = inputs.get(key)!.bytes
    return {status:"ok" as const, origin, slices:origin.spans!.map(([a,b]) => Buffer.from(bytes.subarray(a,b)))}
  }
  freeze(snapshots)
  freeze(metadata)
  const timings = { inputMs:acquired-start, parseMs, extractMs:readerMs-parseMs,
    processAndTransportMs:received-acquired-readerMs, jsonMs:decoded-received,
    normalizeMs:performance.now()-decoded, replyBytes }
  // The source worker owns the bytes. Return copies, never mutable views.
  function original(key:string,revision:string) {
    if(files.get(key)?.snapshot.revision!==revision) fail("STALE","Entry revision expired")
    return Buffer.from(inputs.get(key)!.bytes)
  }
  return {snapshots, metadata, backend:freeze(backend), warnings:freeze(warnings), timings, lookup, original}
}

// Opt-in enrichment of retained snapshots. Descendants are not available in
// a single record expression. Index their clock contribution once in postorder.
export function orgLibraryInputs(batch:Awaited<ReturnType<typeof readOrg>>, names:Record<string,string>={},
  today=new Intl.DateTimeFormat("sv-SE").format(new Date())) {
  const descriptors=Object.fromEntries(Object.entries(batch.snapshots).map(([alias,s])=>{
    const name=Object.hasOwn(names,alias) ? names[alias] : alias
    if (!name || /[\/\\]/.test(name)) fail("SOURCE","Expected a public basename")
    return [alias,{name,properties:batch.metadata[s.key].properties}]
  }))
  const snapshots:Record<string,Snapshot>=Object.fromEntries(Object.entries(batch.snapshots).map(([alias,s])=>{
    const minutes=new Map<string|number,number>()
    for (let i=s.records.length-1;i>=0;i--) {
      const {fields,id}=s.records[i]
      if (fields.parentId===null) continue
      const parent=str(fields.parentId)
      let n=(minutes.get(parent)??0)+(minutes.get(id)??0)
      for (const event of fields.events as Fields[])
        if (event.kind==="clock" && typeof event.minutes==="number") n+=event.minutes
      check(Number.isSafeInteger(n),"Clock total overflow")
      minutes.set(parent,n)
    }
    // Heading origins are ordered byte offsets. One forward pass gives
    // read-only and editable entries the same one-based source locations.
    const original=batch.original(s.key,s.revision)
    let offset=0,sourceLine=1
    const records=s.records.map(r=>{
      const start=r.origins?.find(o=>!o.path.length)?.spans?.[0]?.[0]
      if(start!==undefined)while(offset<start)if(original[offset++]===10)sourceLine++
      const f=r.fields,events=f.events as Fields[],file=descriptors[alias]
      const stem=file.name.replace(/\.[^.]+$/,"")
      const clocks:Fields[]=[],timestamps:Fields[]=[],agendaPoints:Fields[]=[]
      const active:Fields[]=[],inactive:Fields[]=[],activeRanges:Fields[]=[],inactiveRanges:Fields[]=[],agendaSlots:Fields[]=[]
      const activeDays=new Set<string>()
      const descendantClockMinutes=minutes.get(r.id)??0
      const fields:Fields={...f,...(start===undefined?{}:{sourceLine}),descendantClockMinutes,active,inactive,activeRanges,inactiveRanges,agendaSlots,
        hasTodo:f.todo!==undefined,isOpen:f.todoType==="todo",isDone:f.todoType==="done",
        category:(f.properties as Fields).CATEGORY??file.properties.CATEGORY??stem,
        file:{...f.file as Fields,name:file.name,stem},clocks,timestamps,agendaPoints}
      // Preserve identity across field aliases, including nested range endpoints and slots.
      const origins=[...r.origins??[]]
      const byPath=new Map(origins.map(o=>[JSON.stringify(o.path),o]))
      function link(path:Origin["path"],i:number,...suffix:Origin["path"]) {
        const o=byPath.get(JSON.stringify(["events",i,...suffix]))
        if(o)origins.push({...o,path,derived:true})
      }
      let total=0
      const planning=new Map<string,number>()
      events.forEach((event,i)=>{
        if(event.kind==="clock"){
          link(["clocks",clocks.length],i)
          clocks.push(event)
          if(typeof event.minutes==="number")total+=event.minutes
          return
        }
        const tokens=event.tokens as Fields[]
        tokens.forEach((token,j)=>{link(["timestamps",timestamps.length],i,"tokens",j);timestamps.push(token)})
        const kind=String(event.kind)
        // Match the Org library selectors. Calendar slots and ordinary
        // timestamps have different inclusion rules for planning and metadata.
        if(["scheduled","deadline","active","range"].includes(kind)){
          for(const [j,slot] of (event.slots as Fields[]).entries()){
            link(["agendaSlots",agendaSlots.length],i,"slots",j)
            agendaSlots.push(slot)
          }
        }
        if(["scheduled","deadline","closed"].includes(kind)){
          if(!planning.has(kind) && tokens.length){
            fields[kind]=tokens[0]
            planning.set(kind,i)
            link([kind],i,"tokens",0)
          }
          return
        }
        if((event.context as Fields).place==="planning" || kind==="diary")return
        const name=tokens[0].active?"active":"inactive"
        if(tokens[0].active){
          const dates=event.form==="pair"?event.slots as Fields[]:tokens
          for(const stamp of dates)if(typeof stamp.day==="string")activeDays.add(stamp.day)
        }
        if(event.form==="pair"){
          const ranges=tokens[0].active?activeRanges:inactiveRanges
          const path=[name+"Ranges",ranges.length]
          link(path,i)
          for(const key of ["tokens","slots"])
            for(const j of (event[key] as Fields[]).keys())link([...path,key,j],i,key,j)
          ranges.push(event)
        }else{
          const singles=tokens[0].active?active:inactive
          link([name,singles.length],i,"tokens",0)
          singles.push(tokens[0])
          if(tokens[0].active){
            link(["agendaPoints",agendaPoints.length],i,"tokens",0)
            agendaPoints.push(tokens[0])
          }
        }
      })
      for(const k of ["deadline","scheduled"])if(planning.has(k)){
        link(["agendaPoints",agendaPoints.length],planning.get(k)!,"tokens",0)
        agendaPoints.push(fields[k] as Fields)
      }
      fields.activeDays=[...activeDays]
      fields.hasDate=agendaSlots.length>0
      fields.hasTime=agendaSlots.some(slot=>typeof slot.time==="string")
      fields.isScheduled=planning.has("scheduled")
      const due=(fields.deadline as Fields|undefined)?.day
      fields.isOverdue=!fields.isDone && typeof due==="string" && due<today
      fields.clockedMinutes=total
      fields.subtreeMinutes=total+descendantClockMinutes
      return {...r,fields,origins}
    })
    return [alias,{...s,records}]
  }))
  return freeze({snapshots,descriptors})
}
