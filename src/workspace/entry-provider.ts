import {basename} from "node:path"
import type {readOrg} from "../org/index.js"
import {choices,openEntry,prepare,preview} from "../org/entries.js"
import type {EntryOp,EntryRef} from "../org/entry-model.js"
import {checked,requireInput,type Inputs} from "./config.js"
import {writable} from "./write-org.js"

export type Request={alias:string,ref?:EntryRef} & (
  {action:"open"}|{action:"check"|"prepare",op:EntryOp}
)
export async function provide(batch:Awaited<ReturnType<typeof readOrg>>|undefined,inputs:Inputs,request:Request) {
  requireInput(batch,"No Org provider")
  const {ref,alias}=request
  const input=writable(inputs,alias)
  requireInput(!ref || ref.alias===alias,"Mismatched selection")
  async function inspect(op:EntryOp) {
    const file=await checked(input.file)
    return preview(batch!,ref,op,{file,key:input.key,settings:input.settings},process.env.EMACS)
  }
  if(request.action==="open") {
    const files=inputs.org.filter(f=>f.editable).map(f=>({alias:f.alias,name:basename(f.file.canonical),
      revision:batch.snapshots[f.alias].revision,choices:choices(batch,f.alias)}))
    requireInput(Buffer.byteLength(JSON.stringify(files))<=12<<20,"Destination list exceeds 12 MiB")
    if(ref) return {...openEntry(batch,ref),files}
    const {revision,key}=batch.snapshots[alias]
    const raw=batch.original(key,revision)
    const newline=raw.indexOf(10)>0 && raw[raw.indexOf(10)-1]===13?"\r\n":"\n"
    const form=await inspect({kind:"create",to:{alias,revision,where:"end"},text:"* New task"+newline})
    return {files,form,children:0}
  }
  const {op}=request
  requireInput((op.kind==="create")===!ref,"Unexpected entry operation")
  if("to" in op) {
    writable(inputs,op.to.alias)
    requireInput(op.kind!=="create" || alias===op.to.alias,"Creation file changed")
  }
  return request.action==="check"?inspect(op):prepare(batch,ref,op)
}
