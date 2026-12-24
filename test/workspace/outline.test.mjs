import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {project} from '../../dist/index.js'
import {Outline} from '../../dist/workspace/outline.js'
import {flatten,functions} from '../../dist/workspace/table.js'
import {readOrg} from '../../dist/org/index.js'
import {template, snapshot, record, b, r, c, call, group, expand, leaves} from '../helpers.mjs'

const json=path=>JSON.parse(readFileSync('examples/'+path+'.json','utf8'))
const toTable=(sources,doc,options={})=>flatten(project(sources,doc,{functions,...options}),new Set(),JSON.stringify(doc),undefined,options.params)

test('transparent scopes, independent siblings, hidden headings and drill order',async()=>{
  const {snapshots}=await readOrg({a:'examples/org/a.org',b:'examples/org/b.org'})
  const reviews=json('org/reviews')
  const model=new Outline(toTable(snapshots,reviews))
  assert.deepEqual(model.rows.map(r=>r[3]),['blue','A','B','red','A','B','Open','Review','Review'])
  model.move(-Infinity)
  model.arrow(false)
  model.arrow(true)
  model.arrow(true)
  assert.equal(model.selected,1)
  model.move(Infinity)
  model.fold(true,'all')
  assert.deepEqual(model.visible,[0,3,6])
  assert.equal(model.selected,6)
  assert.deepEqual(model.matches('B'),[0,2,5])
  model.reveal(5)
  assert.deepEqual(model.visible,[0,3,4,5,6])
  reviews.root.children[0].group.show=false
  const hidden=new Outline(toTable(snapshots,reviews),model.bookmark(25,0,100,25))
  assert.deepEqual(hidden.rows.map(r=>r[1]),[-1,-1,-1,-1,-1,4,4])
  assert.equal(hidden.selected,3)
  assert.equal(hidden.rows[3][0],model.rows[5][0])
  assert.equal(hidden.position[3],4)
  assert.equal(hidden.count[0],5)
  assert.deepEqual(hidden.visible,[0,1,2,3,4])
  const paths=['ABC','AB','A',''].map((path,i)=>record('pqrs'[i],{path:[...path],kind:i%2?'blue':'red'}))
  const drill=template({drill:{as:'path',path:r('path')},children:[group('kind',r('kind'))]})
  const d=new Outline(toTable({main:snapshot(paths)},drill))
  assert.deepEqual(d.rows.map(r=>r[3]),['A','B','C','red','p','blue','q','red','r','blue','s'])
  assert.deepEqual([4,6,8,10].map(i=>d.depth[i]),[5,4,3,2])
  d.fold(true,'subtree')
  assert.deepEqual(d.visible,[0,9,10])
  d.fold(false)
  assert.deepEqual(d.visible,[0,1,7,9,10])
  d.fold(false,'subtree')
  assert.equal(d.visible.length,11)
  d.selected=4
  const roots=d.window(9,11)
  assert.deepEqual(roots.map(x=>x.index),[0,9])
  assert.equal(roots[0].children[0].children[0].children[0].children[0].index,4)
})

test('calendar and clock labels remain entirely template-defined',async()=>{
  const {snapshots}=await readOrg({notes:'examples/org/dates.org'})
  const dates=json('org/flat')
  const flat=toTable(snapshots,dates)
  assert.deepEqual(flat.rows.map(row=>row[3]),['01','02','04 09:00','04 17:00','05','07','08','09'].map(x=>'2025-01-'+x+' Inspect'))
  dates.root.steps.push({id:'parts',compute:{day:call('day',b('slot','day'))}})
  dates.root.children=[group('days',c('day'))]
  const grouped=new Outline(toTable(snapshots,dates))
  assert.equal(grouped.count[0],7)
  assert.equal(grouped.count[grouped.rows.findIndex(row=>row[3]==='4')+1],2)
  const clocks=json('clocks')
  clocks.root.group={by:'Total',label:call('text',['get','g','time','summary','elapsed'])}
  const time=new Outline(toTable(json('notes'),clocks))
  time.fold(true)
  assert.deepEqual(time.visible,[0])
  assert.equal(time.rows[0][3],'90')
  assert.equal(time.table.occurrences,4)
})

test('exact selection survives sorting, while a changed derived array cannot reuse a positional hint',()=>{
  const items=json('items'), doc=json('catalog')
  const original=new Outline(toTable(items,doc))
  original.move(Infinity)
  doc.root.sort[1][1]='desc'
  const sorted=new Outline(toTable(items,doc),original.bookmark(0,0,120,24))
  assert.equal(sorted.selected,1)
  assert.equal(sorted.rows[1][3],'y/Map')
  for(const literal of [true,false]){
    const table=items=>toTable({main:snapshot([record('x',{})])},template({
      steps:[expand('x',literal?['lit',items]:['get','param','items'])],format:b('x')
    }),literal?{}:{params:{items}})
    const first=table(['red','blue'])
    const second=table(['blue','red'])
    assert.notEqual(first.rows[0][0],second.rows[0][0])
  }
})

test('typed keys, empty labels, size guard, and a maximum-depth drill',()=>{
  const s={main:snapshot([record(1,{xs:[false,0,'',null,'0',0],path:Array(63).fill('x')})])}
  const t=template({steps:[expand('x',r('xs'))],group:{by:b('x'),label:''},format:''})
  const result=project(s,t)
  const table=flatten(result,new Set(),'')
  assert.equal(new Set(table.rows.map(row=>row[0])).size,11)
  assert.deepEqual(table.rows.map(row=>row[3]),Array(11).fill(''))
  assert.throws(()=>flatten(result,new Set(),'',10),/limit/)
  const drill=template({drill:{as:'path',path:r('path')}})
  const outline=new Outline(toTable(s,drill))
  assert.equal(outline.depth.at(-1),64)
  assert.equal(outline.window(63,64).length,1)
  const siblings=project(s,template({children:[{id:'one'},{id:'two'},{id:'three'}]}))
  assert.throws(()=>flatten(siblings,new Set(),'',2),/limit/)
  const long=template({format:'λ'.repeat(100_000)})
  assert.throws(()=>toTable({main:snapshot(Array.from({length:90},(_,i)=>record(i,{})))},long),/16 MiB/)
})

test('10,000 compact rows preserve engine order without leaking records or binding history',()=>{
  const main=snapshot(Array.from({length:10_000},(_,i)=>record(i,{
    private:'omitted', title:'Task '+i, events:[{slots:[{day:28-i%28}]}]
  })))
  const doc=template({steps:[expand('event',r('events')),expand('slot',b('event','slots'))],
    sort:[[b('slot','day'),'asc']],format:r('title')})
  const direct=project({main},doc)
  const table=flatten(direct,new Set(),JSON.stringify(doc))
  assert.deepEqual(table.rows.map(row=>row[3]),leaves(direct.tree).map(row=>row.text))
  assert.equal(table.occurrences,10_000)
  assert.ok(table.rows.every(([key,parent,end],i)=>key.length===43 && parent===-1 && end===i+1))
  const body=JSON.stringify(table)
  assert.ok(Buffer.byteLength(body)<2*1024*1024)
  assert.doesNotMatch(body,/omitted|history|bindings|snapshots/)
})
