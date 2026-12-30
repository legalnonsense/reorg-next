import { readReorg,type Form,type Issue as NativeIssue } from "../language/reader.js"
import type {Language,InputSpec} from "./protocol.js"
import type {Issue} from "./language.js"
export {scriptHints as nativeHints} from "./script-tools.js"

const types="Bool Number Int String Date Time Strings Sources".split(" ")
const named=(f?:Form)=>f?.kind==="symbol"?f.value:""
const parts=(f?:Form):Form[]=>f && "items" in f?f.items:[]
const op=(f?:Form)=>f?.kind==="list"?named(f.items[0]):""
export function nativeIssue(d:NativeIssue,text:string,libraries:Language["libraries"]={}):Issue {
  const source=d.module?libraries[d.module]?.text:text
  const caller=d.module?d.calls?.findLast(x=>!x.module):undefined
  const imported=d.module && !caller?parts(readReorg(text).forms[0])
    .find(f=>op(f)==="use" && named(parts(f)[1])===d.module):undefined
  const range=caller??imported??(d.module?{from:0,to:0}:d)
  const location=d.module?d.module+" "+d.line+":"+d.column+" · ":""
  const excerpt=d.module && source?source.slice(d.from,d.to).slice(0,120):""
  return {code:d.code,severity:"error",from:range.from,to:range.to,
    message:location+d.message+" "+d.suggestion+(excerpt?" ("+excerpt+")":""),module:d.module,line:d.line}
}
// A missing parameter may itself prevent the first successful preview.
export function declaredParameters(text:string):InputSpec[] {
  const inputs=new Map<string,InputSpec>()
  for(const f of parts(readReorg(text).forms[0])) {
    if(op(f)!=="param") continue
    const [,id,spec]=parts(f),name=named(id)
    const nullable=op(spec)==="Nullable"
    const type=named(nullable?parts(spec)[1]:spec)
    if(name && types.includes(type)) inputs.set(name,{name,type,nullable,state:false})
  }
  return [...inputs.values()]
}
export function syntax(text:string,native:boolean,otherwise:(text:string)=>Issue[]) {
  return native?readReorg(text).diagnostics.slice(0,50).map(d=>nativeIssue(d,text)):otherwise(text)
}
