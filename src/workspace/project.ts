import { parentPort, workerData, type MessagePort } from "node:worker_threads"
import { project, parseDocument, ProjectionError, type Snapshot } from "../index.js"
import { LanguageError, type RunOptions } from "../language/index.js"
import type { DraftInput, Interaction, Language } from "./protocol.js"
import { RetainedInputs } from "../data.js"
import { nativeTable } from "./native.js"
import { Problem } from "./config.js"
import { flatten, functions, maxTableBytes } from "./table.js"

const port = parentPort!
const input: MessagePort = workerData
input.once("message", ({sources,durable,start,native}: {
  sources: Record<string,Snapshot>, durable: Set<string>, start:number, native?:{snapshots:Record<string,Snapshot>,descriptors:RunOptions["descriptors"]}
}) => {
  input.close()
  port.postMessage({cloneMs:performance.now()-start})
  const enriched={...sources,...native?.snapshots}
  let retained:RetainedInputs|undefined
  port.on("message", ({draft,flag,interaction,env}:{
    draft:DraftInput,flag:Int32Array,interaction?:Interaction,env:Pick<Language,"libraries"|"today">
  }) => {
    const {text}=draft
    const cancelled = () => Atomics.load(flag,0) !== 0
    try {
      const begin = performance.now()
      let finished=0
      const result = draft.format==="reorg" ? nativeTable(draft,retained??=new RetainedInputs(enriched,cancelled),durable,
        {...env,descriptors:native?.descriptors,cancelled},interaction,()=>{finished=performance.now()}) : project(sources,parseDocument(text),{functions,cancelled})
      const projected = finished || performance.now()
      const table = "rows" in result ? result : flatten(result,durable,text)
      const built = performance.now()
      const bytes = new TextEncoder().encode(JSON.stringify(table))
      if (bytes.length > maxTableBytes) throw new Problem("Outline exceeds 16 MiB")
      port.postMessage({bytes,config:table.native?.config,projectionMs:projected-begin,tableMs:built-projected,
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
