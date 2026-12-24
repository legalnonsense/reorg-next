import test from 'node:test'
import assert from 'node:assert/strict'
import {compileReorg,projectReorg,LanguageError,ReorgSession} from '../../dist/language/index.js'
import {leaves,record,snapshot,lines} from '../helpers.mjs'

const data={s:snapshot([record(1,{title:'One',tags:['A','A']}),record(2,{title:'Two',tags:['B']})])}
const view=(declarations,body='')=>'(view test '+declarations+' (from ["s"]) '+body+')'
const swap=view(`
  (state a Int 1) (state b Int 2)
  (command swap "Swap" (set a b) (set b a))
  (command fail "Fail" (set a b) (set b (/ 1 0)))
  (command invalid "Invalid" (set a b) (set b (/ 1 2)))
  (command absent "Absent" (set a missing))
  (command same "Same" (set a a))`,
  '(bind "s" swap) (bind "f" fail) (bind "z" invalid) (bind "m" absent) (bind "x" same) (format (line (text a) "/" (text b)))')
const fails=(code,fn)=>assert.throws(fn,e=>e instanceof LanguageError && e.diagnostic.code===code)
const action=(s,key)=>s.actions().find(a=>a.key===key)
const state='(state a Int 0) (command inc "Increment" (set a (+ a 1)))'

for (const [declarations,body,code] of [
  ['(state a Int)','','ARITY'],['(state a Int "oops")','','TYPE'],
  [state+'(command c "Duplicate" (set a 1) (set a 2))','','DUPLICATE'],
  [state+'(command c "Unbound" (set x 1))','','COMMAND'],
  [state+'(command c "Guard" (when 3) (set a 1))','','TYPE'],
  [state+'(command c "Bad" (set a .x))','','SCOPE'],
  [state+'(command c "Bad" (set a (inc)))','','UNKNOWN'],
  [state,'(format target.kind)','SCOPE'],
  [state,'(format (action unknown "x"))','COMMAND'],
  [state,'(format (action inc ""))','LABEL'],
  [state,'(bind "ab" inc)','BINDING'],
  [state,'(bind-heading "F" inc)','BINDING'],
  [state,'(group g 1) (hide) (bind-heading "h" inc)','BINDING'],
  [state,'(section s "x" (bind "F" inc) (bind-heading "F" inc))','DUPLICATE']
]) test('reject '+code+' '+declarations+body,()=>fails(code,()=>compileReorg(view(declarations,body))))

test('simultaneous writes and transaction rollback on second, missing or invalid value',()=>{
  const s=new ReorgSession()
  const original=s.open('one',swap,data)
  assert.deepEqual(original.state,{a:1,b:2})
  for (const key of ['f','z','m']) {
    assert.throws(()=>s.press(key),e=>e instanceof LanguageError && !!e.diagnostic.related)
    assert.equal(s.current,original)
    assert.equal(s.current.text,swap)
    assert.deepEqual(lines(original.tree),['1/2','1/2'])
  }
  assert.equal(s.press('x'),original)
  const changed=s.press('s')
  assert.deepEqual(changed.state,{a:2,b:1})
  assert.deepEqual(lines(changed.tree),['2/1','2/1'])
  assert.deepEqual(projectReorg(data,swap,{state:changed.state}).tree,changed.tree)
  assert.deepEqual(s.reset().tree,original.tree)
})

test('state, saved text and old result survive failed projection, cancellation and late cancellation',()=>{
  let stop=false
  const s=new ReorgSession()
  const text=view(state,'(bind "n" inc) (expand item (if (= a 0) [] .tags)) (format item)')
  const original=s.open('one',text,data,{maxRows:3,cancelled:()=>stop})
  fails('ROW_LIMIT',()=>s.press('n'))
  assert.equal(s.current,original)
  const prev=s.open('two',swap,data,{cancelled:()=>stop})
  const request=action(s,'s')
  stop=true
  fails('CANCELLED',()=>s.prepare(request))
  stop=false
  const pending=s.prepare(action(s,'s'))
  stop=true
  fails('CANCELLED',()=>s.commit(pending))
  assert.equal(s.current,prev)
  stop=false
  fails('STALE',()=>s.commit(pending))
  assert.deepEqual(s.press('s').state,{a:2,b:1})
})

test('one winner per revision, stale results, entries, selections, failed edits and library reloads',()=>{
  const s=new ReorgSession()
  const original=s.open('one',swap,data)
  const a=action(s,'s'), b=action(s,'s'), c=action(s,'s')
  const slow=s.prepare(a),fast=s.prepare(b)
  fails('STALE',()=>s.prepare(a))
  assert.equal(s.current,original)
  assert.deepEqual(s.commit(fast).state,{a:2,b:1})
  fails('STALE',()=>s.commit(slow))
  fails('STALE',()=>s.commit(fast))
  fails('STALE',()=>s.dispatch(c))
  const old=s.prepare(action(s,'s'))
  assert.deepEqual(s.open('two',swap,data).state,{a:1,b:2})
  assert.deepEqual(s.switchTo('one').state,{a:2,b:1})
  fails('STALE',()=>s.commit(old))
  const row=leaves(s.current.tree)[0]
  s.focus(row)
  const stale=action(s,'s')
  s.focus(leaves(s.current.tree)[1])
  fails('STALE',()=>s.dispatch(stale))
  const cmd=action(s,'s'),awaiting=s.prepare(action(s,'s'))
  assert.deepEqual(s.reload(data).state,{a:2,b:1})
  fails('STALE',()=>s.focus(row))
  fails('STALE',()=>s.dispatch(cmd))
  fails('STALE',()=>s.commit(awaiting))
  const before=s.current
  assert.throws(()=>s.edit('(view'),LanguageError)
  assert.equal(s.current,before)
  fails('STALE',()=>s.actions())
  assert.deepEqual(s.edit(swap+' ; edit').state,before.state)
  assert.deepEqual(s.edit(swap.replace('a Int','a Number')).state,{a:1,b:2})
  const lib=n=>({libraries:{lib:{revision:String(n),text:'(library lib (export n) (def n '+n+'))'}}})
  s.open('lib',swap.replace('(view test','(view test (use lib as l)').replace('(set a b)','(set a l/n)'),data,lib(10))
  const previous=s.prepare(action(s,'s'))
  s.reload(data,lib(20))
  fails('STALE',()=>s.commit(previous))
  assert.equal(s.press('s').state.a,20)
})

test('guarded commands read exact heading, selected object and computation, never a supplied target',()=>{
  const s=new ReorgSession(['Enter'])
  const v=s.open('one',view(`
    (state choice String "")
    (command heading "Use group" (set choice (concat target.kind target.key target.path.0 (text target.total.n))))
    (command choose "Select" (when (= target.kind "leaf"))
      (set choice (concat target.record.title target.bindings.tag target.computed.suffix)))
    (command clear "Clear" (set choice ""))
    (command context "No selection" (when (missing? target)) (set choice "none"))`,`
    (bind "x" clear) (bind "Enter" context)
    (group g "All") (measure n (count records)) (bind-heading "X" heading)
    (branch (group hidden "H") (hide) (bind "x" choose)
      (branch (expand tag .tags) (compute [suffix (text history.0.index)])
              (format (line tag (action choose "Pick")))))`),data)
  assert.deepEqual(s.actions().map(a=>[a.command,a.conflict]),[['clear',undefined],['context','reserved']])
  fails('BINDING',()=>s.press('Enter'))
  s.focus(v.tree[0])
  fails('DISABLED',()=>s.dispatch(action(s,'Enter')))
  assert.equal(s.press('X').state.choice,'headingAllAll2')
  const [first,second]=leaves(s.current.tree)
  assert.notEqual(first.id,second.id)
  s.focus(first)
  const pending=s.prepare(action(s,'x'))
  s.focus(second)
  fails('STALE',()=>s.commit(pending))
  fails('BINDING',()=>s.press('X'))
  const menu=s.actions()
  assert.deepEqual(menu.map(a=>[a.label,a.scope,a.conflict]),[['Select','route',undefined],['Clear','route','shadowed'],
    ['No selection','route','reserved'],['Pick','inline',undefined]])
  fails('STALE',()=>s.dispatch({...menu[3]}))
  assert.equal(s.dispatch(menu[3]).state.choice,'OneA1')
  assert.equal(s.dispatch(action(s,'Enter')).state.choice,'none')
})

test('parameter updates validate authorization, reinitialize compatible state and reselect retained data',()=>{
  const s=new ReorgSession()
  const input={...data,other:snapshot([record(3,{title:'Three'})],'other')}
  const text=view(`(param files Sources ["s"]) (param start Int 2) (state i Int start)
    (command next "Next" (set i (+ i 1)))
    (command change "Change inputs" (set files ["other"]) (set start 7))
    (command forbidden "Unauthorized" (set files ["unknown"]))`,
    '(bind "n" next) (bind "c" change) (bind "f" forbidden) (format .title)').replace('(from ["s"])','(from files)')
  s.open('one',text,input)
  input.other.records[0].fields.title='Mutated'
  const old=s.press('n')
  assert.equal(old.state.i,3)
  fails('SOURCE',()=>s.press('f'))
  assert.equal(s.current,old)
  const next=s.press('c')
  assert.deepEqual(next.params,{files:['other'],start:7})
  assert.equal(next.state.i,7)
  assert.deepEqual(lines(next.tree),['Three'])
  assert.equal(s.edit(text,{params:{start:20}}).state.i,20)
  fails('STATE',()=>projectReorg(data,swap,{state:{typo:2}}))
})

test('workspace chord spelling, reserved keys and stale publication during final cancellation poll',()=>{
  const s=new ReorgSession()
  const text=view(state,'(bind "i" inc) (bind "Ctrl+Shift+Enter" inc)')
  s.open('two',text,data)
  let change=false
  s.open('one',text,data,{cancelled:()=>{if(change) s.switchTo('two');return false}})
  fails('BINDING',()=>s.press('i'))
  assert.equal(s.press('Ctrl+Shift+Enter').state.a,1)
  const candidate=s.prepare(action(s,'i'))
  change=true
  fails('STALE',()=>s.commit(candidate))
  assert.equal(s.current.entry,'two')
  assert.equal(s.current.state.a,0)
})
