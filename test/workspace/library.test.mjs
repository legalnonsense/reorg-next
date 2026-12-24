import test from 'node:test'
import assert from 'node:assert/strict'
import {existsSync,linkSync,readFileSync,renameSync,statSync,symlinkSync,unlinkSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {Coordinator} from '../../dist/workspace/coordinator.js'
import {library} from '../../dist/workspace/config.js'
import {demoLibrary,jsonLibrary,result} from './fixtures.mjs'

async function wait(host,{job}){
  let response
  do response=await host.wait(job)
  while(response.state==='pending')
  return response
}
const mutation=(action,{id,revision,name})=>({action,id,revision,name})
const raw='{\r\n "version":1, "note":"ab\\u0063",\n "id":"view", "from":["main"], "root":{"format":"OK","id":"n"}\r\n}\r\n'

test('all examples run on retained snapshots and source paths include nested Org arrays',async t=>{
  const lib=await demoLibrary(t)
  const host=new Coordinator(lib)
  t.after(()=>host.close())
  await result(host,-1,1)
  assert.ok(host.state.sources[0].fields.some(p=>p.join('.')==='events..slots..day'))
  assert.ok(host.state.functions.some(f=>f.name==='duration@1' && f.signature.includes('number')))
  const rows=[]
  for(const [i,entry] of lib.templates.entries()){
    const bytes=await result(host,i,i+2)
    const table=JSON.parse(new TextDecoder().decode(bytes))
    assert.ok(table.occurrences>0,entry.name)
    rows.push(table.rows.map(r=>r[3]))
  }
  assert.ok(rows[6].includes('Waiting for replies'))
  assert.ok(rows[6].some(s=>s.startsWith('Public   ·   ')))
  assert.ok(rows[7].includes('FIELD GUIDE'))
  assert.ok(rows[7].some(s=>s.includes('untagged')))
  assert.equal(host.metrics.loads,1)
  assert.ok(!existsSync(lib.store.dir))
})

test('only a matching, current successful preview can save exact bytes',async t=>{
  const {lib,dir,data}=await jsonLibrary(t)
  const host=new Coordinator(lib)
  t.after(()=>host.close())
  const item=lib.templates[0]
  const originals=[data,join(dir,'0.json'),join(dir,'workspace.json')]
  const before=originals.map(f=>readFileSync(f))
  await result(host,-1,1)
  let serial=1
  const start=(version,text)=>host.start('view',++serial,1,-1,{id:item.id,text,version})
  const save=(ticket,version=1)=>({...mutation('save',item),...ticket,version})
  const invalid=start(0,'{"version":1,"version":1}')
  assert.equal((await wait(host,invalid)).diagnostic.code,'DUPLICATE_KEY')
  assert.throws(()=>host.mutate(save(invalid,0)),/preview/)
  const a=start(1,raw)
  assert.equal((await wait(host,a)).state,'ready')
  assert.throws(()=>host.mutate(save(a,2)),/preview/)
  assert.throws(()=>host.mutate({...save(a),id:lib.templates[1].id}),/preview/)
  const b=start(2,raw.replace('OK','NEW'))
  host.cancel('view',serial)
  assert.equal((await wait(host,b)).state,'cancelled')
  assert.throws(()=>host.mutate(save(b,2)),/preview/)
  assert.throws(()=>host.mutate(save(a)),/preview/)
  const again=start(3,raw)
  assert.equal((await wait(host,again)).state,'ready')
  assert.equal(host.metrics.hits,1)
  assert.ok(!existsSync(lib.store.dir))
  const saved=host.mutate(save(again,3))
  assert.equal(saved.text,raw)
  assert.notEqual(saved.revision,item.revision)
  assert.throws(()=>host.mutate(save(again,3)),/changed/)
  assert.equal(statSync(lib.store.dir).mode & 0o777,0o700)
  const file=join(lib.store.dir,item.id+'.json')
  assert.equal(statSync(file).mode & 0o777,0o600)
  assert.equal(readFileSync(file,'utf8'),raw)
  assert.deepEqual((await library(join(dir,'workspace.json'))).templates[0],saved)
  assert.deepEqual(originals.map(f=>readFileSync(f)),before)
  await result(host,-1,++serial)
  assert.throws(()=>host.mutate({...save(again,3),revision:saved.revision}),/preview/)
})

test('revision checks, index ownership and safe links protect original and managed files',async t=>{
  const {lib,dir,data}=await jsonLibrary(t)
  const store=lib.store
  const item=lib.templates[0]
  const rename={...mutation('rename',item),name:'A name / not a path'}
  const renamed=store.mutate(rename)
  assert.equal(renamed.id,item.id)
  assert.throws(()=>store.mutate(mutation('delete',item)),/changed/)
  assert.throws(()=>store.mutate({...rename,id:'../data'}),/Invalid/)
  assert.throws(()=>store.mutate({...mutation('rename',renamed),name:lib.templates[2].name}),/already used/)
  const other=await library(join(dir,'workspace.json'))
  const doc=join(store.dir,item.id+'.json')
  const external='{"saved":"external"}'
  writeFileSync(doc,external)
  for(const action of ['save','rename','delete'])
    assert.throws(()=>store.mutate(mutation(action,renamed),raw),/changed/)
  assert.equal(readFileSync(doc,'utf8'),external)
  const loaded=store.mutate(mutation('revert',renamed))
  assert.equal(loaded.text,external)
  const saved=store.mutate(mutation('save',loaded),raw)
  const original=readFileSync(data)
  renameSync(doc,doc+'.old')
  for(const link of [symlinkSync,linkSync]){
    link(data,doc)
    assert.throws(()=>store.mutate(mutation('revert',saved)),/Unsafe/)
    assert.throws(()=>store.mutate(mutation('save',saved),raw),/Unsafe/)
    unlinkSync(doc)
  }
  assert.deepEqual(readFileSync(data),original)
  renameSync(doc+'.old',doc)
  writeFileSync(join(store.dir,'.writing'),'')
  assert.throws(()=>store.mutate(mutation('delete',saved)),/busy/)
  unlinkSync(join(store.dir,'.writing'))
  store.mutate(mutation('delete',saved))
  assert.ok(!existsSync(doc))
  assert.throws(()=>other.store.mutate(mutation('delete',other.templates[1])),/membership/)
  assert.equal((await library(join(dir,'workspace.json'))).templates.length,5)
})
