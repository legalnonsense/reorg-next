import test from 'node:test'
import assert from 'node:assert/strict'
import {projectReorg,compileReorg} from '../../dist/language/index.js'
import {snapshot,record,freeze,leaves} from '../helpers.mjs'

const source=freeze({s:snapshot([record('R',{clocks:[{minutes:45}],tags:['a','a']},
  [{path:['clocks',0],spans:[[5,8],[19,22]]}])])})
function totals(expr,before='',data=source) {
  const t='(view v (defn identity [x] x) (from ["s"]) '+before+' (expand t .tags) (expand c '+expr+') '+
    '(measure displayed (sum rows c.minutes)) (measure distinct (sum (objects c) c.minutes)))'
  const result=projectReorg(data,t)
  assert.deepEqual(projectReorg(data,t),result)
  const rows=leaves(result.tree)
  assert.equal(new Set(rows.map(r=>r.id)).size,rows.length)
  return {rows,...result.tree[0].summary}
}
for (const e of ['(identity .clocks)','(reverse .clocks)','(filter (fn [x] true) .clocks)',
  '(take 1 .clocks)','(sort-by (fn [x] x.minutes) .clocks)','(flat-map identity [.clocks])',
  '(first [.clocks])','(at [.clocks] 0)','(find (fn [x] true) [.clocks])','saved']) {
  test('source identity survives '+e,()=>{
    const {rows,displayed,distinct}=totals(e,'(compute [saved .clocks])')
    assert.equal(displayed,90)
    assert.equal(distinct,45)
    for (const r of rows) assert.deepEqual(r.history[1].origin,{path:['clocks',0],spans:[[5,8],[19,22]]})
  })
}
test('joined positions retain scalar and derived origins and use per-input ordinals',()=>{
  const {rows,displayed,distinct}=totals('(join-lists .clocks .clocks)')
  assert.equal(displayed,180)
  assert.equal(distinct,45)
  assert.deepEqual(rows.map(r=>r.history[1].ordinal),[0,1,0,1])
  const generated=totals('(join-lists saved saved)','(compute [saved (map identity .clocks)])')
  assert.equal(generated.distinct,45)
  assert.deepEqual(generated.rows.map(r=>r.history[1].ordinal),[0,1,0,1])
  const t='(view v (from ["s"]) (expand t (join-lists (reverse .tags) .tags)))'
  const tags=leaves(projectReorg(source,t).tree)
  assert.deepEqual(tags.map(r=>[r.history[0].origin.path[1],r.history[0].ordinal]),[[1,0],[0,0],[0,1],[1,1]])
})
test('new positions are allocated at construction, equal values do not merge',()=>{
  for(const e of ['(map identity .clocks)','(map (fn [x] {"minutes" x.minutes}) .clocks)','[.clocks.0]']) {
    assert.equal(totals(e).distinct,90)
    assert.equal(totals('saved','(compute [saved '+e+'])').distinct,45)
  }
  const twice={s:snapshot([record('R',{tags:[1,2],clocks:[{minutes:45},{minutes:45}]})])}
  assert.equal(totals('(reverse .clocks)','',twice).distinct,90)
  assert.equal(totals('(map identity .clocks)','',twice).distinct,180)
})
test('saved history and route retain their positions across downstream fan-out',()=>{
  const t='(view v (from ["s"]) (expand c .clocks) (compute [past history path route]) (expand t .tags) '+
    '(expand p (reverse past)) (expand r (filter (fn [x] true) path)) '+
    '(measure via-history (sum (objects p) p.value.minutes)) (measure routes (count (objects r))))'
  assert.deepEqual(projectReorg(source,t).tree[0].summary,{'via-history':45,routes:1})
})
test('record sums reject selection through nested closure capture and control dependencies without rows',()=>{
  for(const amount of ['(apply (fn [] c.minutes))','(let [f (fn [] n)] (apply f))','(if (= c.minutes 0) 1 2)'])
    assert.throws(()=>compileReorg('(view v (defn apply [f] (f)) (from []) (expand c .clocks) '+
      '(compute [n c.minutes]) (measure total-time (sum records '+amount+')))'),e=>e.diagnostic.code==='BASIS')
})
test('drill over reversed input binds source positions on descent and prefix replay',()=>{
  const data={s:snapshot([record(1,{path:['B','A']})])}
  const t='(view v (from ["s"]) (drill d p (reverse .path)) (branch (expand part (reverse p))))'
  const rows=leaves(projectReorg(data,t).tree)
  assert.deepEqual(rows.map(r=>r.history.map(h=>h.origin.path[1])),[[1,0,0],[1,0,1]])
})

test('mapped slots keep contributor spans separate, across selectors and unrelated branches',()=>{
  const branch='(branch (expand c (reverse (map (fn [x] {"n" x.minutes}) .clocks))) (group g c.n))'
  const run=extra=>leaves(projectReorg(source,'(view v (from ["s"]) '+extra+branch+')').tree).at(-1)
  const row=run('')
  assert.equal(row.history[0].origin,undefined)
  assert.deepEqual(row.history[0].contributor,{path:['clocks',0],spans:[[5,8],[19,22]]})
  assert.equal(row.id,run('(branch (expand other (map upper .tags)))').id)
})
