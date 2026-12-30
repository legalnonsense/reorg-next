import { Missing, type Fields, type Json } from "../model.js"
import { RetainedInputs } from "../data.js"
import { JS, parseJS, word } from "./javascript.js"
import { readPlan,type Document,type Form,type Span,type Sequence } from "./reader.js"
import { Resolver } from "./resolve.js"
import { Machine } from "./interpreter.js"
import { Budget, blame, type RunOptions } from "./runtime.js"
import { civil } from "./civil.js"

export const fieldDisplays=["duration","decimal","percent","yesNo"]
export type FieldSpec={name:string,expr:string,type?:string,description?:string,source?:string,adapter?:string,label?:string,display?:string}
export function applies(d:FieldSpec,source:{alias:string,adapter:string}){
  return (!d.source || d.source===source.alias) && (!d.adapter || d.adapter===source.adapter)
}
export const fieldTypes=["Any","String","Number","Boolean","Date","Time","Object","String[]","Number[]","Boolean[]","Date[]","Object[]"]
export function localFields(doc:Document) {
  const root=doc.forms[0]
  if(root?.kind!=="list")return []
  return root.items.flatMap(f=>{
    if(f.kind!=="list" || f.items[0]?.kind!=="symbol" || f.items[0].value!=="field")return []
    const [,id,...parts]=f.items
    if(id?.kind!=="symbol" || !parts.length || parts.length>5 || parts.some(p=>p.kind!=="literal"||typeof p.value!=="string"))
      blame({doc,span:f},"FIELD",'Use field name = expression before from')
    const [expr,type,description,label,display]=parts.map(p=>"value" in p?String(p.value):"")
    return [{name:id.value,expr,type:type??"Any",description:description??"",...(label?{label}:{}),...(display?{display}:{}),span:f}]
  })
}
export function checkedFields(data:unknown):FieldSpec[] {
  if(!Array.isArray(data)||data.length>128||JSON.stringify(data).length>131072)throw Error("At most 128 fields and 128 KiB of definitions")
  const names=new Set<string>()
  for(const f of data){
    if(!f || typeof f!=="object" || Object.keys(f).some(k=>!["name","type","expr","description","source","adapter","display","label"].includes(k) || typeof f[k]!=="string") ||
       f.source==="" || f.adapter==="" || f.source && f.adapter || typeof f.name!=="string" || !f.expr || f.expr.length>16384 || f.name.length>80 || !fieldTypes.includes(f.type??"Any"))
      throw Error("Expected a name, a supported type and a field expression")
    if(f.display!==undefined && !fieldDisplays.includes(f.display))throw Error("Choose duration, decimal, percent or yesNo as the display")
    word(f.name,0)
    if(names.has(f.name))throw Error("Duplicate field ."+f.name)
    names.add(f.name)
  }
  return data
}

type Spec=FieldSpec & {span?:Span}
export function prepareFields(defs:Spec[],doc:Document,namespace:string) {
  if(!defs.length)return
  const at=(d:Spec)=>({doc,span:d.span??doc.forms[0]})
  try{checkedFields(defs.map(({span:_,...d})=>d))}
  catch(e){blame(at(defs[0]),"FIELD",String(e))}
  const names=new Map(defs.map((d,i)=>[d.name,i]))
  const funcs:Form[]=[],ordered:number[]=[],pending=new Set<number>()
  const dependencies=defs.map((def,i)=>{
    const fields=new Set<string>()
    try{
      const {ast,next}=parseJS(def.expr)
      if(next!==def.expr.length)throw Error("Expected a single expression")
      const code=new JS({fields}).expr(ast)
      const parsed=readPlan("(defn __reField"+i+" [__reInput] "+code+")")
      if(parsed.diagnostics.length)throw Error(parsed.diagnostics[0].message)
      function locate(form:Form){
        const {from,to}=at(def).span
        form.from=from;form.to=to
        if("items" in form)form.items.forEach(locate)
      }
      locate(parsed.forms[0])
      funcs.push(parsed.forms[0])
    }catch(e){blame(at(def),"FIELD","."+def.name+" · "+String(e))}
    return [...fields].flatMap(k=>names.has(k)?[names.get(k)!]:[])
  })
  function visit(i:number){
    if(pending.has(i))blame(at(defs[i]),"CYCLE","Circular field dependency on ."+defs[i].name)
    if(ordered.includes(i))return
    pending.add(i)
    dependencies[i].forEach(visit)
    pending.delete(i)
    ordered.push(i)
  }
  defs.forEach((_,i)=>visit(i))
  const root=doc.forms[0] as Sequence
  const helpers=root.items.filter(f=>f.kind==="list" && f.items[0]?.kind==="symbol" && f.items[0].value==="defn")
  // Include only referenced helper functions. Other view helpers may depend on
  // parameters, styles or imports that are unavailable at record parsing time.
  const used=new Set<string>()
  function scan(f:Form){if(f.kind==="symbol")used.add(f.value);else if("items" in f)f.items.forEach(scan)}
  funcs.forEach(scan)
  const helpersByName=new Map(helpers.flatMap(f=>f.kind==="list" && f.items[1]?.kind==="symbol"?[[f.items[1].value,f] as const]:[]))
  for(const name of used)if(helpersByName.has(name))scan(helpersByName.get(name)!)
  const items=[...root.items.slice(0,2),...funcs,...[...helpersByName].filter(([k])=>used.has(k)).map(([,f])=>f)]
  const resolver=new Resolver({...doc,forms:[{...root,items}]},{})
  return (batch:RetainedInputs,b:Budget,selected?:Set<string>)=>{
    const machine=new Machine(b,batch.locations,namespace)
    machine.initialize(resolver,batch.sources,false,true)
    return new RetainedInputs(null,undefined,{base:batch,derive:row=>{
      if(selected && !selected.has(row.source))return row.fields
      const record={...row.fields}
      for(const i of ordered){
        const d=defs[i]
        if(!applies(d,{alias:row.source,adapter:row.record[0]}))continue
        b.work()
        b.at=at(d)
        if(Object.hasOwn(record,d.name))blame(b.at,"FIELD","Field ."+d.name+" already exists on "+row.source)
        const value=machine.derive(resolver.definitions[i].slot.index,record)
        if(value===Missing)continue
        b.at=at(d)
        validate(b,d,value)
        // Bound the expanded size even for deeply shared graphs.
        function count(x:Json,depth:number){
          b.work()
          if(depth>100)blame(b.at,"LIMIT","Field nesting limit")
          if(typeof x==="string")b.string(x)
          if(x&&typeof x==="object"){
            for(const k in x)if(Object.hasOwn(x,k)){
              b.allocate(1)
              count((x as Fields)[k],depth+1)
            }
          }
        }
        count(value,0)
        Object.defineProperty(record,d.name,{value,enumerable:true})
      }
      return Object.freeze(record)
    }})
  }
}
function validate(b:Budget,d:FieldSpec,value:Json){
  const type=d.type??"Any"
  if(value===null || type==="Any")return
  const invalid=()=>blame(b.at,"FIELD","Expected "+type+" for ."+d.name)
  const single=(kind:string,x:Json)=>{
    b.work()
    if(kind==="Date"||kind==="Time")civil(b,kind.toLowerCase(),[x])
    else if(typeof x!==kind.toLowerCase() || x===null || Array.isArray(x))invalid()
  }
  if(type.endsWith("[]")){
    if(!Array.isArray(value))return invalid()
    for(const v of value)single(type.slice(0,-2),v)
  }else single(type,value)
}
export function workspaceFields(batch:RetainedInputs,definitions:FieldSpec[],options:RunOptions={}){
  const doc=readPlan("(view workspace (from []))")
  return prepareFields(definitions,doc,"workspace:")?.(batch,new Budget(options,{doc,span:doc.forms[0]}))??batch
}
