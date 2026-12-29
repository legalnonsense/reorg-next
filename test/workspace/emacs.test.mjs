import test from 'node:test'
import assert from 'node:assert/strict'
import {EditorState,EditorSelection,Transaction} from '@codemirror/state'
import {Direction,keymap,runScopeHandlers} from '@codemirror/view'
import {autocompletion,completionStatus} from '@codemirror/autocomplete'
import {searchKeymap} from '@codemirror/search'
import {defaultKeymap,history,historyKeymap} from '@codemirror/commands'
import {templateKeys,emacsBindings} from '../../web/emacs.ts'

// Use CodeMirror's actual key dispatcher, transactions and history. Stand in
// for the DOM layout of simple, unwrapped left-to-right ASCII lines.
function setup(doc='one\ntwo'){
  let saves=0
  const keys=emacsBindings(()=>saves++)
  const view={
    state:EditorState.create({doc,extensions:[history(),templateKeys.of(keys),autocompletion({override:[()=>null]}),
      keymap.of([...searchKeymap,...historyKeymap,...defaultKeymap])]}),
    dispatch:spec=>view.state=(spec instanceof Transaction?spec:view.state.update(spec)).state,
    textDirectionAt:()=>Direction.LTR,
    lineBlockAt:pos=>view.state.doc.lineAt(pos),
    moveToLineBoundary:({head},forward)=>EditorSelection.cursor(view.lineBlockAt(head)[forward?'to':'from']),
    moveByChar:({head},forward)=>EditorSelection.cursor(Math.max(0,Math.min(doc.length,head+(forward?1:-1))))
  }
  function press(key,mod='ctrl'){
    const event={key,keyCode:key.toUpperCase().charCodeAt(0),ctrlKey:mod==='ctrl',altKey:mod==='alt'}
    assert.ok(runScopeHandlers(view,event,'editor'),mod+' '+key)
  }
  return {view,press,text:()=>view.state.doc.toString(),range:()=>view.state.selection.main,saves:()=>saves,
    toggle:on=>view.dispatch({effects:templateKeys.reconfigure(on?keys:[])})}
}

test('Emacs movement takes precedence over find, select all and completion only while enabled',()=>{
  const {view,press,range,toggle}=setup()
  press('a')
  assert.equal(range().to,0)
  press('e')
  assert.equal(range().head,3)
  press('b')
  press(' ')
  assert.equal(completionStatus(view.state),null)
  press('a')
  assert.deepEqual([range().anchor,range().head],[2,0])
  press('f')
  assert.deepEqual([range().anchor,range().head],[2,1])
  press('g')
  assert.ok(range().empty)
  press('>','alt')
  press('f')
  assert.equal(range().head,7)
  press('<','alt')
  assert.equal(range().head,0)
  press('/','alt')
  assert.equal(completionStatus(view.state),'pending')
  press('g')
  toggle(false)
  press('a')
  assert.deepEqual([range().from,range().to],[0,7])
})

test('Emacs consecutive kills include line breaks and yank uses only the current template',()=>{
  const {press,text,toggle}=setup()
  press('f')
  press('k')
  press('k')
  assert.equal(text(),'otwo')
  const other=setup('another')
  other.press('y')
  assert.equal(other.text(),'another')
  press('y')
  assert.equal(text(),'one\ntwo')
  toggle(false)
  press('z')
  assert.equal(text(),'otwo')
  toggle(true)
  press('y')
  assert.equal(text(),'otwo')
})

test('Emacs mark, copy, kill, yank and save chords operate on the template draft',()=>{
  const {press,range,text,saves}=setup()
  press(' ')
  press('e')
  press('w','alt')
  assert.ok(range().empty)
  press('y')
  assert.equal(text(),'oneone\ntwo')
  press('x')
  press('h','')
  press('k')
  assert.equal(text(),'')
  press('y')
  assert.equal(text(),'oneone\ntwo')
  press('x')
  assert.equal(saves(),0)
  press('s')
  assert.equal(saves(),1)
})
