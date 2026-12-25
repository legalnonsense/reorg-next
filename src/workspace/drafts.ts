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

export type Edit={from:number,to:number,insert:string}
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
    result+=raw.slice(start,last)+e.insert.replace(/\n/g,newline)
    advance(e.to)
  }
  return result+raw.slice(last)
}
export function edit(d:Draft,edits:Edit[]) {
  const raw=applyEdits(d.text,edits)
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
