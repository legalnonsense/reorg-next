import { parentPort, workerData, type MessagePort } from "node:worker_threads"
import { parseDocument, ProjectionError, type Snapshot } from "../index.js"
import { snapshots as validate } from "../data.js"
import {readReorg} from "../language/reader.js"
import {selectFiles} from "./source-files.js"
import {digest} from "../org/wire.js"
import { basename } from "node:path"
import { orgLibraryInputs, readOrg, OrgError, describe } from "../org/index.js"
import { checked, Problem, readText, requireInput, type Inputs } from "./config.js"

import {verifyLayout,type Plan} from "../org/entries.js"
import {provide,type Request} from "./entry-provider.js"

const {inputs,plan,today}=workerData as {inputs:Inputs,plan?:Plan,today:string}
const port = parentPort!
const controller = new AbortController()
// Describe observed paths without sending field values. An empty component
// denotes an array element. Bound the vocabulary of unstructured inputs.
function fieldPaths(s:Snapshot, org:boolean) {
  const paths=new Set<string>()
  function visit(value:unknown, path:string[]) {
    if(!value || typeof value!=="object" || path.length>16 || paths.size>=4096) return
    if(Array.isArray(value)){
      const next=[...path,""]
      paths.add(JSON.stringify(next))
      for(const v of value) visit(v,next)
    } else for(const [key,v] of Object.entries(value)){
      if(paths.size>=4096) break
      const next=[...path,key]
      paths.add(JSON.stringify(next))
      visit(v,next)
    }
  }
  if(org) {
    const slot={day:"date",time:"time"}
    const stamp={...slot,endTime:"time",raw:"string",active:true,cookies:[]}
    const range={kind:"range",form:"pair",raw:"string",tokens:[stamp],slots:[slot]}
    visit({...describe.fields,sourceLine:1,descendantClockMinutes:0,clockedMinutes:0,category:"",clocks:[{minutes:0}],
      active:[stamp],inactive:[stamp],activeRanges:[range],inactiveRanges:[range],agendaSlots:[slot],
      hasTodo:false,isOpen:false,isDone:false,subtreeMinutes:0,activeDays:[""],hasTime:false,
      hasDate:false,isScheduled:false,isOverdue:false,
      scheduled:stamp,deadline:stamp,closed:stamp,agendaPoints:[stamp],timestamps:[stamp],file:{name:"",stem:""}},[])
  }
  for(const item of s.records) visit(item.fields,[])
  return Array.from(paths,str=>JSON.parse(str) as string[])
}
async function load(inputs: Inputs,change?:Plan) {
  const snapshotAliases=new Map<string,string[]>()
  const sources: Record<string, Snapshot> = Object.create(null)
  let remaining = 16 << 20
  for (const pin of inputs.snapshots) {
    const raw = await readText(pin,remaining)
    remaining -= Buffer.byteLength(raw)
    const parsed = parseDocument(raw)
    // A plain JSON array supplies one record per object. Snapshot maps keep
    // their explicit identities and aliases.
    const data=Array.isArray(parsed)?{[basename(pin.path)+"-"+digest(pin.canonical).slice(0,12)]:{
      adapter:"json",key:digest(pin.canonical),revision:digest(raw),
      records:parsed.map((fields,id)=>({id,fields}))
    }}:parsed
    requireInput(data && typeof data === "object" && !Array.isArray(data), "Expected an alias-to-snapshot object")
    snapshotAliases.set(pin.canonical,Object.keys(data))
    for (const [alias,snap] of Object.entries(data)) {
      requireInput(!Object.hasOwn(sources,alias), "Duplicate source alias")
      sources[alias] = snap as Snapshot
    }
  }
  // Reuse the same validation as project before committing a whole generation.
  validate(sources,new Set(Object.keys(sources)),new WeakMap())
  const entries = await Promise.all(inputs.org.map(async ({file,alias,settings,key}) => {
    requireInput(!Object.hasOwn(sources,alias), "Duplicate source alias")
    return [alias,{file:await checked(file),settings,key}] as const
  }))
  const batch = entries.length ? await readOrg(Object.fromEntries(entries),
    {signal:controller.signal,emacs:process.env.EMACS},change?.changes) : undefined
  if(change && batch) verifyLayout(batch,change.layout)
  const native=batch && orgLibraryInputs(batch,Object.fromEntries(inputs.org.map(({alias,file})=>[alias,basename(file.path)])),today)
  Object.assign(sources,batch?.snapshots)
  requireInput(Object.keys(sources).length || inputs.selection?.roots.length, "No snapshots supplied")
  const editable=new Set(inputs.org.filter(x=>x.editable).map(x=>x.alias))
  const info = Object.entries(sources).map(([alias,s])=>({alias,adapter:s.adapter,revision:s.revision,editable:editable.has(alias),
    ...(batch?.snapshots[alias] && {filename:basename(inputs.org.find(f=>f.alias===alias)!.file.path),
      keywords:batch.metadata[s.key].todos}),
    ...(editable.has(alias) && {
      externalCompletion:inputs.org.find(f=>f.alias===alias)!.externalCompletion,
      openKeywords:batch!.metadata[s.key].sequences.flatMap(seq=>seq.open)}),
    count:s.records.length, fields:fieldPaths(native?.snapshots[alias]??s,!!batch && Object.hasOwn(batch.snapshots,alias))}))
  // Retain the read-only batch here. Only data goes over the worker port.
  const durable = new Set<string>()
  for (const [,s] of Object.entries(batch?.snapshots ?? {}))
    for (const row of s.records) if (row.fields.orgId) durable.add(JSON.stringify([s.adapter,s.key,row.id]))
  return {sources, durable, batch, info, native, editable,snapshotAliases}
}

type Loaded=Awaited<ReturnType<typeof load>>
function combine(base:Loaded,extra?:Loaded,fileGroups?:string[][],listings=new Map<string,Snapshot>()){
  for(const alias of Object.keys(extra?.sources??{}))
    requireInput(!Object.hasOwn(base.sources,alias),"Duplicate source alias "+alias)
  const sources={...base.sources,...extra?.sources}
  const listingInfo=[]
  for(const [alias,s] of listings){
    requireInput(!Object.hasOwn(sources,alias),"Duplicate source alias")
    sources[alias]=s
    listingInfo.push({alias,adapter:s.adapter,revision:s.revision,selectedByPath:true,
      filename:String(s.records[0].fields.name),count:1,fields:fieldPaths(s,false)})
  }
  const native={
    snapshots:{...base.native?.snapshots,...extra?.native?.snapshots},
    descriptors:{...base.native?.descriptors,...extra?.native?.descriptors}
  }
  const durable=new Set([...base.durable,...extra?.durable??[]])
  const warnings=[...base.batch?.warnings??[],...extra?.batch?.warnings??[]].map(d=>d.code+" · "+d.message)
  return {payload:{sources,native,durable,editable:base.editable,fileGroups},
    info:[...base.info,...listingInfo,...(extra?.info??[]).map(s=>({...s,selectedByPath:true}))],warnings}
}

let retained:Loaded
let current:ReturnType<typeof combine>
let selection="[]"
// Keep the configured batch (including edit authority) independent of
// read-only files selected by a draft. Reload drops both caches.
const cache=new Map<string,ReturnType<typeof combine>>()
async function select(text:string){
  const doc=text?readReorg(text):undefined
  const groups=doc?.diagnostics.length?[]:doc?.fileGroups??[]
  const key=JSON.stringify(groups)
  if(key===selection)return {}
  let next=cache.get(key)
  if(!next){
    if(!groups.length)next=combine(retained)
    else {
      const {extra,aliases,listings}=await selectFiles(inputs,groups)
      const added=extra.org.length || extra.snapshots.length?await load(extra):undefined
      const files=new Map([...retained.snapshotAliases,...added?.snapshotAliases??[]])
      next=combine(retained,added,aliases(files),listings)
    }
  }
  cache.delete(key)
  cache.set(key,next)
  if(cache.size>2)cache.delete(cache.keys().next().value!)
  current=next
  selection=key
  return {changed:true,dynamic:groups.length>0,info:current.info,warnings:current.warnings}
}
function failure(error:unknown){
  return {error:error instanceof OrgError || error instanceof ProjectionError ?
    error.diagnostic.code+" · "+error.message : error instanceof Problem ? error.message : "Cannot load source files"}
}
port.on("message", (target: MessagePort | "cancel" | {select:string} | {reply:MessagePort,request:Request}) => {
  if (target === "cancel") controller.abort()
  else if ("select" in target) {
    void select(target.select).then(value=>port.postMessage(value),e=>port.postMessage(failure(e)))
  } else if ("reply" in target) {
    const {reply,request}=target
    void provide(retained.batch,inputs,request).then(value=>reply.postMessage({value}),
      e=>reply.postMessage({error:e instanceof OrgError || e instanceof Problem?e.message:"Cannot inspect Org file. Check permissions and reload."}))
      .finally(()=>reply.close())
  } else if (current) {
    target.postMessage({...current.payload,start:performance.now()})
    target.close()
  }
})
load(inputs,plan).then(result => {
  retained = result
  current=combine(result)
  port.postMessage({info:current.info,timings:result.batch?.timings,warnings:current.warnings})
}).catch(error=>port.postMessage(failure(error)))
