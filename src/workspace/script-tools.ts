import { applies,localFields } from "../language/fields.js"
import { readReorg,type Document } from "../language/reader.js"
import type { Language,FieldSpec } from "./protocol.js"
import type { Edit } from "./drafts.js"

export function fieldPath(keys:string[]){
  return keys.map((k,i)=>k===""?"[0]":/^[A-Za-z_]\w*$/.test(k)&&k!=="length"?"."+k:
    (i===0?"record":"")+"["+JSON.stringify(k)+"]").join("")
}
export function safeLocal(doc:Document){
  try{return localFields(doc)}catch{return []}
}
export function paths(language:Language,doc:Document,alias?:string){
  const result=new Set<string>()
  for(const source of language.sources){
    if(alias && alias!==source.alias)continue
    for(const p of source.fields)result.add(fieldPath(p))
  }
  for(const d of [...language.fieldDefinitions??[],...safeLocal(doc)] as FieldSpec[])
    if(language.sources.some(s=>(!alias||s.alias===alias)&&applies(d,s)))result.add("."+d.name)
  return [...result].sort()
}
export function fieldPatch(text:string,old:string,field?:FieldSpec):Edit {
  const doc=readReorg(text)
  if(doc.diagnostics.length)throw Error("Fix the syntax in the template first")
  const existing=safeLocal(doc).find(f=>f.name===old)
  if(old && !existing)throw Error("This field has changed")
  const root=doc.forms[0]
  if(root?.kind!=="list")throw Error("Expected a view")
  const source=root.items.find(f=>f.kind==="list" && f.items[0]?.kind==="symbol" && f.items[0].value==="from")
  if(!source)throw Error("Add a source first")
  const q=JSON.stringify
  const clause=!field?"":doc.script?
    "field "+field.name+": "+(field.type??"Any")+" = "+field.expr+(field.description?" description "+q(field.description):""):
    "(field "+field.name+" "+q(field.expr)+" "+q(field.type??"Any")+" "+q(field.description??"")+")"
  const from=existing?.span.from??source.from
  return {from,to:existing?.span.to??from,insert:clause+(existing?"":"\n  ")}
}

const operations=[
  'capture(text, /pattern/g, group)','lookup(key, object)','Number(value)','String(value)','Boolean(value)',
  'Date(iso)','today()','duration(minutes)','daysBetween(day, other)','column(text, options)',
  'formatDate(day, pattern)','missing(value)','sourceInfo(alias)','sources(adapter)','Math.round(number)',
  'where condition','field name = expression','group expression','sort key, next','format expression',
  'section label { }','branch { }','expand item = array','let name = expression','measure name = count(records)'
]
const methods=['map(item => value)','filter(item => condition)','find(item => condition)','some(item => condition)',
  'every(item => condition)','reduce((total, item) => value, initial)','includes(value)','join(separator)','split(separator)',
  'toUpperCase()','toLowerCase()','trim()','startsWith(text)','match(/pattern/g)','slice(start, end)','replaceAll(text, replacement)',
  'sortBy(item => key)','toFixed(digits)','addDays(days)','addMonths(months)','format(pattern)','length']
export const scriptReference=[
  'view "Tasks" { from org where .todo === "TASK" format .title }',
  'field hashtags: String[] = capture(.title, /#([\\w-]+)/g, 1)',
  'sort .hashtags[0], .title','group .@hashtags','group .!outlinePath',
  'where .tags.includes("work")', 'format \`${.todo}  ${.title}\`',
  'format [column(.priority, {width: 3}), .title]','order key','heading key','measure minutes = sum(records, .clockedMinutes)',
  'function short(s) { return s.slice(0, 20) }','param cutoff: Date = today()', 'state cursor: Date = today()',
  'command next "Next" key "n" { cursor = cursor.addDays(1) }',
  ...operations,...methods.map(m=>"value."+m)
]
type Help={label:string,insert?:string,detail:string,info:string,definition?:number,args?:string[],module?:string}
export function scriptHints(text:string,pos:number,language:Language,doc=readReorg(text)){
  const before=text.slice(0,pos)
  const prefix=before.match(/[\w.@!]+$/)?.[0]??"",from=pos-prefix.length,to=pos+(text.slice(pos).match(/^\w*/)?.[0].length??0)
  const hints=new Map<string,Help>()
  const add=(label:string,detail:string,info=detail,definition?:number)=>hints.set(label,{label,detail,info,definition})
  const defs=new Map([...language.fieldDefinitions??[],...safeLocal(doc)].map(d=>["."+d.name,d]))
  for(const match of text.matchAll(/\b(field|function|param|state|const|let|expand|measure)\s+([a-zA-Z_]\w*)(\([^()]*\))?/g)){
    const [,kind,id,args]=match
    const name=kind==="field"?"."+id:kind==="measure"?"total."+id:id
    add(name,kind==="function"?id+args:kind,kind,match.index)
  }
  const marker=/^\.[@!]/.test(prefix)?prefix[1]:""
  for(const path of paths(language,doc)){
    const d=defs.get(path)
    if(marker && (!path.startsWith(".") || path.includes("[")))continue
    const label=marker?"."+marker+path.slice(1):path
    add(label,d?.type??"field",d?.description||"Record field. Press F7 to inspect sample values.",hints.get(path)?.definition)
  }
  const base=prefix.slice(0,prefix.lastIndexOf(".")+1)
  for(const signature of operations){
    const id=signature.split(/[\s(]/)[0]
    add(id,signature)
  }
  const catalog=new Map(hints)
  for(const signature of methods){
    const id=signature.split("(")[0]
    catalog.set(id,{label:id,detail:signature,info:signature})
    if(base.length>1)add(base+id,signature)
  }
  const open=before.match(/(\w+)\(([^()]*)$/)
  return {from,to,options:[...hints.values()],signature:open?catalog.get(open[1]):undefined,
    argument:open?open[2].split(",").length-1:0,definition:hints.get(text.slice(from,to))}
}
