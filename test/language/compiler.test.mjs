import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { compileReorg, projectReorg, LanguageError } from '../../dist/language/index.js'
import { snapshot, record, lines, leaves, freeze } from '../helpers.mjs'

const doc = body => '(view q (from ["main"]) '+body+')'
function error(run,code,text,token) {
  assert.throws(run,e=>{
    assert.ok(e instanceof LanguageError,String(e))
    const d=e.diagnostic
    assert.equal(d.code,code)
    assert.ok(d.suggestion)
    if (token) assert.equal(text.slice(d.from,d.to),token)
    return true
  })
}

for(const [body,code,token] of [
  ['(expand t .tags .people)','AXES','.people'],
  ['(expand t "scalar")','TYPE','"scalar"'],
  ['(expand t meta.id)','TYPE','meta.id'],
  ['(compute [pos history.0.index]) (expand t pos)','TYPE','pos'],
  ['(drill d t (if true .path history.0.alias))','TYPE','history.0.alias'],
  ['(drill d t 12)','TYPE','12'],
  ['(where "yes")','TYPE','"yes"'],
  ['(sort t) (branch (expand t .tags))','SCOPE','t'],
  ['(where (= t "x")) (expand t .tags)','SCOPE','t'],
  ['(expand a a)','SCOPE','a'],
  ['(compute [a b]) (compute [b "ok"])','SCOPE','b'],
  ['(compute [a (if true b 1) b a])','CYCLE','[a (if true b 1) b a]'],
  ['(compute [x 0 x 1])','DUPLICATE','x'],
  ['(compute [x])','COMPUTE','[x]'],
  ['(compute [x 1]) (branch (expand x .tags))','DUPLICATE','x'],
  ['(group g .title) (heading (upper .title))','SCOPE','.title'],
  ['(group g .title) (order meta.source)','SCOPE','meta.source'],
  ['(group g .title) (heading (text total.unknown))','SCOPE','total.unknown'],
  ['(group g g.key)','SCOPE','g.key'],
  ['(group g .key) (branch (scope g))','DUPLICATE','g'],
  ['(measure n (sum rows total.n))','SCOPE','total.n'],
  ['(measure n (count rows)) (measure n (count rows))','DUPLICATE','n'],
  ['(measure n (count (objects t)))','BASIS'],
  ['(expand t .tags) (compute [n t.value]) (measure a (sum records n))','BASIS'],
  ['(measure n (count all))','BASIS','all'],
  ['(drill g p segment)','SCOPE','segment'],
  ['(drill g p .path) (format segment)','SCOPE','segment'],
  ['(branch (expand t .tags)) (branch (format t))','SCOPE','t'],
  ['(branch) (sort .title)','ORDER','(sort .title)'],
  ['(hide)','PARTITION','(hide)'],
  ['(format .title) (format .title)','DUPLICATE'],
  ['(scope a) (group g .x)','DUPLICATE'],
  ['(drill d x .p) (group g .x)','DUPLICATE'],
  ['(append ["main"])','SOURCE'],
  ['(from [])','SOURCE'],
  ['(format (if true "ok" bad))','SCOPE','bad'],
  ['(format (eval "1"))','UNKNOWN','eval'],
  ['(format (constructor "1"))','UNKNOWN','constructor'],
  ['(format (upper))','ARITY','(upper)'],
  ['(compute [a {"x" 1 "x" 2}])','DUPLICATE','"x"'],
  ['(expand key .x)','NAME','key'],
  ['(format meta.foo)','SCOPE','meta.foo'],
  ['(sort ((fn [x] x) .title))','UNSUPPORTED','((fn [x] x) .title)'],
  ['(group g .x) (order ((fn [x] x) key))','UNSUPPORTED','((fn [x] x) key)'],
  ['(sort (using cmp .val))','UNSUPPORTED','using'],
  ['(format (line "hi"))','UNSUPPORTED','line'],
  ['(branch (keep-empty))','UNSUPPORTED','keep-empty'],
  ['(each-branch [x []] x (branch))','UNSUPPORTED','each-branch'],
  ['(where (and true false))','UNSUPPORTED','and'],
  ['(where ((fn [x] x) true))','UNSUPPORTED'],
  ['(bind "x" run)','UNSUPPORTED','bind']
]) test('compile '+code+' '+body,()=>{
  const text=doc(body)
  error(()=>compileReorg(text),code,text,token)
})

test('later-stage examples are diagnosed at their first unsupported form',()=>{
  for (const [file,token] of Object.entries({'agenda-cases':'prefer','calendar-summary':'date',
    'date-navigation':'use',generated:'use','multiple-views':'section','path-filter':'defn',
    'selected-dates':'use',siblings:'section','studio-tools':'library','tag-index':'param','work-list':'use'})){
    const text=readFileSync('examples/proposed/'+file+'.reorg','utf8')
    error(()=>compileReorg(text),'UNSUPPORTED',text,token)
  }
})

test('alias checks run without rows, including against physical identities',()=>{
  const src={a:snapshot([]),b:snapshot([])}
  const text='(view q (from ["a" "b"]))'
  error(()=>projectReorg(src,text),'SOURCE',text,'"b"')
  error(()=>projectReorg({a:src.a},text),'SOURCE',text,'"b"')
  error(()=>compileReorg(text.replace('"b"','"a"')),'SOURCE',text.replace('"b"','"a"'),'"a"')
  const appended='(view q (from ["a"]) (branch (append ["b"])))'
  assert.deepEqual(lines(projectReorg(src,appended).tree),[])
  error(()=>projectReorg({...src,b:{...src.b,revision:'other'}},appended),'SNAPSHOT_CONFLICT',appended,'"b"')
})

test('source sites distinguish declarations, controls and the first use of a repeated alias',()=>{
  const text = doc('(expand tag .tags) (group tags tag) (hide) (reset-sort) '+
    '(branch (append ["main"]) (drill trail prefix .path))')
  const program = compileReorg(text)
  function at(...path) {
    const {from,to} = program.locate(path)
    return text.slice(from,to)
  }
  assert.equal(at('id'),'q')
  assert.equal(at('root','id'),'tags')
  assert.equal(at('root','steps',0,'as'),'tag')
  assert.equal(at('root','group','show'),'(hide)')
  assert.equal(at('root','resetSort'),'(reset-sort)')
  assert.equal(at('root','children',0,'drill','as'),'prefix')
  assert.throws(()=>projectReorg({main:{...snapshot([]),revision:''}},program),e=>
    e.diagnostic.code==='NAME' && e.diagnostic.from===text.indexOf('"main"'))
})

test('runtime diagnostics include record, selected index and inherited expression location',()=>{
  const text='\ufeff(view v (from ["main"])\r\n (expand x .a)\r\n (format (concat "🦊" (text (/ 1 x))))\n (branch))'
  const src={main:snapshot([record('fail',{a:[1,0]})])}
  assert.throws(()=>projectReorg(src,text),e=>{
    const d=e.diagnostic
    assert.equal(d.line,3)
    assert.equal(d.column,text.split('\r\n')[2].indexOf('(/')+1)
    assert.equal(text.slice(d.from,d.to),'(/ 1 x)')
    assert.deepEqual(d.engine.positions,[1])
    assert.deepEqual(d.engine.record,['test','main','fail'])
    return true
  })
  const expand=doc('(expand x .a)')
  error(()=>projectReorg({main:snapshot([record('x',{a:'oops'})])},expand),'COLLECTION',expand,'.a')
})

test('independent siblings, route history, drill prefix, summaries and lexical inheritance',()=>{
  const src=freeze({main:snapshot([record(1,{a:['a','a'],p:['x','y']})])})
  const t=doc('(expand choice .a) (group g choice) (measure n (count rows)) '+
    '(format (concat key (text total.n) (text history.0.index))) '+
    '(branch (drill trail prefix .p (upper segment)) (heading (concat g.key key))) '+
    '(branch (drill trail prefix .p (upper segment)) (hide) (format (concat prefix.1 trail.path.0)))')
  const p=compileReorg(t)
  const view=projectReorg(src,p)
  assert.deepEqual(lines(view.tree),[['a',['aX',['aY','a20','a21']],'yX','yX']])
  assert.equal(new Set(leaves(view.tree).map(r=>r.id)).size,4)
  assert.equal(p.sites.size,4)
  assert.deepEqual(view,projectReorg(src,t))
})

test('ordered computations, constant collections, null groups, own data, lazy if and text',()=>{
  const src={main:snapshot([record('r',{foo:null})])}
  const t=doc('(compute [result (* rate 2) rate 5]) (expand x [{"n" "a"} {"n" "b"}]) '+
    '(where (!= x.n "b")) (group g .foo) (heading (if (null? key) "none" (text (/ 1 0)))) '+
    '(format (concat (upper x.n) (text result) (if (missing? record.constructor) "!" "")))')
  assert.deepEqual(lines(projectReorg(src,t).tree),[['none','A10!']])
})

test('depth, row limits, cancellation and unreachable segments',()=>{
  const src={main:snapshot([record('r',{path:['a',null,'b']})])}
  const text=doc('(drill g path .path)')
  const [w]=projectReorg(src,text).warnings
  assert.equal(w.code,'UNREACHABLE')
  assert.equal(text.slice(w.from,w.to),'(drill g path .path)')
  error(()=>projectReorg(src,text,{maxDepth:1}),'DEPTH_LIMIT')
  error(()=>projectReorg(src,text,{cancelled:()=>true}),'CANCELLED')
  error(()=>projectReorg(src,doc('(expand v .path)'),{maxRows:3}),'ROW_LIMIT')
  error(()=>compileReorg(doc('(branch '.repeat(64)+')'.repeat(64))),'LIMIT')
  error(()=>compileReorg(doc('(branch)'.repeat(4096))),'LIMIT')
})

test('JSON source path remains unchanged while the second alias is underlined in a branch',()=>{
  const body = '(branch (append ["a" "b"]))'
  const text = doc(body)
  const both = snapshot([],'other')
  const src = {main:snapshot([]),a:both,b:both}
  assert.throws(()=>projectReorg(src,text),e=>{
    const d=e.diagnostic
    assert.deepEqual(d.engine.path,['root','children',0,'append'])
    assert.equal(d.from,text.indexOf('"b"'))
    assert.equal(d.to,d.from+3)
    return true
  })
})

test('a named site survives trivia, independent sibling insertion, sort and label changes',()=>{
  const input=freeze({main:snapshot([record('r',{values:['z','x','z']})])})
  const row='(branch (expand value .values) (group values value) (format value))'
  const before=projectReorg(input,doc(row))
  const after=projectReorg(input,doc('(branch (group other "Other")) '+
    row.replace('(format value)','(order key) (format (upper value))')))
  const original=leaves(before.tree)
  const changed=leaves(after.tree).filter(l=>l.bindings.value)
  assert.deepEqual(original.map(l=>l.text),['z','z','x'])
  assert.deepEqual(changed.map(l=>l.text),['X','Z','Z'])
  assert.deepEqual(changed.map(l=>l.id),[original[2].id,original[0].id,original[1].id])
  assert.equal(new Set(changed.map(l=>l.id)).size,3)
})

test('same names on independent branches retain distinct source sites and histories',()=>{
  const src={main:snapshot([record('r',{tags:['x','x']})])}
  const first='(branch (expand t .tags) (group g t) (format g.key))'
  const second=first.replace('g.key','(upper g.key)')
  const text=doc(first+' '+second)
  const c=compileReorg(text)
  const rows=leaves(projectReorg(src,c).tree)
  assert.deepEqual(rows.map(l=>l.text),['x','x','X','X'])
  assert.equal(new Set(rows.map(l=>l.id)).size,4)
  assert.equal(new Set(rows.map(l=>l.history[0].objectKey)).size,2)
  for(const [i,l] of rows.entries()){
    const span=c.sites.get(l.route[1])
    assert.equal(text.slice(span.from,span.to),i<2?first:second)
  }
})
