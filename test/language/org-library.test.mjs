import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {orgLibraryInputs} from '../../dist/org/index.js'
import {read,samples} from '../org/support.mjs'
import {leaves,lines} from '../helpers.mjs'
import {projectReorg,compileReorg} from '../../dist/language/index.js'

const file=f=>readFileSync(f,'utf8')
const json=f=>JSON.parse(file(f))
const cases='examples/proposed/cases/'
const oracle=json(cases+'expected.json')
const libraries={org:{text:file('libraries/org.reorg'),revision:'1'}}
const program=text=>compileReorg(text,{libraries})
const example=name=>program(file('examples/language/'+name+'.reorg'))

test('all seven agenda branches and date selectors match the legacy oracle from one batch',async()=>{
  const settings=json(cases+oracle.settings)
  const batch=await read(Object.fromEntries(oracle.files.map(([k,f])=>[k,{file:cases+f,settings}])))
  const {snapshots,descriptors}=orgLibraryInputs(batch,Object.fromEntries(oracle.files))
  const c=example('agenda-membership')
  const run=params=>projectReorg(snapshots,c,{today:oracle.today,params:{...oracle.params,...params},descriptors}).tree
  const extract=tree=>tree[0].children.map(group=>group.children.filter(s=>s.children.length).map(s=>s.children.map(l=>l.text)))
  const expected=oracle.tree.map(([,sections])=>sections.map(([,ids])=>ids))
  const tree=run({})
  assert.deepEqual(extract(tree),expected)
  assert.deepEqual(tree[0].children.map(g=>g.key),['2025-01-06','Alpha','beta'])
  const rows=leaves(tree)
  assert.equal(rows.length,oracle.leaves)
  assert.equal(new Set(rows.map(r=>r.id)).size,oracle.leaves)
  assert.deepEqual([...new Set(rows.map(r=>r.source))],oracle.selectedSources)
  const branch=name=>rows.filter(r=>r.route.at(-1)===name)
  assert.deepEqual(branch('schedule').map(r=>r.computed.timed.time),['10:30','11:00','08:00','15:00','14:00'])
  assert.deepEqual(branch('archive').map(r=>r.computed.shown.day.slice(-2)),oracle.archiveDateDays)
  assert.deepEqual(branch('tasks-today').filter(r=>r.computed.done).map(r=>r.text),oracle.strikeInTasksToday)
  for(const change of oracle.variants) {
    const other=run(change.params??{date:change.key==='B'?'2025-01-05':'2025-01-07'})
    const want=structuredClone(expected)
    if(change.omit) {want[1].pop();want[2].pop()}
    if(change.due) {
      want[0][0]=change.due
      want[1][2]=change.alphaArchive
      assert.equal(leaves(other).find(r=>r.text==='A7' && r.route.at(-1)==='archive').computed.minutes,45)
    }
    if(change.replaceFirst) want[0]=change.replaceFirst[1].map(([,ids])=>ids)
    assert.deepEqual(extract(other),want)
    assert.equal(leaves(other).length,change.leaves)
  }
  assert.deepEqual(run({}),tree)
  const select=program('(view v (use org as o) (from ["a"]) (where (= .orgId "A4")) '+
    '(expand s (reverse (o/on-date (o/slots (o/ranges record true)) "2025-01-06"))))')
  const [slot]=leaves(projectReorg(snapshots,select,{descriptors}).tree)
  const origin=slot.history[0].origin
  assert.equal(origin.derived,true)
  assert.equal(origin.spans.length,2)
  assert.equal(batch.lookup(slot.record,slot.revision,origin.path).status,'ok')
})

test('selector-only examples execute on non-Org data, preserving nested slot paths and endpoints',()=>{
  const notes=json('examples/notes.json')
  const result=projectReorg(notes,example('selected'))
  const [first,...all]=leaves(result.tree)
  assert.equal(first.text,'2025-01-01')
  assert.equal(all.length,8)
  assert.deepEqual(all.slice(2,4).map(l=>l.text),['2025-01-04 09:00','2025-01-04 17:00'])
  const select=program('(view v (use org as o) (from ["notes"]) '+
    '(expand s (reverse (filter (fn [s] (>= s.day "2025-01-07")) (o/agenda-slots record)))))')
  const rows=leaves(projectReorg(notes,select).tree)
  assert.deepEqual(rows.map(r=>r.history[0].origin.path),[2,1,0].map(i=>['events',7,'slots',i]))
  assert.deepEqual(rows[1].history[0].origin.spans,[[170,186],[188,204]])
  assert.equal(new Set(rows.map(r=>r.id)).size,3)
  const filtered=projectReorg(json('examples/proposed/data.json'),file('examples/proposed/path-filter.reorg'))
  assert.deepEqual(lines(filtered.tree),[['A',['B',['C',['RED','p']],['BLUE','q']]]])
})

test('clock scope is explicit, empty files expose authorized properties and dates preserve midnight',async t=>{
  const batch=await read(samples(t,{empty:'#+PROPERTY: STATUS active\n#+CATEGORY: Empty\n',
    tree:`#+PROPERTY: STATUS active
#+CATEGORY: Work
* TODO Parent :team:
:PROPERTIES:
:AREA: Core
:END:
CLOCK: [2025-01-01 Wed 08:00]--[2025-01-01 Wed 08:20] =>  0:20
** DONE Child
CLOCK: [2025-01-01 Wed 08:20]--[2025-01-01 Wed 08:50] =>  0:30
*** Leaf
CLOCK: [2025-01-01 Wed 09:00]--[2025-01-01 Wed 09:10] =>  0:10
<2025-01-02 Thu> <2025-01-02 Thu 00:00> <2025-01-02 Thu 12:00>
* Peer
`}))
  const {snapshots,descriptors}=orgLibraryInputs(batch,{empty:'Empty.org',tree:'Work.org'})
  const c=program(`(view v (use org as o)
    (def files (filter o/active-source? (sources)))
    (from files)
    (compute [local (o/local-minutes record) subtree (o/subtree-minutes record)
              open (o/open? record) done (o/done? record) area (o/local-property record "AREA")
              category (o/category record meta.source) team (o/tagged? record "team")
              first-time (o/timed-on (o/active record) "2025-01-02") selected files]))`)
  const rows=leaves(projectReorg(snapshots,c,{descriptors}).tree).map(r=>r.computed)
  assert.deepEqual(rows.map(r=>[r.local,r.subtree]),[[20,60],[30,40],[10,10],[0,0]])
  assert.equal(rows[0].open,true)
  assert.equal(rows[1].done,true)
  assert.equal(rows[0].area,'Core')
  assert.equal(rows[0].category,'Work')
  assert.equal(rows[0].team,true)
  assert.equal(rows[2]['first-time'].time,'00:00')
  assert.deepEqual(rows[0].selected,['empty','tree'])
  assert.equal(descriptors.empty.properties.CATEGORY,'Empty')
  assert.equal(batch.snapshots.tree.records[0].fields.descendantClockMinutes,undefined)
})
