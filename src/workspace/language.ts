import {parser} from "@lezer/json"
import type {SyntaxNode} from "@lezer/common"
import type {Diagnostic,Path} from "../model.js"
import type {Language} from "./protocol.js"

export type Issue={from:number,to:number,message:string,severity:"error"|"warning",code:string,module?:string,line?:number}
export type Hint={label:string,info:string,detail?:string,insert?:string}
type Range={from:number,to:number}
type Item=Range & {value:unknown}
type ObjectValue=Record<string,unknown>
const object=(v:unknown):ObjectValue=>v && typeof v==="object" && !Array.isArray(v)?v as ObjectValue:{}
const list=(v:unknown):unknown[]=>Array.isArray(v)?v:[]
const string=(v:unknown)=>typeof v==="string"?v:""

// A tolerant, editor-independent path index. Keep keys distinct from values,
// including while the document is incomplete. The engine remains authoritative.
function inspect(text:string, cursor=-1) {
  const root=parser.parse(text).topNode
  const items=new Map<string,Item>(), keys=new Map<string,Range>()
  const errors:Issue[]=[]
  let target:Path=[],property=false
  function problem(node:SyntaxNode,code:string,message:string) {
    if(errors.length<50) errors.push({from:node.from,to:node.to,severity:"error",code,message})
  }
  function scalar(node:SyntaxNode) {
    try { return JSON.parse(text.slice(node.from,node.to)) as unknown }
    catch { return undefined }
  }
  function visit(node:SyntaxNode,path:Path,depth:number):unknown {
    if(depth>512) return
    if(node.from===cursor) target=path
    let value:unknown
    if(node.name==="Object") {
      const obj:ObjectValue=Object.create(null)
      for(let p=node.firstChild;p;p=p.nextSibling) {
        if(p.name!=="Property" || !p.firstChild) continue
        const key=p.firstChild, name=string(scalar(key))
        if(key.from===cursor) {target=[...path,name];property=true}
        if(Object.hasOwn(obj,name)) problem(key,"DUPLICATE_KEY","Duplicate property "+JSON.stringify(name)+" in the same object")
        keys.set(JSON.stringify([...path,name]),{from:key.from,to:key.to})
        const child=key.nextSibling?.nextSibling
        obj[name]=child?visit(child,[...path,name],depth+1):undefined
      }
      value=obj
    } else if(node.name==="Array") {
      const array:unknown[]=[]
      for(let p=node.firstChild;p;p=p.nextSibling)
        if(!["[","]",","].includes(p.name) && !p.type.isError) array.push(visit(p,[...path,array.length],depth+1))
      value=array
    } else value=scalar(node)
    items.set(JSON.stringify(path),{value,from:node.from,to:node.to})
    return value
  }
  const doc=object(root.firstChild && visit(root.firstChild,[],0))
  root.toTree().iterate({enter(node) {
    if(node.type.isError) problem(node.node,"JSON","Expected valid JSON. Check quotes, commas, brackets and property values.")
  }})
  if(!errors.length) {
    try { JSON.parse(text) } catch { problem(root,"JSON","Expected one JSON document with quoted keys and no trailing commas.") }
  }
  return {items,keys,errors,doc,target,property}
}
export function syntaxIssues(text:string):Issue[] {
  if(text.length>1<<20) return [{code:"SIZE",from:0,to:0,severity:"error",message:"Template exceeds 1 MiB."}]
  return inspect(text).errors
}

export const reference:Record<string,string>={
  version:"Use 1 for the portable JSON template language.",
  id:"Stable nonempty string. Each node and step needs its own unique ID.",
  from:"Source aliases in input order, for example [\"studio\", \"events\"].",
  root:"First node. A node with no group or drill passes one transparent bucket.",
  note:"Optional free text for the author. JSON comments are invalid.",
  append:"Child only. Add fresh rows from these aliases once per incoming bucket.",
  steps:"Ordered row operations. Each step requires an id and exactly one operation.",
  where:"Retain rows whose expression is true. Missing, null and false fail the filter.",
  expand:"Select one array element per new occurrence. Equal elements stay separate. Add steps for more axes.",
  as:"New binding name on this route. Read the selected value with [\"get\",\"b\",\"name\"].",
  compute:"Map field names to expressions. Same-step dependencies may refer forward. Cycles are errors.",
  group:"Partition by scalar key. Missing drops the row. Null is a distinct bucket.",
  drill:"Group by successive path prefixes. Exhaustion and null terminate the path. The binding holds the prefix.",
  path:"Array expression consumed by drill, one segment per level.",
  by:"Key expression. In drill, use segment to read the candidate and b to read the previous prefix.",
  sort:"Array of [expression, \"asc\" or \"desc\"] pairs. Stable ties. Null and missing sort last.",
  resetSort:"Set true to clear inherited leaf criteria before applying this node’s sort.",
  show:"Set false to hide the heading while retaining its grouping, summaries and order.",
  label:"Heading text. Only g and param references are available here and in heading sort.",
  format:"Leaf text. Inherits from the nearest ancestor. Convert nonstrings with text@1.",
  children:"Independent sibling nodes evaluated in order over the same parent bucket.",
  aggregate:"Named summaries before children. Use [\"count\", basis] or [\"sum\", basis, expression].",
  occurrence:"Count each displayed unit at this scope before child filters.",
  record:"One unit per original record. Record sums must be independent of bindings.",
  object:"Use [\"object\", \"alias\"] for distinct selected objects. Conflicting amounts fail.",
  count:"Count units in the current bucket.",sum:"Sum numeric values per unit. Missing and null amounts contribute nothing.",
  get:"[\"get\", namespace, ...path] reads fields by name or zero-based array index.",
  call:"[\"call\", versionedFunction, ...arguments] invokes a named pure function.",
  if:"[\"if\", test, yes, no] evaluates only the chosen branch.",
  lit:"[\"lit\", value] embeds an array or object as data. Scalars are already literals.",
  r:"Original record fields. Absent paths yield Missing.",b:"Expansion bindings and consumed drill prefixes.",
  c:"Fields computed along this branch.",g:"Group context by node ID, then key, path or summary and its name.",
  meta:"Source metadata. Read adapter, source or id.",param:"Host parameters. No parameters supplied by the default launcher.",
  segment:"Current drill segment, available only in drill.by.",
  history:"Ordered selections, including producer, index, ordinal, value and origin.",
  route:"Ordered node IDs on this template path."
}

function choices(names:string[],fallback=""):Hint[] {
  return [...new Set(names)].map(label=>({label,info:Object.hasOwn(reference,label)?reference[label]:fallback}))
}

function scope(doc:ObjectValue,path:Path,language:Language){
  let node=object(doc.root), local=path.slice(1)
  const aliases=new Set(list(doc.from).map(string))
  const bindings=new Map<string,string[][]>(), computed=new Set<string>(), groups=new Map<string,string[]>()
  const fields=()=>language.sources.filter(s=>aliases.has(s.alias)).flatMap(s=>[...s.fields,...(language.fieldDefinitions??[]).filter(d=>(!d.source||d.source===s.alias)&&(!d.adapter||d.adapter===s.adapter)).map(d=>[d.name])])
  const selectedPaths=(expr:unknown)=>{
    const [,ns,first,...rest]=list(expr)
    const paths=ns==="r"?fields():ns==="b"?bindings.get(string(first))??[]:[]
    const prefix=[...(ns==="r"?[first,...rest]:rest),""].map(string)
    return paths.filter(p=>prefix.every((part,i)=>p[i]===part)).map(p=>p.slice(prefix.length))
  }
  for(;;){
    for(const name of list(node.append)) aliases.add(string(name))
    const steps=list(node.steps)
    for(let i=0;i<steps.length;i++){
      const step=object(steps[i])
      const here=local[0]==="steps" && local[1]===i
      if(!here || local[2]==="compute")
        for(const name of Object.keys(object(step.compute))) if(!here || name!==local[3]) computed.add(name)
      if(here) break
      if(string(step.as)) bindings.set(string(step.as),selectedPaths(step.expand))
    }
    const drill=object(node.drill)
    const partition=local[0]==="group" || local[0]==="drill"
    const segment=local[0]==="drill" && local[1]==="by"
    const after=local[0]!=="steps" && (!partition || !["by","path"].includes(string(local[1])) || segment)
    if(after && string(drill.as)) bindings.set(string(drill.as),[[""]])
    if(after && string(node.id)) groups.set(string(node.id),local[0]==="aggregate"?[]:Object.keys(object(node.aggregate)))
    if(local[0]!=="children") return {bindings,computed,groups,fields:fields(),segment,
      heading:partition && (local[1]==="sort" || local[1]==="label")}
    node=object(list(node.children)[Number(local[1])])
    local=local.slice(2)
  }
}
const operators=["get","call","if","lit"]
function hints(doc:ObjectValue,path:Path,property:boolean,at:(p:Path)=>unknown,language:Language):Hint[] {
  const owner=path.slice(0,-1), field=owner.at(-1), index=path.at(-1)
  // Literal payloads can contain strings that resemble operators or properties.
  for(let i=0;i<owner.length;i++)
    if(owner[i]===1 && list(at(owner.slice(0,i)))[0]==="lit") return []
  const obj=object(at(owner))
  if(property){
    let keys:string[]=[]
    if(!owner.length) keys=["version","id","from","root","note"]
    else if(field==="root" || owner.at(-2)==="children") {
      keys=["id","steps","group","drill","aggregate","sort","resetSort","format","children","note"]
      if(field!=="root") keys.push("append")
      if(obj.group) keys=keys.filter(x=>x!=="drill")
      if(obj.drill) keys=keys.filter(x=>x!=="group")
    } else if(owner.at(-2)==="steps"){
      keys=["id","note"]
      if(!["where","compute","expand"].some(k=>k in obj))
        keys.push(...("as" in obj?["expand"]:["where","compute","expand"]))
      if("expand" in obj) keys.push("as")
    } else if(field==="group"||field==="drill") {
      keys=["by","label","show","sort"]
      if(field==="drill") keys.push("path","as")
    }
    return choices(keys.filter(k=>!Object.hasOwn(obj,k)))
  }
  if(field==="from" || field==="append") return choices(language.sources.map(s=>s.alias),"Source alias")
  if(typeof index!=="number") return []
  const expr=list(at(owner))
  const s=scope(doc,path,language)
  if(owner.at(-2)==="aggregate"){
    if(index===0) return choices(["count","sum"])
    if(index===1) return [...choices(["occurrence","record"]),{label:"object",info:reference.object,insert:'["object", ""]'}]
  }
  if(owner.at(-2)==="sort" && index===1) return choices(["asc","desc"],"Sort direction")
  if(index===0 && owner.at(-3)==="aggregate" && field===1) return choices(["object"])
  if(index===0) return choices(operators)
  if(expr[0]==="object" && index===1) return choices([...s.bindings.keys()],"Selected object")
  if(expr[0]==="call" && index===1)
    return language.functions.map(f=>({label:f.name,info:f.description,detail:f.signature}))
  if(expr[0]!=="get") return []
  if(index===1) return choices(s.heading?["g","param"]:
    ["r","meta","b","c","g","history","route","param",...(s.segment?["segment"]:[])])
  const ns=expr[1]
  if(s.heading && ns!=="g") return []
  if(ns==="meta" && index===2) return choices(["source","adapter","id"],"Record metadata")
  if(ns==="c" && index===2) return choices([...s.computed],"Computed field")
  if(ns==="g"){
    if(index===2) return choices([...s.groups.keys()],"Group or scope")
    const measures=s.groups.get(string(expr[2]))
    if(measures && index===3) return choices(["key","path",...(measures.length?["summary"]:[])],"Group member")
    if(index===4 && expr[3]==="summary") return choices(measures??[],"Aggregate")
  }
  if(ns==="b" && index===2) return choices([...s.bindings.keys()],"Binding")
  if((ns==="history" || ns==="route") && index===2 || ns==="g" && index===4 && expr[3]==="path")
    return [{label:"0",insert:"0",info:"Array index"}]
  if(ns==="history" && index===3) return choices(["node","step","alias","index","ordinal","objectKey","value","origin","drillDepth"])
  const paths=ns==="r"?s.fields:ns==="b"?s.bindings.get(string(expr[2]))??[]:[]
  const prefix=expr.slice(ns==="b"?3:2,index).map(string)
  const names=paths.filter(p=>prefix.every((v,i)=>p[i]===v) && p.length>prefix.length).map(p=>p[prefix.length])
  return choices(names.filter(Boolean),"Observed field").concat(names.includes("")?[{label:"0",insert:"0",info:"Array index"}]:[])
}

// Insert a temporary valid JSON token into an unfinished key or expression.
// Return the whole token range so completion never leaves doubled quotes.
export function completions(text:string,pos:number,language:Language) {
  if(text.length>1<<20) return {from:pos,to:pos,options:[]}
  const node=parser.parse(text).resolveInner(pos,-1)
  let from=pos,to=pos
  if(node.name==="String" || node.name==="PropertyName") {from=node.from; to=node.to}
  else {
    const start=text.slice(0,pos).match(/"?[\w@.-]*$/)?.[0]??""
    from-=start.length
    if(start.startsWith('"') && text[pos]==='"') to++
  }
  const marker='"__editing__"'
  const data=inspect(text.slice(0,from)+marker+text.slice(to),from)
  const at=(path:Path)=>data.items.get(JSON.stringify(path))?.value
  const options=hints(data.doc,data.target,data.property,at,language)
  const colon=data.property && !/^\s*:/.test(text.slice(to))
  return {from,to,options:options.map(h=>({...h,insert:(h.insert??JSON.stringify(h.label))+(colon?": ":"")}))}
}

export function locate(text:string,diagnostics:Diagnostic[],severity:Issue["severity"],language:Language):Issue[]{
  if(!diagnostics.length) return []
  const data=inspect(text)
  return diagnostics.map(d=>{
    const path=[...d.path]
    const key=JSON.stringify(path)
    let item:Range|undefined=(d.code==="UNKNOWN_FIELD"?data.keys.get(key):undefined)??data.items.get(key)
    while(!item && path.length) {path.pop();item=data.items.get(JSON.stringify(path))}
    const where=[d.path.join("."),d.node && "node "+d.node,d.step && "step "+d.step,
      d.record && "record "+JSON.stringify(d.record),d.positions?.length && "indices "+d.positions.join(", ")].filter(Boolean)
    let extra=""
    if(d.code==="UNKNOWN_FIELD"){
      const options=hints(data.doc,d.path,true,p=>data.items.get(JSON.stringify(p))?.value,language)
      if(options.length) extra="Available properties include "+options.map(h=>h.label).join(", ")
    }
    if(d.code==="FUNCTION") extra="Available functions include "+language.functions.map(f=>f.name).join(", ")
    if(d.code==="SOURCE") extra="Available sources include "+language.sources.map(s=>s.alias).join(", ")
    if(d.code==="SCOPE") {
      const s=scope(data.doc,d.path,language)
      extra=s.heading?"Headings can read g and param only.":"Use r for original fields. Available names include "+
        ["meta",...s.bindings.keys(),...s.computed,...s.groups.keys()].join(", ")
    }
    return {from:item?.from??0,to:item?.to??0,severity,code:d.code,
      message:[d.message,where.join(" · "),extra].filter(Boolean).join(" — ")}
  })
}
