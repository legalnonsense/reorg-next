import { RetainedInputs } from "../data.js"
import type { Snapshot } from "../index.js"
import { workspaceFields, localFields, prepareFields } from "../language/fields.js"
import { readReorg } from "../language/reader.js"
import { Budget } from "../language/runtime.js"
import { requireInput } from "./problem.js"
import type { FieldJob, FieldReport } from "./protocol.js"

// Run in the projection worker. Inspect only the selected sample, but validate
// every source before a workspace definition can replace the previous set.
export function fieldReport(sources:Record<string,Snapshot>,request:FieldJob,base?:RetainedInputs):FieldReport {
  const {alias,id,defs=[],mode,today,template}=request
  requireInput(alias && Object.hasOwn(sources,alias),"Unknown source")
  const source=sources[alias],rows=source.records
  const index=id===undefined?request.index??0:rows.findIndex(r=>r.id===id)
  requireInput(index>=0 && index<Math.max(1,rows.length),"Record unavailable")
  const result:FieldReport={alias,index,samples:[]}
  const selected=rows.slice(index,index+5)
  if(selected.length<5)selected.push(...rows.slice(0,Math.min(index,5-selected.length)))
  // Keep all authorized aliases visible to sources() in sample calculations.
  let data=base??new RetainedInputs(Object.fromEntries(Object.entries(sources).map(([key,s])=>
    [key,{...s,records:s.key===source.key && s.adapter===source.adapter?selected:[]}])))
  try{
    data=workspaceFields(data,defs,{today})
    if(mode==="save")return result
    if(template){
      const doc=readReorg(template)
      requireInput(!doc.diagnostics.length,doc.diagnostics[0]?.message)
      const derive=prepareFields(localFields(doc),doc,"local:")
      if(derive)data=derive(data,new Budget({today},{doc,span:doc.forms[0]}))
    }
  }catch(e){
    if(mode!=="inspect")throw e
    result.warning=String(e).slice(0,1000)
  }
  let bytes=0
  for(const row of data.records.get(alias)!){
    bytes+=Buffer.byteLength(JSON.stringify(row.fields))
    if(bytes>2<<20){
      requireInput(result.samples.length,"Selected record exceeds the 2 MiB sample limit")
      break
    }
    result.samples.push(row.fields)
  }
  return result
}
