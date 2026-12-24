import test from 'node:test'
import assert from 'node:assert/strict'
import { project } from '../../dist/index.js'
import { r, template, expand, leaves, lines } from '../helpers.mjs'
import { read, repeat, path, fixture, json, samples, errorCode } from './support.mjs'

test('selective inheritance, written tokens and contributing spans remain distinct',async()=>{
  const file=path('inherit.org')
  const settings={inheritProperties:['TEAM','OWNER','CODE'],excludeTags:['secret']}
  const {snapshots:{main},lookup}=await repeat({main:{file,settings}})
  const [parent,child,stop]=main.records
  assert.deepEqual(main.records.map(r=>r.fields.level),[1,3,3])
  assert.deepEqual(main.records.map(r=>r.fields.parentId),[null,parent.id,parent.id])
  assert.deepEqual(main.records.map(r=>r.fields.outlinePath),[[],['Project'],['Project']])
  assert.equal(parent.fields.body,'Parent α\n')
  assert.equal(parent.fields.drawers[0].name,'PROPERTIES')
  assert.ok(parent.fields.drawers[0].raw.endsWith(':END:\n'))
  assert.equal(parent.fields.priority,'A')
  assert.equal(child.fields.priority,undefined)
  assert.equal(child.fields.effectivePriority,'B')
  assert.deepEqual(main.records.map(r=>r.fields.todoType),['todo','todo','done'])
  assert.deepEqual(child.fields.localTags,['work','blue','blue'])
  assert.deepEqual(child.fields.tags,['all','shared','work','blue'])
  assert.deepEqual(child.fields.properties,{TEAM:'Core',OWNER:'Ada',CODE:'q r',EMPTY:''})
  assert.equal(stop.fields.properties.OWNER,'nil')
  assert.equal(stop.fields.inheritedProperties.OWNER,'Ada')
  const get=(...target)=>lookup(['org',main.key,child.id],main.revision,target)
  for(const [key,values,owner] of [['TEAM',['Core'],'file'],['OWNER',['Ada'],parent.id],
    ['CODE',['q','r'],parent.id],['EMPTY',[''],child.id]]) {
    const {slices,origin}=get('properties',key)
    assert.deepEqual(slices.map(String),values)
    assert.ok(origin.locator.owners.every(x=>x===owner))
  }
  assert.deepEqual(child.fields.tags.map((_,i)=>get('tags',i).origin.locator.owners[0]),['file',parent.id,child.id,child.id])
  const tags=template({steps:[expand('t',r('localTags'))]})
  const local=leaves(project({main},tags).tree).filter(l=>l.record[2]===child.id)
  assert.equal(local.length,3)
  assert.notEqual(local[1].history[0].objectKey,local[2].history[0].objectKey)
  const drill=template({drill:{path:r('outlinePath'),as:'p'},format:r('title')})
  assert.deepEqual(lines(project({main},drill).tree),[['Project','Child','Stop'],'Project'])
  const off=(await read({main:{file,settings:{inheritTags:false}}})).snapshots.main
  assert.notEqual(off.revision,main.revision)
  assert.deepEqual(off.records[1].fields.tags,child.fields.localTags)
  assert.deepEqual(off.records[1].fields.properties,{EMPTY:''})
})

test('E and qualified identities, canonical aliases and stale fallback lookups',async t=>{
  const a=fixture('a.org')
  const files=samples(t,{a,b:fixture('b.org'),copy:a,one:a.replace(':ID: A\n',''),two:a.replace(':ID: A\n',''),
    duplicate:a+a,empty:'',emptyId:a.replace(':ID: A',':ID:')})
  const reviews=json('reviews.json')
  const request={a:files.a,b:files.b,again:files.a,empty:files.empty}
  const {snapshots:s,warnings}=await repeat(request)
  assert.equal(s.a,s.again)
  assert.deepEqual(s.empty.records,[])
  assert.deepEqual(warnings,[])
  assert.deepEqual(lines(project(s,reviews).tree),[['blue','A','B'],['red','A','B'],['Open','Review','Review']])
  const append=template({children:[{id:'extra',append:['again']}]},['a'])
  const [first,again]=leaves(project(s,append).tree)
  assert.notEqual(first.id,again.id)
  assert.deepEqual(first.record,again.record)
  const collision=await read({a:files.a,b:files.copy})
  assert.equal(collision.warnings[0].code,'AMBIGUOUS_ID')
  const rows=leaves(project(collision.snapshots,reviews).tree)
  assert.equal(rows.length,6)
  assert.equal(new Set(rows.map(x=>x.record[1])).size,2)
  const before=await repeat({a:{file:files.one,key:'one'},b:files.two})
  const added=samples(t,{newA:'#+TITLE: External\n'+a.replace(':ID: A\n','')})
  const after=await read({a:{file:added.newA,key:'one'},b:files.two,emptyId:files.emptyId})
  assert.equal(after.warnings[0].code,'EMPTY_ID')
  assert.deepEqual(before.snapshots.b,after.snapshots.b)
  const orig=before.snapshots.a
  assert.notEqual(orig.revision,after.snapshots.a.revision)
  assert.notEqual(orig.records[0].id,after.snapshots.a.records[0].id)
  const key=['org','one',orig.records[0].id]
  assert.equal(before.lookup(key,orig.revision).status,'ok')
  assert.equal(after.lookup(key,orig.revision).status,'stale')
  assert.equal(before.lookup(key,orig.revision,['unknown']).status,'unavailable')
  await assert.rejects(read({a:files.duplicate}),errorCode('DUPLICATE_ID'))
  await assert.rejects(read({a:files.a,b:{file:files.a,settings:{inheritTags:false}}}),errorCode('SNAPSHOT_CONFLICT'))
  await assert.rejects(read({a:{file:files.a,key:'same'},b:{file:files.b,key:'same'}}),errorCode('SNAPSHOT_CONFLICT'))
})

test('byte offsets survive CRLF, mixed endings, Unicode, BOM and absent final newline',async t=>{
  const input='* α😀\r\nX <2025-01-04 Sat 17:00>  Q'
  const files=samples(t,{base:input,bom:'\uFEFF'+input,lf:input.replace('\r',''),mixed:input+'\n** X\r\nβ\n',
    bad:Buffer.from([0xc3,0x28]),cr:'* X\rY'})
  const {bad,cr,...valid}=files
  const result=await repeat(valid)
  for(const [name,s] of Object.entries(result.snapshots)){
    const offset={base:0,bom:3,lf:-1,mixed:0}[name]
    const rec=['org',s.key,s.records[0].id]
    const get=path=>result.lookup(rec,s.revision,path)
    const token=get(['events',0,'tokens',0])
    assert.deepEqual(token.origin.spans,[[12+offset,34+offset]])
    assert.deepEqual(get(['events',0,'tokens',0,'time']).origin.spans,[[28+offset,33+offset]])
    assert.equal(token.slices[0].toString(),'<2025-01-04 Sat 17:00>')
    token.slices[0][0]=0
    assert.equal(get(['events',0]).slices[0].toString(),'<2025-01-04 Sat 17:00>')
    if(name==='mixed') assert.equal(get([]).origin.locator.subtree[1],Buffer.byteLength(input+'\n** X\r\nβ\n'))
  }
  assert.notEqual(result.snapshots.base.revision,result.snapshots.lf.revision)
  for(const file of [bad,cr]) await assert.rejects(read({main:file}),errorCode('ENCODING'))
})

test('only own semantic timestamps populate a heading, including property, drawer, table and log notes',async t=>{
  const files=samples(t,{main:[
    '#+DATE: <2025-01-01 Wed>', 'Preamble [2025-01-02 Thu]',
    '* TODO Parent <2025-01-03 Fri> :ARCHIVE:',
    ':PROPERTIES:',':CREATED: [2025-01-04 Sat]',':END:',
    ':CUSTOM:', '- State "DONE" from "" [2025-01-05 Sun 12:00]  note <2025-01-06 Mon>',
    '- State unusual [2025-01-07 Tue]',':END:',
    '#+CAPTION: First <2025-01-08 Wed>', '| <2025-01-09 Thu> |',
    '#+begin_src text','<2025-01-10 Fri>','#+end_src','~<2025-01-11 Sat>~',
    '** COMMENT Child [2025-01-12 Sun]','*** More','Two [2025-01-13 Mon] [2025-01-13 Mon]'].join('\n')})
  const {snapshots:{main},metadata,warnings}=await repeat({main:{file:files.main,settings:{logDrawer:'CUSTOM'}}})
  const [p,c,g]=main.records.map(x=>x.fields)
  assert.equal(metadata[main.key].preamble.events.length,2)
  assert.deepEqual(p.events.map(e=>e.kind),['active','property','state','active','history','keyword','active'])
  assert.equal(p.events[2].context.log,true)
  assert.equal(p.events[2].state.from,'')
  assert.equal(c.events.length,1)
  assert.ok(c.commented && c.archived && g.archived && g.commented)
  assert.equal(g.events.length,2)
  assert.notEqual(g.events[0].id,g.events[1].id)
  assert.ok(warnings.some(w=>w.code==='STATE'))
})

test('file directives override explicit settings and combine additive declarations',async t=>{
  const files=samples(t,{main:[
    '#+TODO: START | FINISHED', '#+PRIORITIES: 1 9 5', '#+FILETAGS: :work:other:',
    '#+PROPERTY: TEAM First', '* START One', ':PROPERTIES:', ':TEAM+: Second', ':END:',
    '** FINISHED [#1] Two', ':PROPERTIES:', ':DEPT: here', ':DEPT: there', ':END:'
  ].join('\n')})
  const {snapshots:{main},warnings}=await repeat({main:{file:files.main,settings:{
    priorities:['A','Z','F'], inheritProperties:true, inheritTags:['work']
  }}})
  const [one,two]=main.records.map(r=>r.fields)
  assert.equal(one.effectivePriority,'5')
  assert.equal(two.priority,'1')
  assert.deepEqual([one.todoType,two.todoType],['todo','done'])
  assert.deepEqual(two.tags,['work'])
  assert.equal(two.properties.TEAM,'First Second')
  assert.equal(two.properties.DEPT,'here')
  assert.deepEqual(two.propertyEntries.map(p=>p.value),['here','there'])
  assert.ok(warnings.some(w=>w.code==='PROPERTY_REPEAT'))
})
