import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync, writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {Coordinator} from '../../dist/workspace/coordinator.js'
import {library} from '../../dist/workspace/config.js'
import {directory,result,jsonLibrary} from './fixtures.mjs'

async function settle(host,ticket){
  let status
  do status=await host.wait(ticket.job)
  while(status.state==='pending')
  assert.equal(status.state,'ready',status.message)
  return JSON.parse(new TextDecoder().decode(host.result(ticket.job)))
}

test('native replay uses the retained selection, never runs Emacs again and rejects expired commands',async t=>{
  const dir=directory(t), manifest=JSON.parse(readFileSync('examples/workspace/native.json','utf8'))
  for (const x of [...Object.values(manifest.org),...manifest.templates]) x.file=resolve('examples/workspace',x.file)
  manifest.snapshots=manifest.snapshots.map(f=>resolve('examples/workspace',f))
  const path=join(dir,'config.json')
  writeFileSync(path,JSON.stringify(manifest))
  const lib=await library(path),host=new Coordinator(lib)
  t.after(()=>host.close())
  await result(host,-1,1)
  let serial=1
  const item=lib.templates[1]
  const draft={...item,version:0,config:{params:{date:'2025-01-06'}}}
  const {job:base}=host.start('view',++serial,1,-1,draft)
  const table=await settle(host,{job:base})
  assert.equal(table.occurrences,36)
  assert.equal(table.rows[0][4].kind,'heading')
  const row=table.rows.findIndex(r=>r[3].startsWith('2:00pm'))
  const invoke=x=>host.start('view',++serial,1,-1,undefined,x)
  const chosen={base,row,key:table.rows[row][0]}
  for(const [expr,want] of [['(find timed-now? candidates)',/14:00/],['(agenda-key candidates range-days)',/2025-01-10/]]){
    const cursor=item.text.indexOf(expr)
    const r=await settle(host,invoke({...chosen,cursor,end:cursor+expr.length}))
    assert.match(r.probe,want)
  }
  const invalid=invoke({...chosen,command:'forward'})
  assert.equal((await host.wait(invalid.job)).state,'error')
  const cmd={base,row:0,key:table.rows[0][0],command:'forward'}
  const moved=await settle(host,invoke(cmd))
  assert.equal(moved.native.config.state.now,'2025-01-07')
  assert.equal(moved.occurrences,23)
  assert.throws(()=>invoke(cmd),/Expired/)
  for (let i=0;i<lib.templates.length;i++) await result(host,i,++serial)
  assert.equal(host.metrics.loads,1)
})

test('native managed format, BOM and mixed endings survive a validated save and restart',async t=>{
  const {lib,dir}=await jsonLibrary(t,3)
  const host=new Coordinator(lib)
  t.after(()=>host.close())
  await result(host,-1,1)
  const text='\ufeff(view named\r\n ; α\n (from ["main"]) (format .title))\r\n'
  const id='a'.repeat(32)
  const ticket=host.start('view',2,1,-1,{id,text,version:0,format:'reorg'})
  const table=await settle(host,ticket)
  assert.equal(table.rows[0][3],'Task 0')
  const req={...ticket,version:0,action:'save',name:'Native',id,revision:''}
  const saved=host.mutate(req)
  assert.equal(readFileSync(join(lib.store.dir,id+'.reorg'),'utf8'),text)
  assert.deepEqual((await library(join(dir,'workspace.json'))).templates.at(-1),saved)
  assert.throws(()=>host.mutate(req),/changed/)
})

import {nativeHints, nativeIssue, referenceNative} from '../../dist/workspace/native-language.js'
import {Heights} from '../../dist/workspace/heights.js'

test('native completion follows aliases, selected path shapes, lexical scope, exports and bucket phase',()=>{
  const language={sources:[
    {alias:'notes',fields:[['title'],['events'],['events',''],['events','','kind'],['events','','slots'],['events','','slots','','day']]},
    {alias:'other',fields:[['elsewhere']]}],
    libraries:{org:{revision:'1',text:readFileSync('libraries/org.reorg','utf8')}}}
  for (const entry of referenceNative().values()) assert.notEqual(entry.info,entry.detail,entry.label)
  const base='(view v (use org as o) (param cutoff Date "2026-01-01") (style loud :weight bold) '+
    '(defn shown [item] "Public label." item.title) (from ["notes"]) (expand e .events) '
  const hints=s=>nativeHints((base+s).replace('|',''),base.length+s.indexOf('|'),language)
  const names=s=>hints(s).options.map(h=>h.label)
  assert.ok(names('(format .|))').includes('.title'))
  assert.ok(!names('(format .|))').includes('.elsewhere'))
  assert.ok(names('(format e.|))').includes('e.kind'))
  assert.ok(names('(expand s e.slots) (format s.|))').includes('s.day'))
  assert.ok(names('(compute [s (first e.slots)]) (format s.|))').includes('s.day'))
  assert.ok(names('(format (let [local 2] |))').includes('local'))
  assert.ok(!names('(branch (expand t e.slots)) (branch (format |)))').includes('t'))
  assert.ok(names('(where (find (fn [ev] ev.|) .events)))').includes('ev.kind'))
  assert.ok(names('(format (span | "hi")))').includes('loud'))
  assert.ok(names('(compute [s (o/first-on (o/agenda-slots record) cutoff)]) (format s.|))').includes('s.day'))
  assert.ok(!names('(where (and |').includes('key'))
  const heading=names('(group g 1) (measure n (count rows)) (heading |))')
  assert.ok(heading.includes('total.n') && heading.includes('cutoff') && !heading.includes('e') && !heading.includes('record'))
  const calls=names('(format (o/|))')
  assert.ok(calls.includes('o/deadline') && !calls.includes('o/ordinary?'))
  assert.match(hints('(format (o/deadline |))').signature.info,/DEADLINE/)
  assert.match(hints('(format (shown |))').signature.info,/Public label/)
  assert.match(hints('(format (find |))').signature.info,/Missing/)
  assert.equal(hints('(format (find test |))').argument,1)
  const d=nativeIssue({from:6,to:10,line:2,column:1,module:'org',message:'bad',code:'TYPE',suggestion:'fix',
    calls:[{from:9,to:21}]},base,language.libraries)
  assert.deepEqual([d.from,d.to,d.module],[9,21,'org'])
})

test('height updates preserve inverse offsets across long mixed views',()=>{
  const heights=new Heights(100000,25)
  heights.set(1,75)
  heights.set(50000,38.5)
  assert.equal(heights.at(99),1)
  assert.equal(heights.at(100),2)
  assert.equal(heights.top(99999),2499975+63.5)
  assert.equal(heights.at(heights.top(99999)),99999)
  heights.set(1,25)
  assert.equal(heights.top(2),50)
})

test('probing a repeated child heading respects hidden parents and does not apply proposals',async t=>{
  const {lib}=await jsonLibrary(t,3)
  const host=new Coordinator(lib)
  t.after(()=>host.close())
  await result(host,-1,1)
  const text=`(view test (state day Int 0)
    (command advance "Advance" (set day (+ day 1)))
    (from ["main"]) (group outer meta.id) (hide)
    (section child (text outer.key) (bind-heading "n" advance) (format .title)))`
  const job=host.start('view',2,1,-1,{id:'test',format:'reorg',text,version:0})
  const table=await settle(host,job)
  const chosen={base:job.job,row:2,key:table.rows[2][0]}
  const run=(seq,x)=>settle(host,host.start('view',seq,1,-1,undefined,{...chosen,...x}))
  const cursor=text.indexOf('outer.key')
  const {probe}=await run(3,{cursor,end:cursor+9})
  assert.match(probe,/\n1$/)
  assert.doesNotMatch(probe,/#2/)
  const at=text.indexOf('(set ')
  assert.match((await run(4,{cursor:at,end:at})).probe,/"day": 1/)
  assert.equal((await run(5,{command:'advance'})).native.config.state.day,1)
})

test('retained inputs preserve identity across replays and still meter new template allocations',async()=>{
  const {RetainedInputs}=await import('../../dist/data.js')
  const {projectReorg}=await import('../../dist/language/index.js')
  const raw={main:{adapter:'memory',key:'a',revision:'r1',records:[
    {id:1,fields:{items:[{label:'one'},{label:'two'}]},origins:[{path:['items',1],objectId:'second'}]}]}}
  const batch=new RetainedInputs(raw)
  const text='(view demo (from ["main"]) (expand x (reverse .items)) (format x.label))'
  const original=projectReorg(raw,text)
  raw.main.records[0].fields.items.reverse()
  assert.deepEqual(projectReorg(batch,text),original)
  assert.deepEqual(projectReorg(batch,text),original)
  assert.throws(()=>projectReorg(batch,text,{limits:{entries:1}}),/entries limit/)
})

test('late cancellation, stale selection and source reload cannot commit an old transition',async t=>{
  const {lib}=await jsonLibrary(t,3)
  const host=new Coordinator(lib)
  t.after(()=>host.close())
  await result(host,-1,1)
  const text=`(view test (state n Int 0)
    (command step "Step" (set n (+ n 1)))
    (from ["main"]) (bind "s" step) (format (text n)))`
  const draft={id:'sample',text,version:0,format:'reorg'}
  const job=host.start('view',2,1,-1,draft)
  const table=await settle(host,job)
  const step={base:job.job,row:0,key:table.rows[0][0],command:'step'}
  const send=seq=>host.start('view',seq,host.state.generation,-1,undefined,step)
  const pending=send(3)
  assert.throws(()=>send(4),/busy/)
  await settle(host,pending)
  host.cancel('view',3)
  assert.throws(()=>host.result(pending.job),/Expired/)
  const next=await settle(host,send(5))
  assert.equal(next.rows[0][3],'1')
  await settle(host,host.start('view',6,1,-1,{...draft,config:next.native.config}))
  assert.equal(host.metrics.hits,1)
  await result(host,-1,7)
  assert.throws(()=>send(8),/Expired/)
})

test('native timeout and cancellation recover, probe filtered records with launch-pinned imports',async t=>{
  const {dir}=await jsonLibrary(t,5000)
  const file=join(dir,'test.json'), libpath=join(dir,'mathlib.reorg')
  const source='(library mathlib (export even?) (defn even? [n] (= (mod n 2) 0)))'
  writeFileSync(libpath,source)
  writeFileSync(file,JSON.stringify({name:'Pin',snapshots:['data.json'],libraries:{mathlib:'mathlib.reorg'},templates:[]}))
  const host=new Coordinator(await library(file),0)
  t.after(()=>host.close())
  await result(host,-1,1)
  const text='(view test (use mathlib as m) (from ["main"]) (where (m/even? meta.id)) (sort .title) (format .title))'
  const run=seq=>host.start('view',seq,1,-1,{id:'sample',text,version:0,format:'reorg'})
  assert.match((await host.wait(run(2).job)).message,/timed out/)
  host.timeout=15000
  const old=run(3)
  host.cancel('view',3)
  assert.equal((await host.wait(old.job)).state,'cancelled')
  const job=run(4), table=await settle(host,job)
  assert.equal(table.occurrences,2500)
  const cursor=text.indexOf('(m/even?')
  const probe=host.start('view',5,1,-1,undefined,{base:job.job,row:-1,key:'',cursor,end:cursor+16,sample:{alias:'main',index:1}})
  writeFileSync(libpath,'changed')
  assert.match((await settle(host,probe)).probe,/false$/)
  assert.equal(host.metrics.loads,1)
})

test('restoration follows a unique anonymous sibling through insertions and treats duplicate sites conservatively',async t=>{
  const {lib}=await jsonLibrary(t,3)
  const host=new Coordinator(lib)
  t.after(()=>host.close())
  await result(host,-1,1)
  const {Outline}=await import('../../dist/workspace/outline.js')
  const view=(seq,body)=>settle(host,host.start('view',seq,1,-1,{
    id:'test',text:'(view demo (from ["main"]) '+body+')',format:'reorg',version:seq}))
  const a='(branch (where (= meta.id 1)) (section one "Label" (format .title)))'
  const b='(branch (where (= meta.id 2)) (format .title))'
  const model=new Outline(await view(2,a))
  model.fold(true)
  const mark=model.bookmark(0,0,200,25)
  const edited=new Outline(await view(3,b+a.replace('Label','Renamed')),mark)
  assert.equal(edited.selected,1)
  assert.equal(edited.restoredTop,1)
  assert.ok(edited.folded(1))
  const duplicates=new Outline(await view(4,a+a))
  assert.equal(new Set(duplicates.rows.map(r=>r[0])).size,4)
  duplicates.selected=3
  const moved=new Outline(await view(5,a+b+a),duplicates.bookmark(0,0,200,25))
  assert.equal(moved.restored,false)
})

test('a probe identifies the skipped conditional or short circuit without executing it',async t=>{
  const {lib}=await jsonLibrary(t,3)
  const host=new Coordinator(lib)
  t.after(()=>host.close())
  await result(host,-1,1)
  const text='(view test (from ["main"]) (format (if true (coalesce .title "unused") (text (/ 1 0)))))'
  const job=host.start('view',2,1,-1,{id:'test',format:'reorg',text,version:0})
  const table=await settle(host,job)
  const chosen={base:job.job,row:1,key:table.rows[1][0]}
  for(const [serial,word,why] of [[3,'unused',/Skipped · coalesce/],[4,'1 0',/Skipped · if selected the true arm/]]) {
    const cursor=text.indexOf(word)
    const got=await settle(host,host.start('view',serial,1,-1,undefined,{...chosen,cursor,end:cursor}))
    assert.match(got.probe,why)
  }
})
