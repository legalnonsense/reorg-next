import { parentPort, workerData, type MessagePort } from "node:worker_threads"
import { project, parseDocument, ProjectionError, type Snapshot } from "../index.js"
import { Problem } from "./config.js"
import { flatten, functions, maxTableBytes } from "./table.js"

const port = parentPort!
const input: MessagePort = workerData
input.once("message", ({sources,durable,start}: {
  sources: Record<string,Snapshot>, durable: Set<string>, start:number
}) => {
  input.close()
  port.postMessage({cloneMs:performance.now()-start})
  port.on("message", ({text,flag}:{text:string,flag:Int32Array}) => {
    const cancelled = () => Atomics.load(flag,0) !== 0
    try {
      const begin = performance.now()
      const result = project(sources,parseDocument(text),{functions,cancelled})
      const projected = performance.now()
      const table = flatten(result,durable,text)
      const built = performance.now()
      const bytes = new TextEncoder().encode(JSON.stringify(table))
      if (bytes.length > maxTableBytes) throw new Problem("Outline exceeds 16 MiB")
      port.postMessage({bytes,projectionMs:projected-begin,tableMs:built-projected,
        encodeMs:performance.now()-built},[bytes.buffer])
    } catch (e) {
      let error = "Projection failed"
      if (e instanceof Problem) error = e.message
      if (e instanceof ProjectionError) {
        const d = e.diagnostic
        error = [d.code,d.path.join("."),d.message].filter(Boolean).join(" · ")
      }
      port.postMessage({error:error.slice(0,2000),diagnostic:e instanceof ProjectionError?e.diagnostic:undefined})
    }
  })
})
