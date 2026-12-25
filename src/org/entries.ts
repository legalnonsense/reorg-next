// The host edits only Emacs-located, direct entry bytes. All proposed layouts
// (including structural operations) are checked against a fresh native parse.
import {readOrg,type Replacement,type Span} from "./index.js"
import {fail} from "./wire.js"
import type {Fields,Path,Snapshot} from "../model.js"
import type {EntryForm,EntryOp,EntryRef,Range,Destination,EntryChoice} from "./entry-model.js"

type Batch=Awaited<ReturnType<typeof readOrg>>
type Row=Snapshot["records"][number]
type Part={bytes:Buffer,level:number,row?:Row,parent?:Part}
type Expected={start:number,level:number,id?:string,todo?:string,todoType?:string,checkTodo?:boolean}
export type Plan={changes:Replacement[],layout:Record<string,Expected[]>,edited?:{alias:string,index:number}}
function requireEntry(ok:unknown,message:string):asserts ok {
  if(!ok) fail("ENTRY",message)
}
function spans(row:Row,path:Path) {
  const key=JSON.stringify(path)
  return row.origins?.find(o=>JSON.stringify(o.path)===key)?.spans??[]
}
function bounds(r:Row):Span {
  const s=spans(r,[])
  requireEntry(s.length===1,"Ambiguous entry origin")
  return s[0]
}
function locate(batch:Batch,ref:EntryRef) {
  const s=batch.snapshots[ref.alias]
  requireEntry(s?.adapter==="org" && s.key===ref.key && s.revision===ref.revision,"Org revision expired. Reload sources.")
  const i=s.records.findIndex(r=>r.id===ref.id)
  requireEntry(i>=0,"Entry no longer exists")
  return {s,i}
}
function last(rows:Row[],i:number) {
  let j=i+1
  while(j<rows.length && Number(rows[j].fields.level)>Number(rows[i].fields.level)) j++
  return j
}
export function choices(batch:Batch,alias:string):EntryChoice[] {
  const s=batch.snapshots[alias],bytes=batch.original(s.key,s.revision)
  let offset=0,line=1
  return s.records.map(row=>{
    const start=bounds(row)[0]
    while(offset<start) if(bytes[offset++]===10) line++
    return {id:String(row.id),level:Number(row.fields.level),line,title:String(row.fields.title).slice(0,150)}
  })
}
export function openEntry(batch:Batch,ref:EntryRef) {
  const {s,i}=locate(batch,ref)
  return {form:describeEntry(batch,s,i),children:last(s.records,i)-i-1}
}
function eol(bytes:Buffer) {
  const pos=bytes.indexOf(10)
  return pos>0 && bytes[pos-1]===13?"\r\n":"\n"
}
function describeEntry(batch:Batch,s:Snapshot,i:number):EntryForm {
  const row=s.records[i],f=row.fields
  const [start,end]=bounds(row)
  requireEntry(end-start<=1<<20,"This entry is over 1 MiB")
  const bytes=batch.original(s.key,s.revision)
  const direct=bytes.subarray(start,end),raw=direct.toString(),text=raw.replaceAll("\r\n","\n")
  const positions=new Map<number,number>()
  let b=start,u=0
  positions.set(b,u)
  // Index just the UTF-8 boundaries needed for fields in this entry.
  const needed=new Set<number>()
  for(const o of row.origins??[]) for(const pair of o.spans??[]) for(const x of pair) needed.add(x)
  for(const ch of raw) {
    b+=Buffer.byteLength(ch)
    if(ch!=="\r") u+=ch.length
    if(needed.has(b)) positions.set(b,u)
  }
  function range([a,b]:Span):Range {
    const from=positions.get(a),to=positions.get(b)
    requireEntry(from!==undefined && to!==undefined && from<=to,"Field is outside its direct entry")
    return {from,to}
  }
  function one(...p:Path) {
    const matches=spans(row,p)
    requireEntry(matches.length===1,"Expected one directly written field")
    return range(matches[0])
  }
  const optional=(name:string)=>f[name]===undefined?undefined:one(name)
  const local=f.localTags as string[]
  const meta=batch.metadata[s.key]
  let line=1
  for(let at=0;at<start;at++) if(bytes[at]===10) line++
  const data:EntryForm={
    text:raw,line,level:Number(f.level),title:one("title"),stars:one("level"),todo:optional("todo"),priority:optional("priority"),
    todos:meta.todos,priorities:meta.priorities,newline:eol(direct.includes(10)?direct:bytes),
    inheritedTags:(f.tags as string[]).filter(t=>!local.includes(t)),inherited:f.inheritedProperties as Record<string,string>,
    bodies:spans(row,["body"]).map(range),ambiguous:false,
    properties:(f.propertyEntries as Fields[]).map((p,j)=>({name:String(p.rawName),value:String(p.value),
      range:one("propertyEntries",j,"value"),line:one("propertyEntries",j)}))
  }
  if(local.length) {
    const from=one("localTags",0).from-1,to=one("localTags",local.length-1).to+1
    requireEntry(text[from]===":" && text[to-1]===":","Ambiguous local tags")
    data.tags={from,to}
  }
  const drawer=(f.drawers as Fields[]).findIndex(d=>String(d.name).toUpperCase()==="PROPERTIES")
  if(drawer>=0) data.propertyEnd=one("drawers",drawer,"content").to
  data.ambiguous=batch.warnings.some(w=>w.key===s.key && w.code.startsWith("PLANNING") && w.span && w.span[0]>=start && w.span[0]<end)
  for(const [j,event] of (f.events as Fields[]).entries()) {
    if((event.context as Fields).place!=="planning") continue
    const stamp=one("events",j,"raw")
    const lineEnd=text.indexOf("\n",stamp.to)
    data.planning={from:text.lastIndexOf("\n",stamp.from)+1,to:lineEnd===-1?text.length:lineEnd}
    const kind=event.kind
    if(kind!=="scheduled" && kind!=="deadline") continue
    const tokens=event.tokens as Fields[],key=kind.toUpperCase()+":"
    const from=text.lastIndexOf(key,stamp.from)
    if(data[kind] || tokens.length!==1 || !tokens[0].day || from<data.planning.from || text.slice(from+key.length,stamp.from).trim()) {
      data.ambiguous=true
      continue
    }
    data[kind]={day:String(tokens[0].day),range:one("events",j,"tokens",0,"day"),whole:{from,to:stamp.to},stamp:String(event.raw)}
  }
  return data
}

function content(text:string) {
  requireEntry(typeof text==="string" && !/[\uD800-\uDFFF]/u.test(text) && !/\0|\r(?!\n)/.test(text) &&
    Buffer.byteLength(text)<=1<<20,"Use a UTF-8 entry up to 1 MiB with LF or CRLF")
  return Buffer.from(text)
}
export function prepare(batch:Batch,ref:EntryRef|undefined,op:EntryOp):Plan {
  const files=new Map<string,{original:Buffer,prefix:Buffer,parts:Part[],newline:Buffer}>()
  function file(alias:string) {
    const known=files.get(alias)
    if(known) return known
    const s=batch.snapshots[alias]
    requireEntry(s?.adapter==="org","Unavailable Org file")
    const original=batch.original(s.key,s.revision),stack:Part[]=[]
    const parts=s.records.map(row=>{
      const [a,z]=bounds(row),level=Number(row.fields.level)
      while(stack.length && stack.at(-1)!.level>=level) stack.pop()
      const part={bytes:original.subarray(a,z),level,row,parent:stack.at(-1)}
      stack.push(part)
      return part
    })
    const prefix=original.subarray(0,s.records.length?bounds(s.records[0])[0]:original.length)
    const data={original,prefix,parts,newline:Buffer.from(eol(original))}
    files.set(alias,data)
    return data
  }
  function destination(to:Destination) {
    const s=batch.snapshots[to.alias]
    requireEntry(s && s.revision===to.revision,"Destination changed. Reload and review.")
    const data=file(to.alias)
    if(to.where==="end") {
      requireEntry(to.anchor===undefined,"Unexpected destination anchor")
      return {data,level:1,parent:undefined,index:data.parts.length}
    }
    const i=data.parts.findIndex(p=>p.row?.id===to.anchor)
    requireEntry(i>=0 && to.anchor,"Missing destination or move into own subtree")
    const target=data.parts[i]
    let index=i
    if(to.where!=="before") {
      index++
      while(index<data.parts.length && data.parts[index].level>target.level) index++
    }
    const child=to.where==="child"
    return {data,level:target.level+Number(child),parent:child?target:target.parent,index}
  }
  let edited:Plan["edited"]
  if(op.kind==="create") {
    requireEntry(!ref,"Unexpected entry for creation")
    const {data,level,parent,index}=destination(op.to)
    const bytes=content(op.text)
    requireEntry(bytes.subarray(0,2).toString()==="* ","New entries start with one star and a space")
    data.parts.splice(index,0,{bytes:Buffer.concat([Buffer.from("*".repeat(level-1)),bytes]),level,parent})
    edited={alias:op.to.alias,index}
  } else {
    requireEntry(ref,"Select an entry first")
    const {s,i}=locate(batch,ref)
    const parts=file(ref.alias).parts
    if(op.kind==="update") {
      parts[i].bytes=content(op.text)
      edited={alias:ref.alias,index:i}
    } else {
      const moving=parts.splice(i,last(s.records,i)-i)
      if(op.kind==="move") {
        const {data,level,parent,index}=destination(op.to)
        const delta=level-moving[0].level
        moving[0].parent=parent
        for(const part of moving) {
          requireEntry(part.level+delta<=1024,"Heading level too deep")
          if(delta) part.bytes=Buffer.concat([Buffer.from("*".repeat(part.level+delta)),part.bytes.subarray(part.level)])
          part.level+=delta
        }
        data.parts.splice(index,0,...moving)
      } else requireEntry(op.kind==="delete","Unknown entry operation")
    }
  }
  const changes:Replacement[]=[],layout:Plan["layout"]=Object.create(null)
  for(const [alias,{original,prefix,parts,newline}] of files) {
    const chunks=[prefix],stack:Part[]=[]
    let pos=prefix.length,prior=prefix
    layout[alias]=parts.map((part,index)=>{
      while(stack.length && stack.at(-1)!.level>=part.level) stack.pop()
      requireEntry(stack.at(-1)===part.parent,"This placement would change an unrelated heading's parent")
      stack.push(part)
      if(prior.length && prior.at(-1)!==10 && !(pos===3 && prior.equals(Buffer.from("\ufeff")))) {
        chunks.push(newline)
        pos+=newline.length
      }
      const start=pos
      prior=part.bytes
      pos+=prior.length
      chunks.push(prior)
      return {start,level:part.level,id:part.row?.fields.orgId as string|undefined,
        checkTodo:!(edited && edited.alias===alias && edited.index===index),
        todo:part.row?.fields.todo as string|undefined,todoType:part.row?.fields.todoType as string|undefined}
    })
    changes.push({alias,before:original,after:Buffer.concat(chunks)})
  }
  // Install the receiving copy first, also when a cross-file move is undone.
  if(op.kind==="move") changes.reverse()
  return {changes,layout,edited}
}

export function verifyLayout(batch:Batch,layout:Plan["layout"]) {
  for(const [alias,expected] of Object.entries(layout)) {
    const actual=batch.snapshots[alias]?.records
    requireEntry(actual?.length===expected.length,"Edit exactly one entry. Use New or Move to change the outline.")
    expected.forEach(({start,level,id,todo,todoType,checkTodo},i)=>{
      const row=actual[i]
      requireEntry(bounds(row)[0]===start && row.fields.level===level,"Entry boundary or heading level changed. Use Move.")
      requireEntry(!id || row.fields.orgId===id,"Existing Org IDs cannot be removed or changed")
      requireEntry(!checkTodo || row.fields.todo===todo && row.fields.todoType===todoType,
        "This would reinterpret TODO keywords on another entry")
    })
  }
}
export async function preview(batch:Batch,ref:EntryRef|undefined,op:EntryOp,source:{file:string,settings?:import("./wire.js").Settings,key?:string},emacs?:string) {
  requireEntry(op.kind==="create" || op.kind==="update","Expected a draft")
  // A new draft uses top-level syntax even if it will be inserted as a child.
  const plan=prepare(batch,ref,op.kind==="create"?{...op,to:{alias:op.to.alias,revision:op.to.revision,where:"end"}}:op)
  const {alias,index}=plan.edited!
  const checked=await readOrg({[alias]:source},{emacs},plan.changes)
  verifyLayout(checked,plan.layout)
  return describeEntry(checked,checked.snapshots[alias],index)
}
