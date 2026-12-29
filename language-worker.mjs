// Headless CLI boundary. Only the host reads files or starts the adapter.
// Validate before requesting a batch. Publish one fully packed outline.
import {parentPort,workerData} from 'node:worker_threads'
import {compileReorg,projectReorg,ceilings} from './dist/language/index.js'
import {outline} from './demo.mjs'

function failed(error) {
  parentPort.postMessage({failure:error.message,diagnostic:error.diagnostic})
}
try {
  const program=compileReorg(workerData.text,{libraries:workerData.libraries})
  parentPort.once('message',({snapshots,...options})=>{
    try {
      const {tree,warnings}=projectReorg(snapshots,program,options)
      const logs=[],errors=[]
      let bytes=0
      function pack(target,line) {
        bytes+=Buffer.byteLength(line)+1
        if (bytes>(options.limits?.bytes??ceilings.bytes)) throw new Error('Encoded outline exceeds byte limit')
        target.push(line)
      }
      for(const warning of warnings) pack(errors,JSON.stringify(warning))
      outline(tree,{log:line=>pack(logs,line)},false)
      parentPort.postMessage({logs,errors})
    } catch(error) {failed(error)}
  })
  parentPort.postMessage({ready:true,fileGroups:program.document.fileGroups})
} catch(error) {failed(error)}
