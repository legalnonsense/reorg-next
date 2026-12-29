import {Compartment,Prec,StateEffect,StateField} from "@codemirror/state"
import {EditorView,keymap,type Command,type KeyBinding} from "@codemirror/view"
import {cursorDocEnd,cursorDocStart,cursorGroupBackward,cursorGroupForward,cursorPageUp,
  emacsStyleKeymap,selectAll,selectDocEnd,selectDocStart,selectGroupBackward,selectGroupForward,
  selectPageDown,selectPageUp,undo} from "@codemirror/commands"
import {closeCompletion,startCompletion} from "@codemirror/autocomplete"
import {closeSearchPanel,openSearchPanel,findNext,findPrevious} from "@codemirror/search"

export const templateKeys=new Compartment()
const mark=StateEffect.define<boolean>()
const kill=StateEffect.define<string>()
// Only the current template's in-memory editor state holds killed text.
const editing=StateField.define({
  create:()=>({marked:false,text:"",append:false}),
  update(previous,tr){
    const killed=tr.effects.find(e=>e.is(kill))
    if(killed)return {marked:false,text:killed.value,append:tr.docChanged}
    const toggle=tr.effects.find(e=>e.is(mark))
    if(toggle || tr.docChanged || tr.selection)return {
      marked:toggle?.value??(previous.marked && !tr.docChanged && !tr.isUserEvent("select.pointer")),
      text:previous.text,append:false
    }
    return previous
  }
})

function setMark(view:EditorView,active:boolean) {
  view.dispatch({selection:{anchor:view.state.selection.main.head},effects:[
    mark.of(active),EditorView.announce.of(active?"Mark set":"Mark cleared")
  ]})
  return true
}

function cut(view:EditorView,unit:"line"|"forward"|"backward"|"copy"){
  const {state}=view,range=state.selection.main,previous=state.field(editing)
  let {from,to}=range
  if(range.empty){
    if(unit==="copy")return true
    if(unit==="line"){
      const end=state.doc.lineAt(from).to
      to=end===from?Math.min(from+1,state.doc.length):end
    }else if(unit==="forward")to=view.moveByGroup(range,true).head
    else from=view.moveByGroup(range,false).head
  }
  if(from===to)return true
  const part=state.sliceDoc(from,to)
  const text=!previous.append || !range.empty?part:unit==="backward"?part+previous.text:previous.text+part
  view.dispatch({
    changes:unit==="copy"?undefined:{from,to},
    selection:{anchor:unit==="copy"?range.head:from},
    effects:kill.of(text),userEvent:unit==="copy"?"select":"delete.cut",scrollIntoView:true
  })
  return true
}

export function emacsBindings(save:()=>void) {
  const bindings:KeyBinding[]=[
    ...emacsStyleKeymap.filter(b=>b.key!=="Ctrl-k"),
    {key:"Alt-b",run:cursorGroupBackward,shift:selectGroupBackward},
    {key:"Alt-f",run:cursorGroupForward,shift:selectGroupForward},
    {key:"Alt-<",run:cursorDocStart,shift:selectDocStart},
    {key:"Alt->",run:cursorDocEnd,shift:selectDocEnd},
    {key:"Alt-v",run:cursorPageUp,shift:selectPageUp},
    {key:"Ctrl-Space",run:v=>setMark(v,!v.state.field(editing).marked)},
    {key:"Ctrl-g",run:v=>{closeCompletion(v);return setMark(v,false)}},
    {key:"Ctrl-g",scope:"search-panel",run:closeSearchPanel},
    {key:"Ctrl-k",run:v=>cut(v,"line")},
    {key:"Alt-d",run:v=>cut(v,"forward")},
    {key:"Alt-Backspace",run:v=>cut(v,"backward")},
    {key:"Alt-w",run:v=>cut(v,"copy")},
    {key:"Ctrl-y",run:v=>{
      const {text}=v.state.field(editing)
      if(text)v.dispatch({...v.state.replaceSelection(text),userEvent:"input.paste",scrollIntoView:true})
      return true
    }},
    {key:"Ctrl-/",run:undo},
    {key:"Ctrl-x u",run:undo},
    {key:"Ctrl-x h",run:selectAll},
    {key:"Ctrl-x Ctrl-s",run:()=>{save();return true}},
    {key:"Ctrl-s",run:openSearchPanel},
    {key:"Ctrl-s",scope:"search-panel",run:findNext},
    {key:"Ctrl-r",scope:"search-panel",run:findPrevious},
    {key:"Alt-/",run:startCompletion}
  ]
  // Consume even a failed movement at the document boundary. Otherwise e.g.
  // Ctrl-F there opens search, or Ctrl-P reaches the browser print dialog.
  function bind(b:KeyBinding):KeyBinding {
    const extend=b.key==="Ctrl-v"?selectPageDown:b.shift
    const consume=(cmd:Command):Command=>view=>{cmd(view);return true}
    return {...b,run:consume(view=>extend && view.state.field(editing).marked?extend(view):b.run!(view)),
      shift:extend && consume(extend)}
  }
  return [editing,Prec.highest(keymap.of(bindings.map(bind)))]
}
