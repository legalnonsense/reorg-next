import {EditorState,StateField,type Range} from "@codemirror/state"
import {Decoration,EditorView} from "@codemirror/view"
import {foldService,indentService,indentUnit} from "@codemirror/language"
import {readReorg,type Document,type Sequence} from "../src/language/reader.js"
import {nativeHints} from "../src/workspace/native-language.js"
import type {Language} from "../src/workspace/protocol.js"

function parse(state:EditorState) {
  const doc=readReorg(state.doc.toString())
  const ranges:Range<Decoration>[]=[]
  let head=false
  const names=new Set(["view","command","style","def","defn","param","state","section","group","expand"])
  let declaration=false
  for(const token of doc.tokens) {
    if(token.kind==="space") continue
    const cls=token.kind==="comment"?"comment":token.kind==="open" || token.kind==="close"?"punct":
      token.kind==="literal"?typeof token.value==="string"?"string":"literal":
      token.kind==="symbol"?head?"head":declaration?"name":token.value.startsWith(".")?"field":
        token.value.startsWith(":")?"literal":"symbol":"invalid"
    ranges.push(Decoration.mark({class:"reorg-"+cls}).range(token.from,token.to))
    if(token.kind!=="comment"){
      declaration=head && token.kind==="symbol" && names.has(token.value)
      head=token.kind==="open" && doc.text[token.from]==="("
    }
  }
  const pairs=new Map<number,number>()
  const sequences:Sequence[]=[]
  function collect(forms:Document["forms"]) {
    for(const form of forms) if("items" in form) {
      sequences.push(form)
      if(form.closed) {
        pairs.set(form.from,form.to-1)
        pairs.set(form.to-1,form.from)
      }
      collect(form.items)
    }
  }
  collect(doc.forms)
  return {doc,pairs,sequences,marks:Decoration.set(ranges)}
}
export const reorgState=StateField.define({
  create:parse,update:(prev,tr)=>tr.docChanged?parse(tr.state):prev,
  provide:field=>EditorView.decorations.from(field,v=>v.marks)
})

export const nativeExtensions=[
  reorgState,
  EditorState.languageData.of(()=>[{closeBrackets:{brackets:["(","[","{",'"']},commentTokens:{line:";"},indentOnInput:/^\s*[)\]}]$/}]),
  indentUnit.of("  "),
  indentService.of((ctx,pos)=>{
    const {sequences}=ctx.state.field(reorgState)
    const end=ctx.simulatedBreak!==pos && /^\s*[)\]}]/.test(ctx.lineAt(pos).text)
    let level=0
    for(const form of sequences){
      if(form.from>=pos) break
      if(!form.closed || form.to>pos) level++
    }
    return Math.max(0,level-Number(end))*ctx.unit
  }),
  foldService.of((state,start,end)=>{
    const first=state.field(reorgState).sequences.find(s=>s.closed && s.from>=start && s.from<end && s.to>end+1)
    return first?{from:end,to:first.to-1}:null
  }),
  EditorView.decorations.compute(["selection",reorgState],state=>{
    const {pairs}=state.field(reorgState)
    const {head}=state.selection.main
    const i=pairs.has(head)?head:head-1,j=pairs.get(i)
    if(j===undefined) return Decoration.none
    const mark=Decoration.mark({class:"cm-matchingBracket"})
    return Decoration.set([mark.range(i,i+1),mark.range(j,j+1)],true)
  })
]

export function hints(state:EditorState,language:Language) {
  const doc=state.field(reorgState,false)?.doc??readReorg(state.doc.toString())
  return nativeHints(doc.text,state.selection.main.head,language,doc)
}
