import { parentPort, workerData, type MessagePort } from "node:worker_threads"
import { project, parseDocument, ProjectionError, type Snapshot } from "../index.js"
import { LanguageError, type RunOptions } from "../language/index.js"
import type { DraftInput, Interaction, Language } from "./protocol.js"
import { RetainedInputs } from "../data.js"
import { nativeTable } from "./native.js"
import { Problem } from "./config.js"
import type {EntryRef} from "../org/entry-model.js"
import { flatten, functions, maxTableBytes,type Capture } from "./table.js"

const port = parentPort!
const input: MessagePort = workerData
input.once("message", ({sources,durable,start,native,editable}: {
  editable:Set<string>,
  sources: Record<string,Snapshot>, durable: Set<string>, start:number, native?:{snapshots:Record<string,Snapshot>,descriptors:RunOptions["descriptors"]}
}) => {
  input.close()
  port.postMessage({cloneMs:performance.now()-start})
  const enriched={...sources,...native?.snapshots}
  const states=new Map<string,Map<string|number,string>>()
  for(const [alias,s] of Object.entries(sources)) if(s.adapter==="org" && editable.size)
    states.set(alias,new Map(s.records.map(r=>[r.id,String(r.fields.todoType??"none")])))
  let retained:RetainedInputs|undefined
  port.on("message", ({draft,flag,interaction,env}:{
    draft:DraftInput,flag:Int32Array,interaction?:Interaction,env:Pick<Language,"libraries"|"today">
  }) => {
    const {text}=draft
    const cancelled = () => Atomics.load(flag,0) !== 0
    try {
      const begin = performance.now()
      let finished=0
      // Keep the qualified identities in the host, keyed by actual view rows.
      const entries=new Map<string,EntryRef>()
      const capture:Capture|undefined=editable.size?(leaf,row)=>{
        const detail=row[4]??={kind:"leaf"}
        detail.source=leaf.source
        detail.taskState=states.get(leaf.source)?.get(leaf.record[2])
        if(!editable.has(leaf.source) || leaf.record[0]!=="org" || typeof leaf.record[2]!=="string") return
        entries.set(row[0],{alias:leaf.source,key:leaf.record[1],id:leaf.record[2],revision:leaf.revision})
        detail.editable=true
      }:undefined
      const result = draft.format==="reorg" ? nativeTable(draft,retained??=new RetainedInputs(enriched,cancelled),durable,
        {...env,descriptors:native?.descriptors,cancelled},interaction,()=>{finished=performance.now()},capture) : project(sources,parseDocument(text),{functions,cancelled})
      const projected = finished || performance.now()
      const table = "rows" in result ? result : flatten(result,durable,text,undefined,undefined,undefined,undefined,capture)
      const built = performance.now()
      const bytes = new TextEncoder().encode(JSON.stringify(table))
      if (bytes.length > maxTableBytes) throw new Problem("Outline exceeds 16 MiB")
      // Commands may render twice. Publish only the final projection.
      const targets=entries.size?table.rows.map(([key])=>entries.has(key)?{handle:key,ref:entries.get(key)!}:null):undefined
      port.postMessage({bytes,targets,config:table.native?.config,projectionMs:projected-begin,tableMs:built-projected,
        encodeMs:performance.now()-built},[bytes.buffer])
    } catch (e) {
      let error = "Projection failed"
      if (e instanceof Problem) error = e.message
      if (e instanceof ProjectionError) {
        const d = e.diagnostic
        error = [d.code,d.path.join("."),d.message].filter(Boolean).join(" · ")
      }
      if (e instanceof LanguageError) return port.postMessage({error:e.message.slice(0,2000),issue:e.diagnostic})
      port.postMessage({error:error.slice(0,2000),diagnostic:e instanceof ProjectionError?e.diagnostic:undefined})
    }
  })
})
