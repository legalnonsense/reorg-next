import {compilePlan,projectPlan} from './plan.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {LanguageError,ceilings} from '../../dist/language/index.js'
import {snapshot,record,leaves,lines,freeze} from '../helpers.mjs'

const input=freeze({s:snapshot([record(1,{n:42,items:[2,1,3],word:'world'})])})
const view=(body,defs='')=>'(view v '+defs+' (from ["s"]) '+body+')'
const run=(source,options={},data=input)=>leaves(projectPlan(data,source,options).tree)
const expression=(e,defs='')=>view('(compute [answer '+e+'])',defs)
const value=(e,defs='',opts)=>run(expression(e,defs),opts)[0].computed.answer
function fails(f,code) {
  assert.throws(f,e=>e instanceof LanguageError && e.diagnostic.code===code &&
    !!e.diagnostic.suggestion && e.diagnostic.to>=e.diagnostic.from)
}

test('lexical closures survive returned functions, intervening scopes and caller shadowing',()=>{
  const defs='(def scale 3) (defn make [x] (fn [y] (* scale (+ x y)))) (defn apply [f x] (f x))'
  assert.equal(value('(let [x 4 add (make x)] (let [x 100 scale 1] (apply add 2)))',defs),18)
  assert.deepEqual(value('(let [v .n] (map (fn [x] (let [n (+ v x)] ((fn [v] (+ n v)) 1))) .items))'),[45,44,46])
  assert.deepEqual(value('(let [f (fn [x] (fn [y] (+ x y)))] (map (f 3) .items))'),[5,4,6])
  assert.equal(value('(let [word "outside"] (let [word (upper word)] word))'),'OUTSIDE')
  fails(()=>value('0','(defn bad [] .n)'),'SCOPE')
  fails(()=>value('0','(def x (call)) (defn call [] x)'),'CYCLE')
  fails(()=>value('(let [x 1 x 2] x)'),'DUPLICATE')
  fails(()=>value('(fn [x] x)'),'TYPE')
  fails(()=>value('(map (fn [x y] x) [])'),'ARITY')
  fails(()=>value('(map (fn [x] missing) [1])'),'MISSING')
})

test('explicit frames allow 128 active functions and reject the next',()=>{
  const fact='(defn factorial [n] (if (= n 0) 1 (* n (factorial (- n 1)))))'
  assert.equal(value('(factorial 5)',fact),120)
  const defs='(defn left [n] (if (= n 0) 0 (right (- n 1)))) (defn right [n] (left (- n 1)))'
  assert.equal(value('(right 127)',defs),0)
  assert.throws(()=>value('(left 127)',defs),e=>e.diagnostic.limit.used===129 && e.diagnostic.calls.length===129)
  fails(()=>value('(loop)','(defn loop [] (loop))'),'LIMIT')
})

for(const [e,want] of [
  ['(if false (/ 1 0) 7)',7],['(and false (= (/ 1 0) 0))',false],['(or true (= (/ 1 0) 0))',true],
  ['(coalesce missing null 0 (/ 1 0))',0],['(coalesce missing null)',undefined],
  ['(not missing)',true],['(null? missing)',false],['(= missing null)',false],['(= missing .absent)',true],
  ['(+ null missing)',undefined],['(upper null)',null],['(in? null [1 null])',true],
  ['(let [a {"__proto__" ["x" "y"]}] (at (at a "__proto__") 1))','y'],
  ['(let [a {"x" null}] a.x.y)',undefined],['(at [] 0)',undefined],
  ['(abs (- (mod -8 3)))',1],['(- 5 3)',2],['(<= "a" "b")',true],['(> "😀" "￿")',true],
  ['(text -0)','0'],['(length "😀a")',2],['(slice "A🦊B" 1 2)','🦊'],['(slice "abc" -4 10)','abc'],
  ['(join "-" (split "a,,b," ","))','a--b-'],['(replace "xXx" "x" "$&")','$&X$&'],
  ['(sans-extension ".draft")','.draft'],['(sans-extension "a.b.org")','a.b'],
  ['(and (starts? (trim " a ") "a") (contains? "abc" "b"))',true],
  ['(map upper ["a" "b"])',['A','B']],['(fold + 0 .items)',6],
  ['(flat-map (fn [x] [x x]) .items)',[2,2,1,1,3,3]],
  ['(any? (fn [x] (> (/ 2 x) 0)) [1 0])',true],
  ['(all? (fn [x] (< (/ 2 x) 0)) [1 0])',false],
  ['(find (fn [x] (> (/ 2 x) 0)) [1 0])',1],['(first [null 1])',null],
  ['(rank ["red" "blue"] "green")',2],['(take 2 (sort-by abs [-2 1 2]))',[1,-2]],
  ['(add-months "2024-01-31" 1)','2024-02-29'],['(add-months "2025-01-31" 1)','2025-02-28'],
  ['(add-months "2024-03-31" -1)','2024-02-29'],['(add-days "0099-12-31" 1)','0100-01-01'],
  ['(days-between "2024-03-01" "2024-02-28")',2],['(weekday "2025-01-05")',7],
  ['(time-plus "00:10" -20)',{time:'23:50',offset:-1}],['(time-plus "23:59" 1441)',{time:'00:00',offset:2}],
  ['(minutes-of-day "18:05")',1085],['(format-time "00:01" "%H:%M %-l%p %%")','00:01 12AM %'],
  ['(format-time "12:00" "%-l%p")','12PM'],
  ['(format-date "2025-01-06" "%Y %m %d %e %A %B %a %b %%")','2025 01 06  6 Monday January Mon Jan %'],
  ['(date-label "0001-01-01")','Monday, 1 January 0001']
]) test(e,()=>assert.deepEqual(value(e),want))

for(const [e,code] of [
  ['(/ 1 0)','CALL'],['(+ 9007199254740991 1)','CALL'],['(mod 3 0)','TYPE'],['(split "x" "")','TYPE'],
  ['(replace "x" "" "x")','TYPE'],['(= [] [])','TYPE'],['(if 0 1 2)','TYPE'],['(at "x" 0)','ACCESS'],
  ['(compare 1 "a")','SORT_TYPE'],['(date "1900-02-29")','DATE'],['(time "24:00")','DATE'],
  ['(format-date "2025-01-01" "%H")','DATE'],['(format-time "00:00" "%Y")','DATE'],
  ['(today)','DATE'],['(month-name 13)','DATE'],['(add-days "9999-12-31" 1)','DATE'],
  ['(add-months "0001-01-01" -1)','DATE'],['(if true 1 (shell "x"))','UNKNOWN']
]) test('reject '+e,()=>fails(()=>value(e),code))

test('stable custom comparator for groups and leaves, ties, contradictory signs',()=>{
  const data={s:snapshot(['C','A','B','A',null].map((key,i)=>record(i,{key})))}
  const defs='(defn cmp [a b] (compare (rank ["A"] a) (rank ["A"] b)))'
  const sorted=run(view('(sort (using cmp .key))',defs),{},data)
  assert.deepEqual(sorted.map(x=>x.text),['1','3','0','2','4'])
  const groups=projectPlan(data,view('(group g .key) (order (using cmp key))',defs))
  assert.deepEqual(lines(groups.tree),[['A','1','3'],['C','0'],['B','2'],['(null)','4']])
  for(const body of ['1','(if (= a b) 0 -1)','"x"'])
    fails(()=>run(view('(sort (using cmp .key))','(defn cmp [a b] '+body+')'),{},data),'COMPARATOR')
  fails(()=>run(view('(sort (using cmp .key))',defs),{limits:{work:60}},data),'LIMIT')
})

test('explicit imports, private helpers, pins, nested source diagnostics and documentation',()=>{
  const lib=text=>({text,revision:'r1'})
  const libraries={
    a:lib('library a { use b as tools export function call(x) { return tools.div(x) } description "Divide ten." }'),
    b:lib('library b { const base = 10\n  export function div(x) { return base / x } }')
  }
  const pins={a:'r1',b:'r1'}
  const text=expression('(a/call .n)','(use a as a) (def base 12)')
  const c=compilePlan(text,{libraries,pins})
  assert.equal(run(c)[0].computed.answer,10/42)
  const info=c.resolver.descriptions.find(f=>f.module==='a')
  assert.deepEqual(info.parameters,['x'])
  assert.equal(info.documentation,'Divide ten.')
  assert.throws(()=>run(c,{}, {s:snapshot([record('bad',{n:0})])}),e=>{
    const d=e.diagnostic
    assert.equal(d.module,'b')
    assert.equal(d.line,2)
    assert.equal(d.calls.length,2)
    assert.deepEqual(d.engine.record,['test','main','bad'])
    return true
  })
  fails(()=>compilePlan(text),'IMPORT')
  fails(()=>compilePlan(text,{libraries,pins:{...pins,b:'stale'}}),'REVISION')
  fails(()=>run(c,{pins:{...pins,a:'other'}}),'REVISION')
  fails(()=>compilePlan(text.replace('a/call','a/div'),{libraries}),'UNKNOWN')
  fails(()=>compilePlan(text.replace('a/call','a/tools'),{libraries}),'UNKNOWN')
  fails(()=>compilePlan(text.replace('use a','use "a.reorg"'),{libraries}),'NAME')
  fails(()=>compilePlan(text.replace('use a','use ../a'),{libraries}),'TOKEN')
  fails(()=>compilePlan(text,{libraries:{...libraries,b:lib('library b { use a as t export const x = 0 }')}}),'CYCLE')
  fails(()=>compilePlan(text,{libraries:{a:lib('library a { export { nope } const x = 1 }')}}),'EXPORT')
  fails(()=>compilePlan(text,{libraries:{a:lib('library a { export function call(x) { return .n } }')}}),'SCOPE')
  for(const name of ['eval','fetch','require','process','command','set','exec','read-file','globalThis'])
    assert.throws(()=>compilePlan(view('(where (if false ('+name+' "x") true))')),LanguageError)
})

test('parameters are typed, ordered and dynamically select only authorized retained inputs',()=>{
  const data=freeze({s:input.s,t:snapshot([],'empty','org')})
  const descriptors={t:{name:'Empty.org',properties:{STATUS:'active'}}}
  const c=compilePlan('(view v (param files Sources (sources "org")) (param a Int 3) (param b Number (+ a 2)) '+
    '(param opt (Nullable String)) (param d Date (today)) (param t Time "00:00") (param tags Strings ["X"]) '+
    '(defn ok [alias] (let [s (source-info alias)] (= s.properties.STATUS "active"))) '+
    '(from (filter ok files)) (branch (append ["s"]) (format (concat (text b) (if (null? opt) "null" (coalesce opt "!")) d))))')
  const opts={today:'2024-02-29',descriptors}
  assert.equal(run(c,opts,data)[0].text,'5!2024-02-29')
  assert.equal(run(c,{...opts,params:{a:7,opt:null}},data)[0].text,'9null2024-02-29')
  for(const params of [{a:2.5},{opt:false},{unknown:1},{t:'00:60'},{d:'2025-02-29'},{tags:[1]},{files:['x']}])
    assert.throws(()=>run(c,{...opts,params},data),LanguageError)
  fails(()=>value('(source-info "other")'),'SOURCE')
  fails(()=>run('(view q (from (join-lists (sources) (sources))))'),'SOURCE')
  fails(()=>run('(view q (from (sources)))',{}, {s:input.s,copy:input.s}),'SOURCE')
})

test('every configurable budget fails atomically and leaves the next run intact',()=>{
  const c=compilePlan(view('(group g "key") (format (twice .word))','(defn twice [x] (concat x x))'))
  const expected=run(c)
  for(const counter of Object.keys(ceilings)) {
    assert.throws(()=>run(c,{limits:{[counter]:0}}),e=>e.diagnostic.limit?.counter===counter,counter)
    assert.deepEqual(run(c),expected)
  }
  fails(()=>value('(grow "x")','(defn grow [s] (grow (concat s s)))',{limits:{strings:500}}),'LIMIT')
  fails(()=>value('(grow [1])','(defn grow [xs] (grow (join-lists xs xs)))',{limits:{entries:500}}),'LIMIT')
  fails(()=>run(view('(group g meta.id) (hide) (branch (where false))'),{limits:{logical:2}},
    {s:snapshot(Array.from({length:100},(_,i)=>record(i,{})))}),'LIMIT')
  const many=freeze({s:snapshot([record(1,{xs:Array(5000).fill(1)})])})
  let polls=0
  const scan=view('(where (any? (fn [x] (= x 2)) .xs))')
  fails(()=>run(scan,{cancelled:()=>++polls===8},many),'CANCELLED')
  assert.deepEqual(run(scan,{},many),[])
})

test('static constraints reach function calls and callbacks even with zero input',()=>{
  const decl='(defn inc [x] (+ x 1))'
  for(const e of ['(inc "oops")','(map inc ["oops"])','(filter inc [])','(any? (fn [x] 1) [])',
    '(flat-map (fn [x] "x") [])','(if true 1 ((fn [x] (+ x 2)) false))'])
    fails(()=>compilePlan(expression(e,decl)),'TYPE')
  assert.deepEqual(compilePlan(expression('(inc 3)',decl)).resolver.descriptions[0].signature.inputs,['number'])
})

test('logical size limits catch shared exponential constructions before rendering',()=>{
  fails(()=>value('(grow 20 [0])','(defn grow [n v] (if (= n 0) v (grow (- n 1) [v v])))',
    {limits:{entries:1000}}),'LIMIT')
})

test('a lambda-valued def still initializes in order, unlike a declared function',()=>{
  fails(()=>value('x','(def x (f)) (def g (fn [] 7)) (defn f [] (g))'),'CYCLE')
  assert.equal(value('x','(def g (fn [] 7)) (def x (f)) (defn f [] (g))'),7)
})
