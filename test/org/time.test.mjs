import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { project } from '../../dist/index.js'
import { b, c, call, expand, group, leaves, lines, r, template, get } from '../helpers.mjs'
import { read, repeat, path, json, fixture, samples, errorCode } from './support.mjs'

const part = i => ({description:'ISO component',args:['string'],returns:'number',run:s=>Number(s.split('-')[i])})
const opts = {functions:{
  'include@1':{description:'Active planning',args:['string'],returns:'boolean',
    run:k=>['active','range','scheduled','deadline'].includes(k)},
  'year@1':part(0), 'month@1':part(1), 'day@1':part(2)
}}
const run = (s,t) => project(s,t,opts).tree
const flat = json('flat.json')
const day = b('slot','day')
const calendar = structuredClone(flat)
calendar.root.steps.push({id:'parts',compute:{year:call('year',day), month:call('month',day), day:call('day',day)}})
const days = group('days',c('day'),{aggregate:{n:['count','occurrence'],records:['count','record']}})
calendar.root.children = [group('years',c('year'),{children:[group('months',c('month'),{children:[days]})]})]

test('D from original bytes through flat, token, grouped and clock projections',async t=>{
  const d = fixture('dates.org')
  assert.equal(Buffer.byteLength(d),425)
  const variants = samples(t,{
    tied:d.replace('17:00','09:00').replace('event-1','tie'),
    short:d.replace('09 Thu','08 Wed').replace('event-1','short'),
    tags:d.replace('Inspect','Inspect :work:review:').replace('event-1','tags')
  })
  const {snapshots:s,lookup,warnings} = await repeat({notes:path('dates.org'), ...variants})
  assert.deepEqual(warnings,[])
  const {events} = s.notes.records[0].fields
  assert.ok(Object.isFrozen(events[0].tokens))
  assert.equal(events.length,10)
  assert.equal(events.flatMap(e=>e.tokens).length,13)
  assert.equal(events.flatMap(e=>e.slots).length,12)
  const tree = run(s,flat)
  const rows = leaves(tree)
  assert.deepEqual(lines(tree),['01','02','04 09:00','04 17:00','05','07','08','09'].map(x=>'2025-01-'+x+' Inspect'))
  assert.ok(rows.every(x=>x.depth===1))
  const all = structuredClone(flat)
  all.root.steps.splice(1,1)
  assert.equal(leaves(run(s,all)).length,12)
  const physical = leaves(run(s,template({steps:[expand('e',r('events')),expand('token',b('e','tokens'))]},['notes'])))
  assert.equal(physical.length,13)
  assert.equal(new Set(physical.map(x=>x.history[1].objectKey)).size,13)
  for (const row of physical) {
    const loc = lookup(row.record,row.revision,row.history[1].origin.objectId)
    assert.equal(loc.slices[0].toString(),row.bindings.token.raw)
  }
  const evening = rows[3], middle = rows[6]
  assert.equal(evening.revision,s.notes.revision)
  assert.deepEqual(evening.record,['org',s.notes.key,JSON.stringify(['id','event-1'])])
  assert.deepEqual(evening.history.map(x=>x.index),[6,0])
  assert.deepEqual(evening.history[0].origin.spans,[[314,336]])
  assert.deepEqual(lookup(evening.record,evening.revision,['events',6,'tokens',0,'time']).origin.spans,[[330,335]])
  assert.deepEqual(middle.history.map(x=>x.index),[9,1])
  const slot = middle.history[1].origin
  assert.deepEqual(slot.path,['events',9,'slots',1])
  assert.equal(slot.derived,true)
  assert.deepEqual(slot.spans,[[390,406],[408,424]])
  assert.equal(slot.locator.event,events[9].id)
  assert.deepEqual(lookup(middle.record,middle.revision,slot.objectId).slices.map(String),events[9].tokens.map(x=>x.raw))
  const [year] = run(s,calendar)[0].children
  const [month] = year.children
  assert.equal(year.key,2025)
  assert.equal(month.key,1)
  assert.deepEqual(month.children.map(x=>x.key),[1,2,4,5,7,8,9])
  assert.deepEqual(month.children[2].summary,{n:2,records:1})
  assert.deepEqual(lines(run({notes:s.short},flat)),lines(tree).slice(0,-1))
  const [a,both] = leaves(run({notes:s.tied},flat)).slice(2,4)
  assert.equal(a.text,both.text)
  assert.notEqual(a.id,both.id)
  assert.notEqual(a.history[0].objectKey,both.history[0].objectKey)
  assert.deepEqual([a,both].map(x=>x.history[0].index),[5,6])
  const filter = structuredClone(flat)
  filter.root.steps.push({id:'jan8',where:call('equal',day,'2025-01-08')})
  assert.deepEqual(leaves(run(s,filter)),[middle])
  const clocks = JSON.parse(readFileSync('examples/clocks.json'))
  for(const order of [0,1]){
    if(order) clocks.root.steps.unshift(clocks.root.steps.pop())
    const [root] = run({notes:s.tags},clocks)
    assert.deepEqual(root.summary,{elapsed:90,displayed:180})
    assert.deepEqual(root.children.map(x=>x.summary.elapsed),[90,90])
    assert.equal(leaves([root]).length,4)
    assert.equal(new Set(leaves([root]).map(x=>x.bindings.event.id)).size,2)
  }
  const saved = template({steps:[...json('flat.json').root.steps.slice(0,1),
    {id:'onlyClocks',where:call('equal',b('event','kind'),'clock')},
    {id:'keep',compute:{h:get('history')}},expand('tag',r('tags')),expand('entry',c('h'))],
    aggregate:{n:['sum',['object','entry'],b('entry','value','minutes')]}},['notes'])
  assert.equal(run({notes:s.tags},saved)[0].summary.n,90)
})

test('edge fixture retains state transitions, clock evidence and every cookie',async()=>{
  const {snapshots:s,warnings}=await repeat({main:path('edges.org')})
  const e=s.main.records[0].fields.events
  assert.deepEqual([e.length,e.flatMap(x=>x.tokens).length,e.flatMap(x=>x.slots).length],[11,13,12])
  assert.deepEqual(e.map(x=>x.kind),['active','scheduled','deadline','property','state','clock','clock','range','range','history','history'])
  assert.equal(e[0].context.place,'title')
  assert.equal(e[3].context.property,'CREATED')
  assert.deepEqual(e[4].state,{from:'TODO',to:'DONE'})
  assert.equal(e[4].slots[0].time,'18:00')
  assert.equal(e[5].minutes,null)
  assert.equal(e[5].clock.basis,'unknown')
  assert.equal(e[6].minutes,30)
  assert.equal(e[6].clock.basis,'civil')
  assert.equal(e[7].tokens[0].endTime,'10:00')
  assert.equal(e[9].tokens[0].endTime,'11:30')
  assert.equal(e[8].slots[1].time,'20:00')
  assert.deepEqual(e.flatMap(x=>x.tokens).flatMap(x=>x.cookies.map(c=>c.marker+c.value+c.unit)),
    ['+1w','--2d','-2d','+1w','--2d','++2d','.+1w','-3d'])
  assert.deepEqual(e[7].tokens[0].cookies[0].maximum,{value:2,unit:'w'})
  assert.deepEqual(warnings.map(w=>w.code),['OPEN_CLOCK','INFERRED_CLOCK'])
  const root=template({steps:[expand('e',r('events')),{id:'open',where:call('isNull',b('e','minutes'))}]})
  assert.equal(leaves(run(s,root)).length,1)
})

test('calendar and clock boundaries, invalid dates, diary and slot budget',async t=>{
  const files=samples(t,{main:[
    '* Plan','SCHEDULED: <2025-01-01 Wed> SCHEDULED: <2025-01-02 Thu>',
    '<2025-01-03 Fri 12:30>--<2025-01-04 Sat>',
    '<2025-01-05 Sun>--<2025-01-05 Sun>',
    '<2024-02-28 Wed>--<2024-03-01 Fri>',
    'CLOCK: [2025-01-01 Wed 23:50]--[2025-01-02 Thu 00:10]',
    'CLOCK: [2025-01-01 Wed 23:50]--[2025-01-02 Thu 00:10] =>  0:25',
    'CLOCK: [2025-01-01 Wed 23:50]--[2025-01-01 Wed 23:50] =>  0:00',
    '<2025-02-31 Mon> <2025-02-01 Sat>--<2025-01-31 Fri> <%%(diary-float t 1 1)>',
    '<2025-01-01 Wed 23:00-01:00>'
  ].join('\n')})
  const {snapshots:s,warnings}=await repeat(files)
  const e=s.main.records[0].fields.events
  assert.deepEqual(e.slice(0,2).map(x=>x.kind),['scheduled','scheduled'])
  assert.deepEqual(e.map(x=>x.slots.length),[1,1,2,1,3,1,1,1,0,0,0,1])
  assert.equal(e[2].slots[1].time,undefined)
  assert.equal(e[4].slots[1].day,'2024-02-29')
  assert.deepEqual(e.slice(5,8).map(x=>x.minutes),[20,25,0])
  assert.equal(e[6].clock.reportedMinutes,25)
  assert.equal(e[6].clock.wallMinutes,20)
  assert.equal(e[6].clock.basis,'reported')
  assert.equal(e[10].form,'diary')
  for(const code of ['PLANNING_REPEAT','INVALID_DATE','BACKWARDS_DATE','DIARY','BACKWARDS_TIME','CLOCK_MISMATCH'])
    assert.ok(warnings.some(w=>w.code===code && w.span),code)
  await assert.rejects(read(files,{maxSlots:6}),errorCode('SLOT_LIMIT'))
})

test('malformed dates and clock evidence stay located, without inventing minutes',async t=>{
  const files=samples(t,{main:[
    '* Clocks',
    'CLOCK: [2025-01-02 Thu 12:00]--[2025-01-02 Thu 11:00] =>  1:30',
    'CLOCK: [2025-01-01 Wed 15:00]--[2025-01-01 Wed 15:30] =>  BAD',
    '<2025-01-05 Sun 25:00> <2025-01-06 Mon 9:00> and <2025-02-0>',
    '~<2025-02-0>~',
    '<2025-01-07 Tue +1q>'
  ].join('\n')})
  const {snapshots:{main},warnings}=await repeat(files)
  const e=main.records[0].fields.events
  assert.deepEqual(e.slice(0,2).map(x=>[x.kind,x.minutes,x.clock?.basis]),[
    ['clock',null,'unknown'],['clock',null,'unknown']])
  assert.equal(e[1].clock.durationRaw,'BAD')
  assert.equal(e[1].clock.wallMinutes,30)
  assert.equal(e[2].tokens[0].time,undefined)
  assert.equal(e[3].slots[0].time,'09:00')
  assert.equal(e[4].tokens[0].cookies[0].raw,'+1q')
  assert.ok(warnings.some(w=>w.code==='COOKIE'))
  assert.equal(warnings.filter(w=>w.code==='TIMESTAMP').length,1)
})
