import {EditorState,StateEffect,Transaction} from "@codemirror/state"
import {EditorView,lineNumbers,keymap,highlightActiveLine} from "@codemirror/view"
import {defaultKeymap,history,historyKeymap,invertedEffects,isolateHistory,undo,redo} from "@codemirror/commands"
import {search,searchKeymap} from "@codemirror/search"
import {normalized,applyEdits,endings,type Edit} from "../src/workspace/drafts.js"
import {difference} from "../src/workspace/entry-fields.js"

// The raw draft retains mixed line endings even though CodeMirror measures
// LF-normalized UTF-16. The history contains separator information only.
const separators=StateEffect.define<string>()
export function orgCode(parent:HTMLElement,initial:string,changed:(raw:string,visual:boolean)=>void) {
  let raw=initial,field="",visual=false
  const view=new EditorView({parent,state:EditorState.create({
    doc:normalized(raw),extensions:[
      EditorView.cspNonce.of(document.querySelector<HTMLMetaElement>('meta[name="style-nonce"]')?.content??""),
      EditorView.contentAttributes.of({"aria-label":"Org entry source",spellcheck:"false"}),
      history(),lineNumbers(),highlightActiveLine(),EditorView.lineWrapping,search({top:true}),
      keymap.of([...historyKeymap,...searchKeymap,...defaultKeymap]),
      invertedEffects.of(tr=>tr.docChanged && (raw.includes("\r") || tr.effects.some(e=>e.is(separators)))?
        [separators.of(endings(raw))]:[]),
      EditorView.updateListener.of(u=>{
        if(!u.docChanged) return
        if(!visual) field=""
        const edits:Edit[]=[]
        u.changes.iterChanges((from,to,_a,_b,value)=>edits.push({from,to,insert:value.toString()}))
        raw=applyEdits(raw,edits)
        const lines=u.transactions.flatMap(t=>t.effects).filter(e=>e.is(separators)).at(-1)?.value
        if(lines!==undefined) {
          let i=0
          raw=normalized(raw).replace(/\n/g,()=>({B:"\r\n",L:"\n",R:"\r"}[lines[i++]]??"\n"))
        }
        if(normalized(raw)===normalized(initial)) raw=initial
        changed(raw,visual)
      })
    ]
  })})
  return {
    view,undo:()=>undo(view),redo:()=>redo(view),
    apply(next:string,key:string) {
      if(next===raw) return
      const change=difference(normalized(raw),normalized(next))
      visual=true
      try {
        view.dispatch({changes:change,effects:separators.of(endings(next)),
          annotations:[Transaction.userEvent.of("input.type"),...(key!==field?[isolateHistory.of("before")]:[])]})
        field=key
      } finally {visual=false}
    }
  }
}
