import {templateKeys} from "./emacs.js"
import {javascript} from "@codemirror/lang-javascript"
import {isScript} from "../src/language/script.js"
import {Compartment,EditorState, StateEffect} from "@codemirror/state"
import {EditorView, lineNumbers, keymap, highlightActiveLine, highlightActiveLineGutter} from "@codemirror/view"
import {bracketMatching, foldGutter, foldKeymap, indentOnInput, HighlightStyle, syntaxHighlighting} from "@codemirror/language"
import {defaultKeymap, history, historyKeymap, invertedEffects} from "@codemirror/commands"
import {search, searchKeymap, highlightSelectionMatches} from "@codemirror/search"
import {autocompletion, closeBrackets, closeBracketsKeymap, insertCompletionText, type CompletionContext} from "@codemirror/autocomplete"
import {json} from "@codemirror/lang-json"
import {tags} from "@lezer/highlight"
import {nativeHints} from "../src/workspace/native-language.js"
import {nativeExtensions,reorgState,hints} from "./reorg-mode.js"
import {completions} from "../src/workspace/language.js"
import {endings,type Edit} from "../src/workspace/drafts.js"
import type {Language} from "../src/workspace/protocol.js"

export const separators=StateEffect.define<string>()
export type Session={state:EditorState, scroll?:ReturnType<EditorView["scrollSnapshot"]>,reset:number}

const colors=HighlightStyle.define([
  {tag:tags.propertyName,color:"var(--key)"},
  {tag:tags.string,color:"var(--accent)"},
  {tag:[tags.number,tags.bool,tags.null],color:"var(--literal)"},
  {tag:tags.punctuation,color:"var(--sub)"}
])

export function editor(parent:HTMLElement, text:string, previous:Session|undefined,
  language:()=>Language, changed:(edits:Edit[],composing:boolean,separators?:string)=>void,
  native=false, help?:(hint:ReturnType<typeof nativeHints>)=>void, cursor?:(pos:number)=>void, raw?:()=>string) {
  const mode=new Compartment()
  const extension=(script:boolean)=>script?[javascript(),bracketMatching(),syntaxHighlighting(colors)]:nativeExtensions
  function complete(context:CompletionContext) {
    if(!context.explicit && !context.matchBefore(native?/["\w.!?:@/-]+$/:/["\w@.-]+$/)) return null
    const source=context.state.doc.toString()
    const {from,to,options}=native ?
      nativeHints(source,context.pos,language(),context.state.field(reorgState,false)?.doc) :
      completions(source,context.pos,language())
    if(!options.length) return null
    const start=Math.min(context.pos,from+Number(source[from]==='"'))
    return {from:start,options:options.map(h=>({
      label:h.label,detail:h.detail,info:h.info,
      apply:(view:EditorView,_completion:unknown,_start:number,end:number)=>{
        const finish=end+(to-context.pos)
        view.dispatch(insertCompletionText(view.state,h.insert??h.label,from,finish))
      }
    }))}
  }
  const extensions=[
    EditorView.cspNonce.of(document.querySelector<HTMLMetaElement>('meta[name="style-nonce"]')?.content??""),
    EditorView.contentAttributes.of({"aria-label":native?"Template Reorg":"Template JSON",spellcheck:"false"}),
    native?mode.of(extension(isScript(text))):[json(),bracketMatching(),syntaxHighlighting(colors)],history(),lineNumbers(),foldGutter(),highlightActiveLine(),highlightActiveLineGutter(),
    indentOnInput(),closeBrackets(),
    search({top:true}),highlightSelectionMatches(),
    templateKeys.of([]),autocompletion({override:[complete],interactionDelay:0}),
    keymap.of([...closeBracketsKeymap,...searchKeymap,...historyKeymap,...foldKeymap,...defaultKeymap]),
    EditorState.transactionExtender.of(tr=>{
      if(!native || !tr.docChanged)return null
      const script=isScript(tr.newDoc.toString())
      if(!!tr.startState.field(reorgState,false)===script)return {effects:mode.reconfigure(extension(script))}
      return null
    }),
    invertedEffects.of(tr=>raw && tr.effects.some(e=>e.is(separators))?[separators.of(endings(raw()))]:[]),
    EditorView.updateListener.of(update=>{
      if(native && (update.selectionSet || update.docChanged)) help?.(hints(update.state,language()))
      if(!update.docChanged) { if(update.selectionSet && update.view.hasFocus) cursor?.(update.state.selection.main.head);return }
      const edits:Edit[]=[]
      update.changes.iterChanges((from,to,_a,_b,insert)=>edits.push({from,to,insert:insert.toString()}))
      const lines=update.transactions.flatMap(t=>t.effects).find(e=>e.is(separators))
      changed(edits,update.view.composing,lines?.value)
      if(update.view.hasFocus) cursor?.(update.state.selection.main.head)
    })
  ]
  const state=previous && previous.state.doc.toString()===text ?
    previous.state.update({effects:StateEffect.reconfigure.of(extensions)}).state :
    EditorState.create({doc:text,extensions})
  if(native) help?.(hints(state,language()))
  return new EditorView({parent,state,scrollTo:previous?.scroll})
}
