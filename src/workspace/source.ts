import { parentPort, workerData, type MessagePort } from "node:worker_threads"
import { parseDocument, ProjectionError, type Snapshot } from "../index.js"
import { snapshots as validate } from "../data.js"
import { basename } from "node:path"
import { orgLibraryInputs, readOrg, OrgError, describe } from "../org/index.js"
import { checked, Problem, readText, requireInput, type Inputs } from "./config.js"

import {verifyLayout,type Plan} from "../org/entries.js"
import {provide,type Request} from "./entry-provider.js"

const {inputs,plan}=workerData as {inputs:Inputs,plan?:Plan}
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
    const stamp={day:"date",time:"time",raw:"string",active:true}
    visit({...describe.fields,descendantClockMinutes:0,clockedMinutes:0,category:"",clocks:[{minutes:0}],
      scheduled:stamp,deadline:stamp,closed:stamp,agendaPoints:[stamp],timestamps:[stamp],file:{name:"",stem:""}},[])
  }
  for(const item of s.records) visit(item.fields,[])
  return Array.from(paths,str=>JSON.parse(str) as string[])
}
async function load(inputs: Inputs) {
  const sources: Record<string, Snapshot> = Object.create(null)
  let remaining = 16 << 20
  for (const pin of inputs.snapshots) {
    const raw = await readText(pin,remaining)
    remaining -= Buffer.byteLength(raw)
    const data = parseDocument(raw)
    requireInput(data && typeof data === "object" && !Array.isArray(data), "Expected an alias-to-snapshot object")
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
    {signal:controller.signal,emacs:process.env.EMACS},plan?.changes) : undefined
  if(plan && batch) verifyLayout(batch,plan.layout)
  const native=batch && orgLibraryInputs(batch,Object.fromEntries(inputs.org.map(({alias,file})=>[alias,basename(file.path)])))
  Object.assign(sources,batch?.snapshots)
  requireInput(Object.keys(sources).length, "No snapshots supplied")
  const editable=new Set(inputs.org.filter(x=>x.editable).map(x=>x.alias))
  const info = Object.entries(sources).map(([alias,s])=>({alias,adapter:s.adapter,revision:s.revision,editable:editable.has(alias),
    ...(editable.has(alias) && {filename:basename(inputs.org.find(f=>f.alias===alias)!.file.path),
      externalCompletion:inputs.org.find(f=>f.alias===alias)!.externalCompletion,
      openKeywords:batch!.metadata[s.key].sequences.flatMap(seq=>seq.open)}),
    count:s.records.length, fields:fieldPaths(native?.snapshots[alias]??s,!!batch && Object.hasOwn(batch.snapshots,alias))}))
  // Retain the read-only batch here. Only data goes over the worker port.
  const durable = new Set<string>()
  for (const [,s] of Object.entries(batch?.snapshots ?? {}))
    for (const row of s.records) if (row.fields.orgId) durable.add(JSON.stringify([s.adapter,s.key,row.id]))
  return {sources, durable, batch, info, native, editable}
}

let retained: Awaited<ReturnType<typeof load>> | undefined
port.on("message", (target: MessagePort | "cancel" | {reply:MessagePort,request:Request}) => {
  if (target === "cancel") controller.abort()
  else if ("reply" in target) {
    const {reply,request}=target
    void provide(retained?.batch,inputs,request).then(value=>reply.postMessage({value}),
      e=>reply.postMessage({error:e instanceof OrgError || e instanceof Problem?e.message:"Cannot inspect Org file. Check permissions and reload."}))
      .finally(()=>reply.close())
  } else if (retained) {
    target.postMessage({editable:retained.editable,sources:retained.sources,native:retained.native,durable:retained.durable,start:performance.now()})
    target.close()
  }
})
load(inputs).then(result => {
  retained = result
  port.postMessage({info:result.info, timings:result.batch?.timings,
    warnings:result.batch?.warnings.map(d=>d.code+" · "+d.message) ?? []})
}).catch(error => port.postMessage({error:error instanceof OrgError || error instanceof ProjectionError ?
  error.diagnostic.code+" · "+error.message : error instanceof Problem ? error.message : "Cannot load source files"}))
