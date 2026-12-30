import test from 'node:test'
import assert from 'node:assert/strict'
import {writeFileSync,renameSync,symlinkSync} from 'node:fs'
import {join} from 'node:path'
import {serve} from '../../dist/workspace/server.js'
import {Coordinator} from '../../dist/workspace/coordinator.js'
import {demoLibrary,invitation,jsonLibrary,result} from './fixtures.mjs'
import {request} from 'node:http'

test('loopback, authority, launch links, session ownership and closed file boundary',async t=>{
  const {lib}=await jsonLibrary(t,2)
  const app=await serve(lib)
  t.after(()=>app.close())
  const {url}=app
  const link=new URL(app.openUrl())
  assert.equal(link.origin,url)
  assert.equal(link.pathname+link.search,'/')
  assert.match(link.hash,/^#open=[A-Za-z0-9_-]{24}$/)
  const invite=link.hash.slice('#open='.length)
  const headers={'Content-Type':'application/json',Origin:url,'X-Reorg':'1'}
  const post=(action,data={},overrides={})=>fetch(url+'/api/'+action,
    {method:'POST',headers:{...headers,...overrides},body:JSON.stringify(data)})
  const get=await fetch(url)
  assert.match(get.headers.get('Content-Security-Policy'),/frame-ancestors 'none'/)
  assert.equal(get.headers.get('Access-Control-Allow-Origin'),null)
  assert.equal((await fetch(url+'/api/state')).status,404)
  assert.equal((await fetch(url+'/assets/../data.json')).status,404)
  for(const host of ['localhost','unrelated.invalid:123','127.0.0.1:0']){
    const status=await new Promise((resolve,reject)=>{
      request(url,{headers:{host}},res=>{res.resume();resolve(res.statusCode)}).on('error',reject).end()
    })
    assert.equal(status,403)
  }
  for(const override of [{Origin:''},{Origin:'null'},{Origin:'https://unrelated.invalid'},{'X-Reorg':''},
    {'Content-Type':'text/plain'},{'Sec-Fetch-Site':'cross-site'}])
    assert.equal((await post('session',{invite},override)).status,403)
  assert.equal((await post('state')).status,401)
  const session=await (await post('session',{invite})).json()
  assert.ok(session.token)
  assert.equal((await post('session',{invite})).status,403)
  const auth={Authorization:'Bearer '+session.token}
  const state=await post('state',{},auth)
  assert.equal(state.status,200)
  assert.equal(state.headers.get('Cache-Control'),'no-store')
  assert.doesNotMatch(await state.text(),/data.json|\.org|\/tmp\//)
  assert.equal((await post('reload',{serial:1,generation:0,file:'../x'},auth)).status,400)
  assert.equal((await post('view',{entry:'../x',generation:0,serial:2},auth)).status,400)
  assert.equal((await post('state',{x:'X'.repeat(4096)},auth)).status,400)
  await result(app.coordinator,-1,1)
  const draft={id:lib.templates[0].id,version:1,text:lib.templates[0].text}
  assert.equal((await post("view",{serial:2,generation:1,draft:{...draft,file:"a"}},auth)).status,400)
  assert.equal((await post("templates",{action:"save",id:draft.id,name:"a",revision:"",file:"a"},auth)).status,400)
  assert.equal((await post("view",{serial:2,generation:1,draft:{...draft,text:" ".repeat((1<<20)+1)}},auth)).status,400)
  const ticket=await (await post('view',{entry:0,serial:2,generation:1},auth)).json()
  assert.equal((await post('wait',ticket,auth)).status,200)
  const fresh=await (await post('session',invitation(app))).json()
  assert.equal((await post('state',{},auth)).status,401)
  assert.equal((await post('result',ticket,{Authorization:'Bearer '+fresh.token})).status,400)
  assert.equal(app.coordinator.metrics.loads,1)
})

test('launch links expire, replace unused links and limit failed attempts',async t=>{
  const {lib}=await jsonLibrary(t,2)
  const app=await serve(lib)
  t.after(()=>app.close())
  const open=async data=>(await fetch(app.url+'/api/session',{method:'POST',
    headers:{'Content-Type':'application/json',Origin:app.url,'X-Reorg':'1'},body:JSON.stringify(data)})).status
  const first=invitation(app)
  const next=invitation(app)
  assert.equal(await open(first),403)
  assert.equal(await open(next),200)
  const locked=invitation(app)
  for(let i=0;i<5;i++) assert.equal(await open({invite:'invalid'}),403)
  assert.equal(await open(locked),403)
  let now=Date.now()
  t.mock.method(Date,'now',()=>now)
  const expired=invitation(app)
  now+=120000
  assert.equal(await open(expired),403)
  assert.equal(await open(invitation(app)),200)
})

test('a cancelled or failed reload cannot replace a retained generation or redirect its paths',async t=>{
  const {lib,data,dir,write}=await jsonLibrary(t,10)
  const host=new Coordinator(lib)
  t.after(()=>host.close())
  await result(host,-1,1)
  const initial=await result(host,0,2)
  host.cancel('reload',3)
  assert.throws(()=>host.start('reload',3,1),/Superseded/)
  const slow=host.start('reload',4,1)
  host.cancel('reload',4)
  assert.equal((await host.wait(slow.job)).state,'cancelled')
  writeFileSync(data,'{"broken":')
  await assert.rejects(result(host,-1,5),/JSON/)
  write(11)
  const other=join(dir,'new.json')
  renameSync(data,other)
  symlinkSync(other,data)
  await assert.rejects(result(host,-1,6),/path changed/)
  assert.deepEqual(await result(host,0,7),initial)
  assert.equal(host.metrics.projections,1)
  assert.equal(host.state.generation,1)
  renameSync(other,data)
  await result(host,-1,8)
  assert.equal(host.cancel('reload',8).generation,2)
  assert.equal(host.state.sources[0].count,11)
  assert.notDeepEqual(await result(host,0,9),initial)
  assert.throws(()=>host.start('view',10,1,0),/generation changed/)
})

test('newest job wins, including out-of-order starts, cancellation and exact LRU hits',async t=>{
  const {lib}=await jsonLibrary(t,1000)
  const host=new Coordinator(lib)
  t.after(()=>host.close())
  await result(host,-1,1)
  const a=host.start('view',2,1,0)
  const b=host.start('view',3,1,1)
  const c=host.start('view',4,1,0)
  assert.throws(()=>host.start('view',3,1,1),/Superseded/)
  host.cancel('view',2)
  for(const old of [a,b]){
    assert.equal((await host.wait(old.job)).state,'cancelled')
    assert.throws(()=>host.result(old.job),/Expired/)
  }
  assert.equal((await host.wait(c.job)).state,'ready')
  assert.equal(host.metrics.projections,2)
  const initial=host.result(c.job)
  await result(host,1,5)
  assert.deepEqual(await result(host,0,6),initial)
  await result(host,2,7)
  await result(host,1,8)
  assert.equal(host.metrics.projections,5)
  assert.equal(host.metrics.hits,1)
  host.cancel('view',9)
  assert.throws(()=>host.start('view',9,1,0),/Superseded/)
  assert.equal(host.metrics.loads,1)
})

test('a projection timeout recovers from retained Org data without another batch',async t=>{
  const lib=await demoLibrary(t)
  const host=new Coordinator(lib,0)
  t.after(()=>host.close())
  await result(host,-1,1)
  await assert.rejects(result(host,0,2),/timed out/)
  host.timeout=15_000
  const bytes=await result(host,0,3)
  assert.equal(JSON.parse(new TextDecoder().decode(bytes)).occurrences,25)
  assert.equal(host.metrics.loads,1)
})
