import { applies,localFields } from "../language/fields.js"
import { readReorg,type Document,type Form } from "../language/reader.js"
import type { Language,FieldSpec } from "./protocol.js"
import type {ScriptClause} from "../language/script.js"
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
  const clause=!field?"":
    "field "+field.name+": "+(field.type??"Any")+" = "+field.expr+(field.description?" description "+q(field.description):"")+
      (field.label?" label "+q(field.label):"")+(field.display?" display "+field.display:"")
  const from=existing?.span.from??source.from
  return {from,to:existing?.span.to??from,insert:clause+(existing?"":"\n  ")}
}

// Insert before the first child for local rules, after siblings for groups.
// Empty group bodies inherit the parent display and sort rules.
export function insertScriptClause(text:string,owner:ScriptClause,kind:string,payload:string):Edit {
  const children=owner.children??[]
  const first=kind==="from" || kind==="append"
  const next=first?children[0]:kind==="group"?undefined:children.find(c=>c.children)
  const indent=text.slice(text.lastIndexOf("\n",owner.from-1)+1,owner.from).match(/^\s*/)?.[0]??""
  const keyword=kind==="order"?"sort groups":kind
  if(kind==="order" && payload==="key")payload="ascending"
  const body=keyword+(payload?" "+payload:"")+(kind==="group"?" {}":"")
  if(owner.bare){
    const at=owner.to-Number(text[owner.to-1]===";")
    return {from:at,to:at,insert:" {\n"+indent+"  "+body+"\n"+indent+"}"}
  }
  const last=children.at(-1)
  if(kind==="group" && last?.bare){
    const at=last.to-Number(text[last.to-1]===";")
    return {from:at,to:at,insert:" {}\n"+indent+"  "+body}
  }
  if(next)return {from:next.from,to:next.from,insert:body+"\n"+indent+"  "}
  const end=text.lastIndexOf("}",owner.to-1)
  const line=text.lastIndexOf("\n",end-1)+1
  const from=text.slice(line,end).trim()?end:line
  return {from,to:from,insert:(from===end && line!==end?"\n":"")+indent+"  "+body+"\n"+(from===end?indent:"")}
}

const operations=[
  'capture(text, /pattern/g, group)','lookup(key, object)','Number(value)','String(value)','Boolean(value)',
  'Date(iso)','today()','duration(minutes)','daysBetween(day, other)','column(text, options)',
  'formatDate(day, pattern)','missing(value)','sourceInfo(alias)','sources(adapter)','Math.round(number)',
  'where condition','field name = expression','group expression { }','sort key, next','format .todo:10 bold, .title',
   'from org','from files("**/*")','heading key bold' ,'sort groups ascending','bindHeading "n" next','resetSort','scope "Tasks"',
  'command back "Back" when page > 1 { page = page - 1 }','use tools as tools',
  'library tools { export function twice(x) { return x * 2 } }' ,'keepEmpty','navigate cursor by day','count(records)','sum(.clockedMinutes)','expand item = array','let name = expression','measure name = count(records)'
]
const methods=['map(item => value)','filter(item => condition)','find(item => condition)','some(item => condition)',
  'every(item => condition)','reduce((total, item) => value, initial)','includes(value)','join(separator)','split(separator)',
  'toUpperCase()','toLowerCase()','trim()','startsWith(text)','match(/pattern/g)','slice(start, end)','replaceAll(text, replacement)',
  'on(day)','before(day)','after(day)','timedOn(day)','sortBy(item => key)','toFixed(digits)','addDays(days)','addMonths(months)','format(pattern)','length']
export const scriptReference=[
  'view "Tasks" { from org where .todo === "TASK" format .title }',
  'field hashtags: String[] = capture(.title, /#([\\w-]+)/g, 1)',
  'from org("work.org", "clients/*.org")','from org("**/*.org"), json("projects.json")',
  'sources work = org("work/")','from collection("work")','append org("extra.org")',
  'sort .hashtags[0], .title','group "Tasks" { where .isOpen }','group .category { sort groups ascending }','sort groups descending',
  'sort .todo by ["TASK", "WAITING", "DONE"]','sort groups using comparator','sort .title using comparator',
  'group .@hashtags { format .title }','group .@agendaSlots.day { sort .@agendaSlots.time }',
  'group .!outlinePath { format .title }','group { where .isDone }','where .isOpen',
  'where "work" in .tags','where .todo not in ["DONE", "CANCELLED"]','where today() in .activeDays',
  'where .deadline.before(today())','let timed = .agendaPoints.timedOn(cursor)','format .todo "  " .title',
  'format .priority:3 center warning when .priority === "A", .title ellipsis','format (.scheduled.time ?? "—"):6 blue, .title, .category:15 muted',
  'style finished = {strike: true, tone: "subdued"}','format .title finished when .isDone',
  'heading key " (" count() ")"','heading key " " duration(sum(.clockedMinutes))','measure minutes = sum(records, .clockedMinutes)',
  'function short(s) { return s.slice(0, 20) }','param cutoff = today()', 'state cursor = today()',
  'command next "Next" key "n" { cursor = cursor.addDays(1) }',
  ...operations,...methods.map(m=>"value."+m)
]
type Help={label:string,insert?:string,detail:string,info:string,definition?:number,args?:string[],module?:string}
const modules=new WeakMap<object,Help[]>()
function libraryHints(lib:{text:string}){
  const cached=modules.get(lib)
  if(cached)return cached
  const result:Help[]=[]
  const items=(f?:Form)=>f && "items" in f?f.items:[]
  const name=(f?:Form)=>f?.kind==="symbol"?f.value:""
  const root=items(readReorg(lib.text).forms[0])
  if(name(root[0])==="library"){
    const defs=new Map(root.slice(3).map(f=>[name(items(f)[1]),f]))
    for(const spec of items(root[2]).slice(1)){
      const [,local,alias]=items(spec)
      const label=name(alias??spec),f=defs.get(name(local??spec))
      if(!f)continue
      const [op,,params,description,body]=items(f)
      const args=name(op)==="defn"?items(params).map(name):undefined
      const detail=label+(args?"("+args.join(", ")+")":"")
      const info=body&&description?.kind==="literal"?String(description.value):detail
      result.push({label,definition:f.from,args,detail,info})
    }
  }
  modules.set(lib,result)
  return result
}
export function scriptHints(text:string,pos:number,language:Language,doc=readReorg(text)){
  const before=text.slice(0,pos)
  const prefix=before.match(/[\w.@!]+$/)?.[0]??"",from=pos-prefix.length,to=pos+(text.slice(pos).match(/^\w*/)?.[0].length??0)
  const hints=new Map<string,Help>()
  const add=(label:string,detail:string,info=detail,definition?:number)=>hints.set(label,{label,detail,info,definition})
  const defs=new Map([...language.fieldDefinitions??[],...safeLocal(doc)].map(d=>["."+d.name,d]))
  for(const match of text.matchAll(/\b(field|function|param|state|const|let|expand|measure|sources|style)\s+([a-zA-Z_]\w*)(\([^()]*\))?/g)){
    const [,kind,id,args]=match
    const name=kind==="field"?"."+id:kind==="measure"?"total."+id:id
    add(name,kind==="function"?id+args:kind,kind,match.index)
  }
  for(const m of text.matchAll(/\buse\s+["']?([\w-]+)["']?\s+as\s+(\w+)/g)){
    const [,module,alias]=m,lib=language.libraries?.[module]
    if(!lib || !Object.hasOwn(language.libraries!,module))continue
    for(const h of libraryHints(lib)){
      const label=alias+(/^\w+$/.test(h.label)?"."+h.label:"["+JSON.stringify(h.label)+"]")
      hints.set(label,{...h,label,module})
    }
  }
  const marker=/^\.[@!]/.test(prefix)?prefix[1]:""
  const fields=paths(language,doc)
  for(const path of fields){
    const d=defs.get(path)
    // Expansion replaces the first array index with the bound item.
    const item=marker==="@"?path.replace(/^(\.\w+)\[0\](?=\.)/,"$1"):path
    if(marker && (!item.startsWith(".") || item.includes("[")))continue
    const label=marker?"."+marker+item.slice(1):item
    add(label,d?.type??"field",d?.description||"Record field. Press F7 to inspect sample values.",hints.get(path)?.definition)
  }
  // Infer common selected paths even in an incomplete expression.
  const selected=new Map<string,string>()
  for(const m of before.matchAll(/\b(expand|let)\s+(\w+)\s*=\s*([\w.@]+)/g)){
    const [,kind,key,expr]=m
    const path=expr.replace(/^\w+/,k=>selected.get(k)??k).replace(".@",".")
    selected.set(key,path+(kind==="expand"||expr.startsWith(".@")?"[0]":""))
  }
  for(const [key,path] of selected){
    for(const field of fields)if(field.startsWith(path+"."))add(key+field.slice(path.length),"selected field")
  }
  const base=prefix.slice(0,prefix.lastIndexOf(".")+1)
  for(const signature of operations){
    const id=signature.split(/[\s(]/)[0]
    add(id,signature)
  }
  // Keep modifier suggestions local even while the current clause is incomplete.
  if(!prefix.includes(".") && /\b(?:format|heading)\s+[^{};]*$/.test(before)){
    for(const term of ["left","center","right"])add(term,"Column alignment")
    for(const term of ["wrap","clip","ellipsis"])add(term,"Column overflow")
    for(const term of ["normal","muted","warning","emphasis","bold","italic","underline","strike","blue","red","gray","green"])
      if(!hints.has(term))add(term,"Text style")
    add("when","when condition","Apply the style only when the condition is true.")
  }
  if(/\bsort\s+[^{};]*$/.test(before)){
    add("groups","sort groups ascending")
    add("ascending","Smallest first")
    add("descending","Largest first")
    add("using","using comparator")
    add("by",'by ["TASK", "WAITING", "DONE"]')
  }
  if(/\bwhere\s+[^{};]*$/.test(before)){
    add("in","Test membership in a list")
    add("not in","Exclude members of a list")
  }
  const catalog=new Map(hints)
  for(const signature of methods){
    const id=signature.split("(")[0]
    catalog.set(id,{label:id,detail:signature,info:signature})
    if(base.length>1)add(base+id,signature)
  }
  const open=before.match(/(\w+(?:\.\w+|\["[\w?!-]+"\])?)\(([^()]*)$/)
  return {from,to,options:[...hints.values()],signature:open?catalog.get(open[1]):undefined,
    argument:open?open[2].split(",").length-1:0,definition:hints.get(text.slice(from,to))}
}
