import {applyEdits,normalized,type Edit} from "./drafts.js"
import type {EntryForm,Range} from "../org/entry-model.js"

function bodyRange(text:string,r:Range) {
  return {from:r.from,to:r.to-Number(r.to>r.from && text[r.to-1]==="\n")}
}
export function fields(form:EntryForm) {
  const text=normalized(form.text)
  const get=(r?:Range)=>r?text.slice(r.from,r.to):""
  return {
    title:get(form.title),todo:get(form.todo),priority:get(form.priority).slice(2,-1),
    tags:get(form.tags).split(":").filter(Boolean).join(" "),
    scheduled:form.scheduled?.day??"",deadline:form.deadline?.day??"",
    properties:form.properties.map(p=>({name:p.name,value:p.value,remove:false})),
    bodies:form.bodies.length?form.bodies.map(r=>get(bodyRange(text,r))):[""]
  }
}
type Values=ReturnType<typeof fields>
function tags(s:string) {return s.split(/[:\s]+/).filter(Boolean)}
function weekday(day:string) {
  const d=new Date(day+"T00:00:00Z")
  if(!/^\d{4}-\d{2}-\d{2}$/.test(day) || !Number.isFinite(+d) || d.toISOString().slice(0,10)!==day)
    throw new Error("Enter a valid calendar date.")
  return ["Sun","Mon","Tue","Wed","Thu","Fri","Sat"][d.getUTCDay()]
}
// One minimal changed region, keeping the original prefix and suffix even
// inside free text. Never split a UTF-16 surrogate pair at the boundary.
export function difference(before:string,after:string,offset=0):Edit {
  let a=0,b=before.length,c=after.length
  while(a<b && a<c && before[a]===after[a]) a++
  if(a && /[\uD800-\uDBFF]/.test(before[a-1])) a--
  while(b>a && c>a && before[b-1]===after[c-1]) {b--;c--}
  if(b<before.length && /[\uDC00-\uDFFF]/.test(before[b])) {b++;c++}
  return {from:offset+a,to:offset+b,insert:after.slice(a,c)}
}

// Edit only native, local fields. Locations are supplied by the Org worker.
// No matching by title, outline text, projected position, or derived metadata.
export function renderFields(f:EntryForm,v:Values) {
  const old=fields(f),text=normalized(f.text),edits:Edit[]=[]
  const splice=(r:Range,insert:string)=>edits.push({...r,insert})
  const insert=(from:number,value:string)=>splice({from,to:from},value)
  const line=text.indexOf("\n")<0?text.length:text.indexOf("\n")
  function token(range:Range|undefined,at:number,value:string) {
    if(!range) {if(value) insert(at," "+value)}
    else if(value) splice(range,value)
    else splice({from:range.from-Number(/[ \t]/.test(text[range.from-1])),to:range.to},"")
  }
  if(v.todo!==old.todo) token(f.todo,f.stars.to,v.todo)
  if(v.priority!==old.priority) token(f.priority,f.todo?.to??f.stars.to,v.priority?"[#"+v.priority+"]":"")
  if(v.title!==old.title) {
    const lead=!old.title && !/[ \t]/.test(text[f.title.from-1])?" ":""
    const gap=f.title.to===f.tags?.from && tags(v.tags).length?" ":""
    splice(f.title,lead+v.title+gap)
  }
  if(v.tags!==old.tags){
    const local=tags(v.tags)
    if(!local.length && f.tags && f.title.to===f.tags.from) splice(f.tags,"")
    else token(f.tags,line,local.length?":"+local.join(":")+":":"")
  }
  const addLines:string[]=[],planningEdits:Edit[]=[],extra:string[]=[]
  for(const k of ["scheduled","deadline"] as const) {
    const original=f[k],day=v[k]
    if(old[k]===day) continue
    if(f.ambiguous) throw new Error("Ambiguous planning line. Edit it in Org source.")
    if(!original) {if(day) extra.push(k.toUpperCase()+": <"+day+" "+weekday(day)+">");continue}
    if(!day) {
      planningEdits.push({...original.whole,insert:""})
      continue
    }
    const end=original.range.to
    const dow=text.slice(end,original.whole.to).match(/^([ \t]+)(Mon|Tue|Wed|Thu|Fri|Sat|Sun)\b/)
    planningEdits.push({from:original.range.from,to:end+(dow?.[0].length??0),insert:day+(dow?dow[1]+weekday(day):"")})
  }
  if(f.planning && (planningEdits.length || extra.length)) {
    const {from,to}=f.planning
    let next=text.slice(from,to)
    for(const e of planningEdits.sort((x,y)=>y.from-x.from))
      next=next.slice(0,e.from-from)+e.insert+next.slice(e.to-from)
    if(extra.length) next+=(next.trim()?" ":"")+extra.join(" ")
    if(!next.trim()) splice({from,to:to+Number(text[to]==="\n")},"")
    else splice(f.planning,next)
  } else if(extra.length) addLines.push(extra.join(" "))
  const props:string[]=[]
  v.properties.forEach(({name,value,remove},i)=>{
    const p=f.properties[i]
    if(p) {
      if(remove) splice({from:p.line.from,to:p.line.to+Number(text[p.line.to]==="\n")},"")
      else if(value!==p.value) splice(p.range,(p.range.from===p.range.to && text[p.range.from-1]===":"?" ":"")+value)
    } else if(!remove && (name || value)) {
      if(!/^[\p{L}\p{N}_@#%.-]+$/u.test(name) || /^(?:END|PROPERTIES)$/i.test(name))
        throw new Error("Enter a property name without spaces or colons.")
      props.push(":"+name+": "+value)
    }
  })
  if(props.length) {
    if(f.propertyEnd!==undefined) insert(f.propertyEnd,props.join("\n")+"\n")
    else addLines.push(":PROPERTIES:",...props,":END:")
  }
  if(addLines.length) {
    const after=f.planning?.to??line
    const next=after+Number(text[after]==="\n")
    insert(next,(next===after?"\n":"")+addLines.join("\n")+"\n")
  }
  if(!f.bodies.length && v.bodies[0])
    insert(text.length,(!text.endsWith("\n") && !addLines.length?"\n":"")+v.bodies[0]+"\n")
  for(const [i,r] of f.bodies.entries()) if(v.bodies[i]!==old.bodies[i]){
    const range=bodyRange(text,r)
    const edit=difference(old.bodies[i],v.bodies[i],range.from)
    if(r.to<text.length && r.to===range.to && edit.to===r.to && !edit.insert.endsWith("\n")) edit.insert+="\n"
    edits.push(edit)
  }
  edits.sort((a,b)=>a.from-b.from || a.to-b.to)
  if(edits.some((e,i)=>i && e.from<edits[i-1].to)) throw new Error("Overlapping Org fields. Edit in source.")
  return applyEdits(f.text,edits)
}

// A title that starts with a TODO keyword, for instance, could change two
// fields. Require the author to resolve such reinterpretations explicitly.
export function verifyFields(wanted:Values,parsed:EntryForm) {
  const actual=fields(parsed)
  const different=(label:string)=>{throw new Error("Emacs read "+label+" differently. Review the Org source.")}
  for(const name of ["title","todo","priority","scheduled","deadline"] as const)
    if(wanted[name]!==actual[name]) different(name)
  if(tags(wanted.tags).join(" ")!==actual.tags) different("local tags")
  const props=wanted.properties.filter(x=>!x.remove)
  if(props.length!==actual.properties.length || props.some(({name,value},i)=>!name ||
    name!==actual.properties[i].name || value!==actual.properties[i].value)) different("local properties")
}
