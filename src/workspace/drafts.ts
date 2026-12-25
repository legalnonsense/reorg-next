import {syntax} from "./native-language.js"
import type {Saved,DraftInput,Configuration} from "./protocol.js"
import {syntaxIssues,type Issue} from "./language.js"

export type Draft=Saved & {
  base:string, version:number, config?:Configuration, issues:Issue[], valid:number, generation:number,
  writing:boolean, reset:number, saveError:string
}
export function draft(saved:Saved):Draft {
  return {...saved,base:saved.text,version:0,issues:syntax(normalized(saved.text),saved.format==="reorg",syntaxIssues),
    valid:-1,generation:-1,writing:false,reset:0,saveError:""}
}
export function dirty(d:Draft){return !d.revision || d.text!==d.base}
export function snapshot(d:Draft):DraftInput{return {id:d.id,text:d.text,version:d.version,...(d.format==="reorg" && {format:d.format,config:d.config})}}
export function current(d:Draft,input:DraftInput){return d.id===input.id && d.version===input.version}
export function normalized(text:string){return text.replace(/\r\n?/g,"\n")}

export type Edit={from:number,to:number,insert:string,verbatim?:string}
export function rawRange(raw:string,{from,to}:{from:number,to:number}) {
  let start=from,end=to
  for(let i=0;i<end;i++) if(raw[i]==="\r" && raw[i+1]==="\n"){
    if(i<start) start++
    end++
    i++
  }
  return raw.slice(start,end)
}
// CodeMirror uses LF. Keep only the original separators in history when
// a visual transaction moves text in a document with mixed endings.
export function endings(raw:string) {
  return Array.from(raw.matchAll(/\r\n?|\n/g),m=>m[0]==="\n"?"L":m[0]==="\r"?"R":"B").join("")
}
// Ranges use LF-normalized UTF-16 coordinates in the previous document.
// Splice raw slices so unchanged lines keep even mixed line endings.
export function applyEdits(raw:string, edits:Edit[]) {
  const newline=raw.match(/\r\n?|\n/)?.[0]??"\n"
  let last=0, offset=0, result=""
  function advance(to:number) {
    for(;offset<to;offset++){
      if(raw[last]==="\r" && raw[last+1]==="\n") last++
      last++
    }
  }
  for(const e of edits){
    const start=last
    advance(e.from)
    result+=raw.slice(start,last)+(e.verbatim??e.insert.replace(/\n/g,newline))
    advance(e.to)
  }
  return result+raw.slice(last)
}
export function edit(d:Draft,edits:Edit[],separators?:string) {
  let raw=applyEdits(d.text,edits)
  if(separators!==undefined) {
    let i=0
    raw=normalized(raw).replace(/\n/g,()=>({B:"\r\n",R:"\r",L:"\n"}[separators[i++]]??"\n"))
  }
  d.text=normalized(raw)===normalized(d.base)?d.base:raw
  d.version++
  d.issues=syntax(normalized(d.text),d.format==="reorg",syntaxIssues)
}
export function acknowledge(d:Draft,saved:Saved){
  if(d.id!==saved.id) throw new Error("Unexpected library acknowledgement")
  d.revision=saved.revision
  d.name=saved.name
  d.base=saved.text
  // The user may already be working on a later version.
}

export class Debounce {
  private timer?:ReturnType<typeof setTimeout>
  cancel(){clearTimeout(this.timer);this.timer=undefined}
  schedule(run:()=>void) {
    this.cancel()
    this.timer=setTimeout(()=>{this.timer=undefined;run()},180)
  }
}
