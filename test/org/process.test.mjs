import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { project } from '../../dist/index.js'
import { read, path, json, errorCode, samples } from './support.mjs'
import { bad, expand, leaves, lines, r, template } from '../helpers.mjs'

function workspace(t) {
  const dir=mkdtempSync(join(tmpdir(),'reorg-proc-'))
  t.after(()=>rmSync(dir,{recursive:true}))
  return dir
}
function executable(dir,code) {
  const file=join(dir,'worker.cjs')
  writeFileSync(file,'#!'+process.execPath+'\n'+code,{mode:0o700})
  return file
}

test('one isolated batch for multiple files and many template evaluations',async t=>{
  const dir=workspace(t), calls=join(dir,'calls')
  const emacs=executable(dir,`
    const fs=require('node:fs')
    fs.appendFileSync(${JSON.stringify(calls)},JSON.stringify({args:process.argv.slice(2),env:process.env,cwd:process.cwd()})+'\\n')
    const child=require('node:child_process').spawnSync(${JSON.stringify(process.env.EMACS??'emacs')},process.argv.slice(2),{stdio:'inherit'})
    process.exit(child.status??1)
  `)
  const {snapshots}=await read({a:path('a.org'),b:path('b.org'),notes:path('dates.org'),again:path('a.org')},{emacs})
  const copied=structuredClone(snapshots)
  assert.equal(copied.a,copied.again)
  assert.notEqual(copied.a,snapshots.a)
  const reviews=json('reviews.json')
  const expected=project(snapshots,reviews)
  assert.deepEqual(lines(expected.tree),[['blue','A','B'],['red','A','B'],['Open','Review','Review']])
  for (const sources of [snapshots,copied,snapshots,copied]) {
    assert.deepEqual(lines(project(sources,json('list.json')).tree),['a · Review','b · Review'])
    assert.deepEqual(project(sources,reviews),expected)
  }
  const hidden=structuredClone(reviews)
  hidden.root.children[0].group.show=false
  const {tree}=project(copied,hidden)
  assert.deepEqual(lines(tree),['A','B','A','B',['Open','Review','Review']])
  const rows=leaves(tree)
  assert.deepEqual(rows.map(row=>row.id),leaves(expected.tree).map(row=>row.id))
  assert.deepEqual(rows.slice(0,4).map(row=>row.groups.tags.key),['blue','blue','red','red'])
  assert.deepEqual(rows.slice(-2).map(row=>row.record[1]),[snapshots.a.key,snapshots.b.key])
  bad(()=>project(copied,{...reviews,from:['missing']}),'SOURCE',{path:['from']})
  assert.deepEqual(copied,snapshots)
  const call=JSON.parse(readFileSync(calls,'utf8'))
  assert.deepEqual(call.args.slice(0,3),['-Q','--batch','-l'])
  assert.equal(call.args.length,4)
  assert.equal(call.env.HOME,call.cwd)
  assert.equal(call.env.TZ,'UTC')
  assert.equal(call.env.EMACSLOADPATH,undefined)
  assert.throws(()=>readdirSync(call.cwd),{code:'ENOENT'})
})

test('a retained batch owns its bytes across failed, cancelled and successful rereads',async t=>{
  const file=join(workspace(t),'temporary.org')
  const input='\uFEFF#+TITLE: α😀\r\n* Review :red:blue:\r\n:PROPERTIES:\r\n:ID: A\r\n:END:\n'+
    ':LOGBOOK:\n:END:\n** Child\n<2025-01-04 Sat 17:00> <2025-01-04 Sat 17:00>'
  writeFileSync(file,input)
  const first=await read({main:file})
  const snap=first.snapshots.main
  const [parent,child]=snap.records
  const preamble=first.metadata[snap.key].preamble.text
  const get=(row,target=[])=>first.lookup(['org',snap.key,row.id],snap.revision,target)
  assert.equal(parent.fields.drawers.length,2)
  const entries=snap.records.map(row=>get(row).slices[0].toString()).join('')
  assert.equal(preamble+entries.replaceAll('\r\n','\n'),input.slice(1).replaceAll('\r\n','\n'))
  const time=['events',1,'tokens',0,'time']
  const offset=Buffer.byteLength(input.slice(0,input.lastIndexOf('17:00')))
  assert.deepEqual(get(child,time).origin.spans,[[offset,offset+5]])
  const tags=template({steps:[expand('tag',r('localTags'))]})
  const [old]=leaves(project(first.snapshots,tags).tree)

  const replacement=input.replace('red:blue','blue:red').replace('17:00> <','09:00> <')
  writeFileSync(file,replacement)
  await assert.rejects(read({main:file,other:join(file,'absent')}),errorCode('SOURCE'))
  await assert.rejects(read({main:file},{signal:AbortSignal.abort()}),errorCode('CANCELLED'))
  const second=await read({main:file})
  const [current]=leaves(project(second.snapshots,tags).tree)
  assert.deepEqual(old.record,current.record)
  assert.notEqual(old.revision,current.revision)
  assert.deepEqual([old.bindings.tag,current.bindings.tag],['red','blue'])
  assert.equal(second.lookup(old.record,old.revision,['localTags',0]).status,'stale')
  assert.equal(second.lookup(['org',snap.key,child.id],snap.revision,time).status,'stale')
  assert.equal(get(parent,['localTags',0]).slices[0].toString(),'red')
  assert.equal(get(child,['events',0,'tokens',0,'time']).slices[0].toString(),'17:00')
  assert.equal(readFileSync(file,'utf8'),replacement)
})

test('inert file directives, code and local variables, guarded setup and no writes',async t=>{
  const dir=workspace(t)
  const sentinel=join(dir,'unexpected')
  const local='(write-region "executed" nil "' + sentinel + '")'
  const sources=samples(t,{
    evil:['#+STARTUP: showall', '#+BIND: org-use-tag-inheritance nil', '#+INCLUDE: "'+sentinel+'"',
      '* Safe :tag:', '#+begin_src emacs-lisp',local,'#+end_src', '<%%'+local+'>',
      '** Child', '# Local Variables:', '# eval: '+local, '# End:'].join('\n'),
    plain:'* Another\n', setup:'#+sEtUpFiLe: '+sentinel+'\n* Not read\n'
  })
  const {snapshots}=await read({a:sources.evil,b:sources.plain})
  assert.deepEqual(snapshots.a.records[1].fields.tags,['tag'])
  assert.equal(snapshots.a.records[0].fields.events[0].form,'diary')
  await assert.rejects(read({a:sources.plain,b:sources.setup}),e=>{
    errorCode('EXTERNAL_SETUP')(e)
    assert.deepEqual(e.diagnostic.span,[0,12])
    return true
  })
  assert.deepEqual(readdirSync(dir),[])
})

test('strict settings, input, transport and process limits',async t=>{
  const dir=workspace(t)
  const main=path('dates.org')
  for (const settings of [{eval:true},{inheritTags:'.*'},{todoSequences:[{open:['A'],done:['A']}]},
    {logDrawer:'bad\nname'},{priorities:['C','B','A']}])
    await assert.rejects(read({main:{file:main,settings}}),errorCode('SETTINGS'))
  await assert.rejects(read({main:dir}),errorCode('SOURCE'))
  await assert.rejects(read({main},{maxInputBytes:424}),errorCode('INPUT_LIMIT'))
  await assert.rejects(read({main},{maxReplyBytes:8}),errorCode('REPLY_LIMIT'))
  await assert.rejects(read({main},{maxSlots:-1}),errorCode('LIMIT'))
  await assert.rejects(read({main},{emacs:join(dir,'missing')}),errorCode('BACKEND'))
  await assert.rejects(read({main},{emacs:executable(dir,'process.exit(9)')}),errorCode('BACKEND'))
  const emacs=executable(dir,'setTimeout(()=>{},30000)')
  await assert.rejects(read({main},{emacs,timeoutMs:100}),errorCode('TIMEOUT'))
  await assert.rejects(read({main},{emacs,signal:AbortSignal.timeout(80)}),errorCode('CANCELLED'))
  await assert.rejects(read({main},{signal:AbortSignal.abort()}),errorCode('CANCELLED'))
})

test('untrusted replies cannot supply partial, reordered or inconsistent sources',async t=>{
  const dir=workspace(t)
  for(const change of [
    "reply.v=9", "reply.id='other'", "reply.sources.pop()", "reply.sources.reverse()",
    "reply.sources[0].headings[0].parentIndex=0",
    "reply.sources[0].headings[0].fields.title='lie'",
    "reply.sources[1].headings[0].origins[0].ranges=[[0,999999]]",
    "reply.sources[1].headings[0].origins[0].ranges=[[0,1.5]]",
    "require('node:fs').writeSync(1,'stray')","require('node:fs').writeSync(1,'{\\n');process.exit(0)",
    "require('node:fs').writeSync(1,JSON.stringify(reply).replace('{','{\\\"v\\\":1,')+'\\n');process.exit(0)"
  ]) {
    const emacs=executable(dir,`
      const input=require('node:fs').readFileSync(0)
      const p=require('node:child_process').spawnSync(${JSON.stringify(process.env.EMACS??'emacs')},process.argv.slice(2),{input})
      const reply=JSON.parse(p.stdout)
      ${change}
      require('node:fs').writeSync(1,JSON.stringify(reply)+'\\n')
    `)
    await assert.rejects(read({a:path('a.org'),b:path('b.org')},{emacs}),errorCode('PROTOCOL'))
  }
})

test('reply locators keep deep JSON structure through projection',async t=>{
  const dir=workspace(t), nested=[null,false,[],{},{items:[1,'α😀']}]
  const emacs=executable(dir,`
    const input=require('node:fs').readFileSync(0)
    const p=require('node:child_process').spawnSync(${JSON.stringify(process.env.EMACS??'emacs')},process.argv.slice(2),{input})
    const reply=JSON.parse(p.stdout)
    const origin=reply.sources[0].headings[0].origins.find(o=>o.path[0]==='tags')
    origin.locator.nested=${JSON.stringify(nested)}
    require('node:fs').writeSync(1,JSON.stringify(reply)+'\\n')
  `)
  const {snapshots}=await read({a:path('a.org'),b:path('b.org')},{emacs})
  const result=project(snapshots,json('reviews.json'))
  const red=result.tree[0].children.find(x=>x.key==='red')
  assert.deepEqual(red.children[0].history[0].origin.locator.nested,nested)
})
