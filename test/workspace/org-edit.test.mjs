import {execFileSync} from "node:child_process"
import assert from 'node:assert/strict'
import test from 'node:test'
import {writeFileSync,readFileSync,linkSync,symlinkSync,renameSync,chmodSync,statSync,readdirSync,unlinkSync} from 'node:fs'
import {join} from 'node:path'
import {directory,result} from './fixtures.mjs'
import {library} from '../../dist/workspace/config.js'
import {Coordinator} from '../../dist/workspace/coordinator.js'
import {fields,renderFields,verifyFields} from '../../dist/workspace/entry-fields.js'
import {writeOrg} from '../../dist/workspace/write-org.js'
import {template,r} from '../helpers.mjs'

const todo='#+TODO: NEXT WAIT | DONE\r\n'
const prefix='\ufeff'+todo+'* Plan :parent:\r\n:PROPERTIES:\n:AREA: East\r\n:END:\n'
const task='** NEXT [#B] Same 🌲 :red:blue:\r\nSCHEDULED: <2026-02-12 Thu 09:00 ++1w -2d> DEADLINE: <2026-02-20 Fri>\n:PROPERTIES:\n:ID: aaa\n:Data: α\r\n:END:\r\nbody one\r\n:LOGBOOK:\r\n:END:\nbody two\n'
const other='** Sibling'
const target=todo+'* Same 🌲\n:PROPERTIES:\n:ID: aaa\n:END:\n'
async function fixture(t,a=prefix+task+other,b=target){
  const dir=directory(t),path=f=>join(dir,f)
  const put=(file,x)=>writeFileSync(path(file),x)
  const read=(f='a.org')=>readFileSync(path(f),'utf8')
  put('a.org',a)
  put('b.org',b)
  put('ro.org','* Same 🌲\n')
  put('tree.reorg','(view test (from ["a" "b" "ro"]) (format .title))')
  put('slots.reorg','(view slots (use org as o) (from ["a"]) (expand slot (o/agenda-slots record)) (group date slot.day) (format slot.day))')
  put('flat.json',JSON.stringify(template({format:r('title')},['a','b'])))
  const manifest={name:'Test',org:{a:{file:'a.org',editable:true,settings:{inheritProperties:true}},
    b:{file:'b.org',editable:true},ro:'ro.org'},templates:['tree.reorg','slots.reorg','flat.json'].map(file=>({name:file,file}))}
  put('workspace.json',JSON.stringify(manifest))
  const lib=await library(path('workspace.json'))
  const host=new Coordinator(lib)
  t.after(()=>host.close())
  let serial=1
  const reload=()=>result(host,-1,serial++)
  await reload()
  const generation=()=>host.state.generation
  async function view(index=0){
    const {job}=host.start('view',serial++,generation(),index)
    let status
    do status=await host.wait(job)
    while(status.state==='pending')
    assert.equal(status.state,'ready',status.message)
    const {rows}=JSON.parse(Buffer.from(host.result(job)).toString())
    const pick=row=>({base:job,row,key:rows[row][0]})
    const open=row=>host.openEntry(generation(),pick(row))
    return {rows,open,pick}
  }
  const history=(direction='undo')=>host.orgHistory(generation(),direction)
  const create=(alias='a')=>host.openEntry(generation(),alias)
  return {host,path,put,read,view,lib,history,create,reload,generation,manifest}
}
function change({token,generation},op){return {token,generation,op}}
function edit(e,text){return change(e,{kind:'update',text})}
function to(e,alias,where='end',idx){
  const file=e.files.find(f=>f.alias===alias)
  return {alias,where,revision:file.revision,anchor:idx===undefined?undefined:file.choices[idx].id}
}
test('qualified occurrences reject headers, stale views, tampered keys and unauthorized files',async t=>{
  const {host,view,create,read}=await fixture(t)
  const {rows,pick,open}=await view(1)
  assert.equal(rows.length,4)
  assert.equal(rows[0][4]?.editable,undefined)
  await assert.rejects(open(0),/editable/)
  await assert.rejects(host.openEntry(1,{...pick(1),key:rows[3][0]}),/editable/)
  const one=await open(1),two=await open(3)
  assert.equal(one.form.text,task)
  assert.deepEqual(one.ref,two.ref)
  assert.notEqual(one.token,two.token)
  await assert.rejects(host.saveEntry(edit(one,task+'Oops\n')),/expired/)
  await assert.rejects(create('ro'),/authorized/)
  await assert.rejects(create('../anything'),/authorized/)
  const tree=await view()
  assert.deepEqual(tree.rows.map(r=>!!r[4]?.editable),[true,true,true,true,false])
  await assert.rejects(open(1),/editable/)
  await assert.rejects(tree.open(4),/editable/)
  const e=await tree.open(3)
  assert.equal(e.ref.alias,'b')
  assert.equal(e.ref.id,one.ref.id)
  const json=await view(2)
  assert.equal((await json.open(1)).ref.key,one.ref.key)
  assert.equal(read(),prefix+task+other)
  assert.equal(read('b.org'),target)
})

test('structured splices, inheritance, repeaters, multiple body parts and exact byte undo/redo',async t=>{
  const {view,host,read,path,history}=await fixture(t)
  const e=await (await view()).open(1)
  const f=e.form,v=fields(f)
  assert.deepEqual(f.inheritedTags,['parent'])
  assert.equal(f.inherited.AREA,'East')
  assert.deepEqual(v.bodies,['body one','body two'])
  assert.equal(v.priority,'B')
  assert.deepEqual(f.todos,['NEXT','WAIT','DONE'])
  assert.equal(renderFields(f,v),task)
  Object.assign(v,{todo:'WAIT',title:'Changed 🐳',priority:'A',tags:'red green',
    scheduled:'2026-02-14',deadline:'2026-02-21',bodies:['body one!','new two']})
  v.properties[1].value='β'
  v.properties.push({name:'SIZE',value:'2',remove:false})
  const text=renderFields(f,v)
  assert.equal(text,task.replace('NEXT [#B] Same 🌲 :red:blue:', 'WAIT [#A] Changed 🐳 :red:green:')
    .replace('12 Thu','14 Sat').replace('20 Fri','21 Sat').replace('α\r\n','β\r\n:SIZE: 2\r\n')
    .replace('body one','body one!').replace('body two','new two'))
  const request=edit(e,text)
  const checked=await host.checkEntry(request)
  verifyFields(v,checked)
  assert.equal(read(),prefix+task+other)
  chmodSync(path('a.org'),0o640)
  await host.saveEntry(request)
  assert.equal(statSync(path('a.org')).mode&0o777,0o640)
  assert.equal(read(),prefix+text+other)
  assert.equal(read('b.org'),target)
  await assert.rejects(host.saveEntry(request),/expired/)
  assert.equal((await view(2)).rows[1][3],'Changed 🐳')
  await history()
  assert.equal(read(),prefix+task+other)
  await history('redo')
  assert.equal(read(),prefix+text+other)
  const again=await (await view()).open(1)
  const reduced=fields(again.form)
  reduced.properties[1].remove=true
  Object.assign(reduced,{todo:'',priority:'',scheduled:'',deadline:'',tags:''})
  const cleaned=renderFields(again.form,reduced)
  assert.equal(cleaned,text.replace(' WAIT [#A]','').replace(' :red:green:','').replace(/SCHEDULED: .*\n/,'').replace(':Data: β\r\n',''))
  verifyFields(reduced,await host.checkEntry(edit(again,cleaned)))
})

test('source edits must retain direct boundaries, level, ID and unambiguous visual intent',async t=>{
  const {view,host,read}=await fixture(t)
  const e=await (await view()).open(1)
  for(const text of [task.replace('** ','* '),task+'*** Sneaky child\n',task.replace('aaa','different'),'',task+'\ud800']){
    await assert.rejects(host.saveEntry(edit(e,text)),/level|one entry|IDs|UTF-8/)
    assert.equal(read(),prefix+task+other)
  }
  const sibling=await (await view()).open(2)
  const v=fields(sibling.form)
  v.title='DONE Later'
  const parsed=await host.checkEntry(edit(sibling,renderFields(sibling.form,v)))
  assert.throws(()=>verifyFields(v,parsed),/differently/)
  const all=fields(sibling.form)
  Object.assign(all,{todo:'NEXT',priority:'C',tags:'blue',scheduled:'2026-03-01',deadline:'2026-03-02',bodies:['Test']})
  all.properties.push({name:'OWNER',value:'Kim',remove:false})
  const added=renderFields(sibling.form,all)
  verifyFields(all,await host.checkEntry(edit(sibling,added)))
  assert.equal(read(),prefix+task+other)
})

test('new file content, sibling placements, move descendants, delete subtree and byte-accurate history',async t=>{
  const a=todo+'* First\r\n** Sub\n*** NEXT Leaf\n* End'
  const {host,view,read,create,history}=await fixture(t,a,'')
  const e=await create('b')
  const newTask='* NEXT Target'
  await host.saveEntry(change(e,{kind:'create',to:to(e,'b'),text:newTask}))
  assert.equal(read('b.org'),newTask)
  const top=await (await view()).open(0)
  assert.equal(top.children,2)
  const move=dest=>host.saveEntry(change(top,{kind:'move',to:dest}))
  await assert.rejects(move(to(top,'a','child',1)),/own subtree/)
  await assert.rejects(move({...to(top,'a'),revision:'stale'}),/Destination changed/)
  await assert.rejects(move({...to(top,'a'),alias:'ro'}),/authorized/)
  await assert.rejects(move(to(top,'b','child',0)),/TODO keywords/)
  assert.equal(read(),a)
  await history()
  assert.equal(read('b.org'),'')
  const n=await create('b')
  await host.saveEntry(change(n,{kind:'create',to:to(n,'b'),text:'* Target\n'+todo}))
  await assert.rejects(history('redo'),/No saved/)
  const src=await (await view()).open(0)
  await host.saveEntry(change(src,{kind:'move',to:to(src,'b','child',0)}))
  const moved='* Target\n'+todo+'** First\r\n*** Sub\n**** NEXT Leaf\n'
  assert.equal(read(),todo+'* End')
  assert.equal(read('b.org'),moved)
  const sub=await (await view()).open(2)
  await host.saveEntry(change(sub,{kind:'delete'}))
  assert.equal(read('b.org'),'* Target\n'+todo)
  await history()
  assert.equal(read('b.org'),moved)
  await history()
  assert.equal(read(),a)
  assert.equal(read('b.org'),'* Target\n'+todo)
  const last=await (await view()).open(3)
  await host.saveEntry(change(last,{kind:'move',to:to(last,'a','before',0)}))
  assert.equal(read(),todo+'* End\r\n* First\r\n** Sub\n*** NEXT Leaf\n')
  const after=await create()
  await host.saveEntry(change(after,{kind:'create',text:'* Added',to:to(after,'a','after',2)}))
  assert.equal(read(),todo+'* End\r\n* First\r\n** Sub\n*** NEXT Leaf\n** Added')
})

test('stale source, destination, history and a locked target never cause partial installation',async t=>{
  const a='* Entry\n',b='* Elsewhere\n'
  const {host,view,read,put,path,history,reload}=await fixture(t,a,b)
  const e=await (await view()).open(0)
  const move=change(e,{kind:'move',to:to(e,'b')})
  put('b.org',b+'External\n')
  await assert.rejects(host.saveEntry(move),/changed/)
  assert.equal(read(),a)
  assert.equal(read('b.org'),b+'External\n')
  put('b.org',b)
  put('.#a.org','editor')
  await assert.rejects(host.saveEntry(move),/locked/)
  assert.equal(read('b.org'),b)
  unlinkSync(path('.#a.org'))
  put('a.org',a+'Concurrent')
  await assert.rejects(host.checkEntry(edit(e,a+'draft')),/changed/)
  await assert.rejects(host.saveEntry(move),/changed/)
  assert.equal(read(),a+'Concurrent')
  assert.equal(read('b.org'),b)
  await reload()
  const fresh=await (await view()).open(0)
  const write=host.saveEntry(edit(fresh,a+'now'))
  await assert.rejects(host.saveEntry(edit(fresh,a+'race')),/busy/)
  await write
  put('a.org',a+'late')
  await assert.rejects(history(),/changed/)
  assert.equal(read(),a+'late')
  await reload()
  await assert.rejects(history(),/No saved/)
})

test('duplicate destination IDs and revoked session prevent writes',async t=>{
  const {host,view,read}=await fixture(t)
  const e=await (await view()).open(1)
  await assert.rejects(host.saveEntry(change(e,{kind:'move',to:to(e,'b')})),/Duplicate local Org ID/)
  const pending=host.saveEntry(change(e,{kind:'delete'}))
  host.disconnect()
  await assert.rejects(pending,/changed|expired/)
  assert.equal(read(),prefix+task+other)
  assert.equal(read('b.org'),target)
})

test('manifest authorization, path pinning and last-moment writer checks',async t=>{
  const {path,put,read,lib,manifest}=await fixture(t)
  function config(spec){
    put('workspace.json',JSON.stringify({...manifest,org:{...manifest.org,new:spec}}))
    return library(path('workspace.json'))
  }
  await assert.rejects(config('a.org'),/one alias/)
  await assert.rejects(config({file:'ro.org',editable:'yes'}),/boolean/)
  symlinkSync('ro.org',path('linked.org'))
  await assert.rejects(config({file:'linked.org',editable:true}),/direct/)
  const before=Buffer.from(read())
  const change={alias:'a',before,after:Buffer.from('* replacement\n')}
  function attempt(item=change){writeOrg(lib.inputs,[item])}
  assert.throws(()=>attempt({...change,alias:'ro'}),/authorized/)
  linkSync(path('a.org'),path('link.org'))
  assert.throws(()=>attempt(),/Conflict/)
  unlinkSync(path('link.org'))
  put('a.org','* Updated concurrently')
  assert.throws(()=>attempt(),/Conflict/)
  assert.equal(read(),'* Updated concurrently')
  renameSync(path('a.org'),path('renamed.org'))
  symlinkSync('ro.org',path('a.org'))
  assert.throws(()=>attempt(),/failed|changed/)
  assert.equal(read('ro.org'),'* Same 🌲\n')
  assert.deepEqual(readdirSync(path('.')).filter(f=>f.startsWith('.reorg-')),[])
})

test('moving between workflows cannot silently mark a task complete',async t=>{
  const a=todo+'* WAIT Ship\n',b='#+TODO: NEXT | WAIT DONE\n'
  const {view,host,read}=await fixture(t,a,b)
  const e=await (await view()).open(0)
  await assert.rejects(host.saveEntry(change(e,{kind:'move',to:to(e,'b')})),/TODO keywords/)
  assert.equal(read(),a)
  assert.equal(read('b.org'),b)
})

test('repeated planning is source-only, and empty local property values remain editable',async t=>{
  const a='* Task\nDEADLINE: <2026-01-01 Thu> DEADLINE: <2026-01-02 Fri>\n:PROPERTIES:\n:foo:\n:END:\n# marker\n'
  const {view,host,read}=await fixture(t,a)
  const e=await (await view()).open(0)
  assert.equal(e.form.ambiguous,true)
  assert.equal(e.form.line,1)
  const v=fields(e.form)
  assert.throws(()=>renderFields(e.form,{...v,deadline:'2026-01-05'}),/Ambiguous/)
  v.properties[0].value='green'
  const text=renderFields(e.form,v)
  assert.equal(text,a.replace(':foo:',':foo: green'))
  verifyFields(v,await host.checkEntry(edit(e,text)))
  assert.equal(read(),a)
})

test('atomic exchange rolls back or retains recovery files under adversarial interleavings',t=>{
  for(const race of ['second-failed','replace','inline','rollback-blocked','late-inode'])
    execFileSync('/usr/bin/python3',['-I','-S','test/workspace/atomic-org.py',directory(t),race])
})

test('title insertion preserves native tokens on untitled headings',async t=>{
  const a='* TODO :abc:\n* DONE\n* :def:\n* [#B]\n'
  const {view,host}=await fixture(t,a)
  const {open}=await view()
  for(const [i,expected] of ['* TODO Replace :abc:\n','* DONE Replace\n','* Replace :def:\n','* [#B] Replace\n'].entries()){
    const e=await open(i)
    const v=fields(e.form)
    assert.equal(v.title,'')
    v.title='Replace'
    const next=renderFields(e.form,v)
    assert.equal(next,expected)
    verifyFields(v,await host.checkEntry(edit(e,next)))
  }
})

test('paired endpoint rejects client paths, projected fields and arbitrary references',async t=>{
  const {lib,read}=await fixture(t)
  const {serve}=await import('../../dist/workspace/server.js')
  const app=await serve(lib)
  t.after(()=>app.close())
  const headers={'Content-Type':'application/json',Origin:app.url,'X-Reorg':'1'}
  const post=(action,data)=>fetch(app.url+'/api/'+action,{method:'POST',headers,body:JSON.stringify(data)})
  assert.equal((await post('org/save',{})).status,401)
  const session=await (await post('pair',{code:app.pair()})).json()
  headers.Authorization='Bearer '+session.token
  await result(app.coordinator,-1,1)
  const context={generation:1,alias:'a'}
  assert.equal((await post('org/open',{...context,file:'b.org'})).status,400)
  assert.equal((await post('org/open',{...context,alias:'ro'})).status,400)
  const e=await (await post('org/open',context)).json()
  const request=change(e,{kind:'create',to:to(e,'a'),text:'* New\n'})
  for(const data of [{...request,ref:{alias:'b'}},{...request,token:'bad'},
    edit(e,'* Substitute'),change(e,{...request.op,field:'slot.day'}),
    change(e,{...request.op,to:{...request.op.to,path:'ro.org'}})]){
    assert.equal((await post('org/save',data)).status,400)
  }
  assert.equal(read(),prefix+task+other)
})
