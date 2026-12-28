// The builder addresses the native reader's forms. This is a disposable index,
// never a second serializable template or a reconstruction from the preview.
import { compileReorg, LanguageError, readReorg, type Document, type Form, type Sequence, type Span } from "../language/index.js"
import { identifier } from "../language/reader.js"
import { applyEdits, normalized, rawRange, type Edit } from "./drafts.js"
import type { Language } from "./protocol.js"

export type Place = {form:Sequence, owner:Sequence, parent?:Sequence, depth:number}
export type Index = {raw:string, doc:Document, root:Sequence, places:Place[]}
export type Patch = {edits:Edit[], focus?:number}
export type Drop = "before"|"after"|"inside"
export const items=(f?:Form)=>f && "items" in f?f.items:[]
export const sym=(f?:Form)=>f?.kind==="symbol"?f.value:""
export const op=(f?:Form)=>f?.kind==="list"?sym(f.items[0]):""
export const name=(f?:Form)=>sym(items(f)[1])
export const source=(doc:Document,f:Span)=>doc.text.slice(f.from,f.to)
export const contains=(outer:Span,pos:number)=>outer.from<=pos && pos<outer.to
export const branch=(f:Form)=>["branch","section"].includes(op(f))
export const step=(f:Form)=>["where","expand","compute"].includes(op(f))
export const body=(f:Sequence)=>f.items.slice(op(f)==="view"?2:op(f)==="section"?3:1) as Sequence[]
export const clause=(node:Sequence,kind:string)=>body(node).find(f=>op(f)===kind)
export const partition=(node:Sequence)=>body(node).find(f=>["group","drill","scope"].includes(op(f)))
export const groups=(node:Sequence)=>op(node)==="section" || ["group","drill"].includes(op(partition(node)))
export const replace=(f:Span,insert:string):Edit=>({from:f.from,to:f.to,insert})
export function swap(index:Index,a:Form,b:Form) {
  const take=(f:Form,g:Form)=>({...replace(f,source(index.doc,g)),verbatim:rawRange(index.raw,g)})
  return {edits:[take(a,b),take(b,a)]}
}
export const insert=(from:number,text:string)=>replace({from,to:from},text)
export const append=(f:Sequence,text:string)=>insert(f.to-1," "+text)
export const one=(edit:Edit,focus?:number):Patch=>({edits:[edit],focus})
export const wrap=(f:Form,left:string,right:string):Edit[]=>[insert(f.from,left),insert(f.to,right)]
export const describes:Record<string,string>={
  field:"Field",view:"View",branch:"Branch",section:"Section",use:"Library",defn:"Function",def:"Constant",style:"Style",
  param:"Parameter",state:"State",command:"Command",from:"Sources",append:"Add sources",compute:"Calculate",
  expand:"Expand",group:"Group",scope:"Scope",drill:"Drill down",where:"Filter",measure:"Measure",bind:"Shortcut",
  "bind-heading":"Heading shortcut",heading:"Heading",format:"Result format",sort:"Sort results",order:"Order headings",
  "reset-sort":"Reset sort",hide:"Hidden","keep-empty":"Retain empty"
}
export function label(f:Sequence) {
  const kind=op(f)
  if(kind==="branch") return name(partition(f)) || "Branch"
  if(kind==="compute") return items(f.items[1]).filter((_,i)=>!(i%2)).map(sym).join(", ")
  if(kind==="bind" || kind==="bind-heading") return sym(f.items[2])
  if(["view","section","param","state","use","style","command","measure","expand","group","scope","drill","defn","def"].includes(kind))
    return name(f)
  return ""
}
export function indexDraft(text:string,language:Language):Index {
  const doc=readReorg(normalized(text))
  compileReorg(doc,language)
  const root=doc.forms[0] as Sequence
  const places:Place[]=[]
  function visit(owner:Sequence,depth:number,parent?:Sequence) {
    places.push({form:owner,owner,parent,depth})
    for(const form of body(owner)) {
      if(branch(form)) visit(form,depth+1,owner)
      else places.push({form,owner,depth:depth+1,parent:owner})
    }
  }
  visit(root,0)
  return {raw:text,doc,root,places}
}
export function at(index:Index,pos:number) {
  return index.places.findLast(p=>contains(p.form,pos))??index.places[0]
}
export function ancestors(index:Index,place:Place) {
  return index.places.filter(p=>p.owner===p.form && p.form!==place.form && contains(p.form,place.form.from))
}
export function inherited(index:Index,node:Sequence,kind:string) {
  const parents=ancestors(index,at(index,node.from))
  const results:Sequence[]=[]
  for(const {form} of parents) {
    if(kind==="sort" && clause(form,"reset-sort")) results.length=0
    const field=clause(form,kind)
    if(field) results.push(field)
  }
  return results
}
export function explain(e:unknown) {
  return e instanceof LanguageError?e.message+" "+e.diagnostic.suggestion:e instanceof Error?e.message:"Unable to apply change."
}
export function identifierText(value:string) {
  if(!identifier.test(value)) throw new Error("Start a name with a letter or underscore and use no spaces.")
  return value
}
export function unique(doc:Document,stem:string) {
  const names=new Set(doc.tokens.flatMap(t=>t.kind==="symbol"?[t.value.split(".")[0]]:[]))
  let key=stem
  for(let i=2;names.has(key);i++) key=stem+i
  return key
}

// Validate the complete candidate including scope, dependencies, declarations,
// inactive arms and imports. No projection or host access on the UI thread.
export function checked(index:Index,language:Language,patch:Patch) {
  const edits=[...patch.edits].sort((a,b)=>a.from-b.from || a.to-b.to)
  let previous=0
  for(const e of edits) {
    if(e.from<previous || e.to<e.from || e.to>index.doc.text.length) throw new Error("Overlapping or expired edit.")
    previous=e.to
  }
  const candidate=normalized(applyEdits(index.raw,edits))
  const program=compileReorg(candidate,language)
  const authorized=new Set(language.sources.map(s=>s.alias))
  function validateSources(node:typeof program.template.root,aliases:string[]) {
    for(const alias of aliases) if(!authorized.has(alias)) throw new Error("Unavailable source "+alias)
    for(const child of node.children??[]) validateSources(child,child.append??[])
  }
  validateSources(program.template.root,program.template.from)
  const comments=new Map<string,number>()
  for(const [doc,delta] of [[index.doc,1],[program.document,-1]] as const) {
    for(const token of doc.tokens) if(token.kind==="comment") {
      const key=source(doc,token)
      comments.set(key,(comments.get(key)??0)+delta)
    }
  }
  if([...comments.values()].some(n=>n>0)) throw new Error("This would overwrite a comment. Edit in Source.")
  return edits
}
export function opaque(f:Form):boolean {
  return f.kind==="map" || f.kind==="list" && (!op(f) || ["fn","let"].includes(op(f)))
}
export function protectedRegion(doc:Document,f:Form) {
  const special=(x:Form):boolean=>opaque(x) || op(x)==="defn" || items(x).some(special)
  return special(f) || doc.tokens.some(t=>t.kind==="comment" && contains(f,t.from))
}
export function remove(index:Index,place:Place):Patch {
  if(!place.parent || op(place.form)==="from") throw new Error("A view must have a source clause.")
  if(protectedRegion(index.doc,place.form)) throw new Error("Contains comments or custom code. Review and delete in Source.")
  return one(erase(index.doc,place.form),place.parent.from)
}
export function erase(doc:Document,span:Span) {
  const before=doc.text.slice(0,span.from)
  const space=before.match(/(?:\n[ \t]*|[ \t]+)$/)?.[0]??""
  const after=doc.text[span.to]??""
  // Removing the separator must never fuse two neighboring tokens.
  let from=after && !/[\s)\]}]/.test(after)?span.from:span.from-space.length
  if(doc.text[from]==="\n" && doc.tokens.some(t=>t.kind==="comment" && t.to===from)) from++
  return replace({from,to:span.to},"")
}
const declarations=["use","def","defn","style","state","param","command","prefer","observe"]
export function insertion(node:Sequence,kind:string) {
  if(["where","compute","expand"].includes(kind)) {
    const last=body(node).findLast(step)
    if(last) return last
  }
  let prev=node.items[op(node)==="view"?1:op(node)==="section"?2:0]
  for(const next of body(node)) {
    const k=op(next)
    if(kind==="use" && k!=="use") break
    if(declarations.includes(kind) && k==="from") break
    if(kind==="append" && k!=="append") break
    if(["where","compute","expand"].includes(kind) && !step(next) && ![...declarations,"append","from"].includes(k)) break
    if(!["section","branch"].includes(kind) && branch(next)) break
    prev=next
  }
  return prev
}
function indent(doc:Document,node:Sequence) {
  const start=doc.text.lastIndexOf("\n",node.from-1)+1
  return doc.text.slice(start,node.from).match(/^[ \t]*/)![0]+"  "
}
function after(doc:Document,prev:Form) {
  const tail=doc.text.slice(prev.to).match(/^[ \t]*;[^\n]*/)?.[0]
  return prev.to+(tail?.length??0)
}
export function add(index:Index,node:Sequence,kind:string,code:string):Patch {
  const pos=after(index.doc,insertion(node,kind))
  const prefix="\n"+indent(index.doc,node)
  return one(insert(pos,prefix+code),pos+prefix.length)
}
// Move a full form with immediately attached leading and trailing comments.
// A detached block separated by a blank line stays at its original location.
function attached(doc:Document,f:Sequence) {
  const start=doc.text.lastIndexOf("\n",f.from-1)+1
  let from=f.from
  if(!doc.text.slice(start,f.from).trim()) {
    let line=start
    while(line>0) {
      const prev=doc.text.lastIndexOf("\n",line-2)+1
      const content=doc.text.slice(prev,line-1)
      if(!content.trimStart().startsWith(";")) break
      from=prev+content.indexOf(";")
      line=prev
    }
  }
  return {from,to:after(doc,f)}
}
export function peers(place:Place) {
  return place.parent?body(place.parent).filter(branch(place.form)?branch:step):[]
}
function bindings(node:Sequence) {
  const result=new Map<string,Sequence>()
  if(op(node)==="section") result.set(name(node),node)
  for(const f of body(node)) {
    if(["expand","group","drill","scope"].includes(op(f))) result.set(name(f),f)
    if(op(f)==="drill") result.set(sym(f.items[2]),f)
    if(op(f)==="compute") items(f.items[1]).forEach((x,i)=>{if(i%2===0) result.set(sym(x),f)})
  }
  return result
}
function preventCapture(index:Index,place:Place,parent:Sequence) {
  const previous=new Map<string,Sequence>()
  for(const p of ancestors(index,place)) for(const [key,v] of bindings(p.form)) previous.set(key,v)
  const next=new Map<string,Sequence>()
  for(const p of [...ancestors(index,at(index,parent.from)),{form:parent}])
    for(const [key,v] of bindings(p.form)) next.set(key,v)
  for(const token of index.doc.tokens) if(token.kind==="symbol" && contains(place.form,token.from)) {
    const key=token.value.split(".")[0]
    if(previous.has(key) && next.has(key) && previous.get(key)!==next.get(key))
      throw new Error("Moving would change which declaration supplies "+key+". Choose a different parent.")
  }
}
export function move(index:Index,place:Place,target:Place,where:Drop,copy=false):Patch {
  const {doc}=index, f=place.form
  if(!place.parent || !(branch(f)||step(f))) throw new Error("Move a branch, section or processing step.")
  if(!copy && contains(f,target.form.from)) throw new Error("Cannot move a branch into itself.")
  const parent=where==="inside"?target.form:target.parent
  if(!parent || where==="inside" && target.form!==target.owner ||
    where!=="inside" && !(step(f)?step(target.form):branch(target.form)))
    throw new Error("Drop beside the same kind of item or onto a parent.")
  if(place.parent!==parent) preventCapture(index,place,parent)
  const span=attached(doc,f)
  const text=source(doc,span)
  const dest=where==="before"?attached(doc,target.form).from:
    where==="inside"?after(doc,insertion(parent,op(f))):after(doc,target.form)
  if(!copy && dest>=span.from && dest<=span.to) throw new Error("Already at this position.")
  const space="\n"+indent(doc,parent)
  const prefix=where==="before"?"":space
  const suffix=where==="before"?space:span.to>f.to && doc.text[dest]!=="\n"?space:""
  const deletion=erase(doc,span)
  const newline=index.raw.match(/\r\n?|\n/)?.[0]??"\n"
  const verbatim=prefix.replace(/\n/g,newline)+rawRange(index.raw,span)+suffix.replace(/\n/g,newline)
  const edits:Edit[]=[{...insert(dest,prefix+text+suffix),verbatim}]
  if(!copy) edits.push(deletion)
  const offset=!copy && dest>=deletion.to?deletion.to-deletion.from:0
  return {edits,focus:dest+prefix.length+f.from-span.from-offset}
}
export function shift(index:Index,p:Place,action:"up"|"down"|"in"|"out"|"copy") {
  const siblings=peers(p),i=siblings.indexOf(p.form)
  if(action==="copy") return move(index,p,p,"after",true)
  const target=action==="out"?p.parent:siblings[i+(action==="down"?1:-1)]
  if(!target) throw new Error("No destination in that direction.")
  return move(index,p,at(index,target.from),action==="in"?"inside":action==="up"?"before":"after")
}
