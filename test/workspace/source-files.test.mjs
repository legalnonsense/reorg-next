import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {writeFileSync,mkdirSync,symlinkSync} from 'node:fs'
import {library,openLibrary} from '../../dist/workspace/config.js'
import {fromArgs} from '../../dist/workspace/cli.js'
import {Coordinator} from '../../dist/workspace/coordinator.js'
import {compileReorg,projectReorg} from '../../dist/language/index.js'
import {record,snapshot,lines} from '../helpers.mjs'
import {directory,result} from './fixtures.mjs'

async function workspace(t,path,allow=[]){
  const lib=typeof path==='string'?await library(path,allow):path
  const host=new Coordinator(lib)
  t.after(()=>host.close())
  let serial=0
  const reload=()=>result(host,-1,++serial)
  await reload()
  const run=async text=>{
    const draft=text?{id:'test',version:1,format:'reorg',text}:undefined
    const {job}=host.start('view',++serial,host.state.generation,0,draft)
    let status
    do status=await host.wait(job)
    while(status.state==='pending')
    if(status.state!=='ready')throw Error(status.message??status.state)
    const table=JSON.parse(new TextDecoder().decode(host.result(job)))
    return table.rows.map(r=>r[3])
  }
  return {run,reload,host}
}

test('standalone outline selects read-only files, expands globs in order and reloads',async t=>{
  const dir=directory(t),path=join(dir,'calendar.reorg')
  mkdirSync(join(dir,'work'))
  mkdirSync(join(dir,'work','nested'))
  writeFileSync(join(dir,'work','a.org'),'* TODO A\n')
  writeFileSync(join(dir,'work','b.org'),'* TODO B\n')
  writeFileSync(join(dir,'work','nested','a.org'),'* TODO Deep\n')
  writeFileSync(join(dir,'outside.org'),'* Other\n')
  writeFileSync(path,`sources work = org("work/**/*.org","work/a.org")
view "Work" {
  from work
  where .isOpen
  format .title
}`)
  const {run,host,reload}=await workspace(t,path)
  assert.deepEqual(await run(),['A','B','Deep'])
  assert.equal(host.state.sources.length,3)
  assert.ok(host.state.sources.every(s=>!s.editable))
  writeFileSync(join(dir,'work','a.org'),'* TODO Changed\n')
  assert.deepEqual(await run('view X {from org("work/**/*.org","work/a.org") format .title}'),['A','B','Deep'])
  await reload()
  assert.deepEqual(await run(),['Changed','B','Deep'])
  assert.deepEqual(await run('view X {from org("work/") format .title}'),['Changed','B'])
  assert.deepEqual(await run(`view X {
    sources files = org("work/b.org")
    from files
    format .title
    section "Inherited" {}
    section "Replaced" { from org("outside.org") }
    section "Added" { append org("work/a.org") }
  }`),['Inherited','B','Replaced','Other','Added','B','Changed'])
})

test('registered files, JSON snapshots, approved directories and denied paths',async t=>{
  const dir=directory(t)
  mkdirSync(join(dir,'allowed'))
  writeFileSync(join(dir,'hidden.org'),'* Hidden\n')
  writeFileSync(join(dir,'a.org'),'* A\n')
  writeFileSync(join(dir,'allowed','c.org'),'* C\n')
  symlinkSync(join(dir,'hidden.org'),join(dir,'allowed','link.org'))
  writeFileSync(join(dir,'items.json'),JSON.stringify({items:snapshot([record(1,{title:'B'})])}))
  writeFileSync(join(dir,'allowed','plain.json'),JSON.stringify([{title:'D'},{title:'E'}]))
  const lib=await openLibrary(dir,{name:'Files',sourceRoots:['allowed'],
    collections:{shared:[{adapter:'org',pattern:'a.org'},{adapter:'json',pattern:'allowed/plain.json'}]},
    org:{a:'a.org'},snapshots:['items.json'],templates:[]})
  const {run,host}=await workspace(t,lib)
  const view=selection=>'view Test { from '+selection+' format .title }'
  assert.deepEqual(await run(view('org("a.org"), json("items.json"), org("allowed/*.org")')),['A','B','C'])
  assert.equal(host.state.sources.length,3)
  await assert.rejects(run(view('org("allowed/../hidden.org")')),/authorized/)
  await assert.rejects(run(view('org("allowed/link.org")')),/symbolic/)
  await assert.rejects(run(view('org("allowed/z*.org")')),/matched/)
  assert.deepEqual(await run(view('["a"]')),['A'])
  assert.equal(host.state.sources.length,2)
  assert.deepEqual(await run(view('collection("shared")')),['A','D','E'])
  await assert.rejects(run(view('collection("undefined")')),/Unknown source collection/)
})

test('child from replaces inherited occurrences, append preserves them, selectors are literal',()=>{
  const data={a:snapshot([record(1,{title:'A',tags:['x','y']})],'a'),b:snapshot([record(2,{title:'B',tags:['z']})],'b')}
  const render=body=>lines(projectReorg(data,'view Test { from ["a"] where .@tags !== "x" '+body+' }').tree)
  assert.deepEqual(render('branch {from ["b"] format .@tags} branch {format .@tags}'),['z','y'])
  assert.deepEqual(render('branch {from [] format .title} branch {append ["b"] format .title}'),['A','B'])
  assert.throws(()=>render('branch {from ["b"] append ["a"]}'),/Conflicting/)
  for(const source of ['org(.title)','org(path)','org()','org("")','json("a", dynamic)'])
    assert.throws(()=>compileReorg('view X { from '+source+' }'))
})

test('standalone template only gains outside access through explicit directory grants',async t=>{
  const dir=directory(t),other=directory(t),path=join(dir,'external.reorg')
  writeFileSync(join(other,'input.org'),'* External\n')
  writeFileSync(path,'view X {from org("'+other+'/*.org") format .title}')
  const limited=await workspace(t,path)
  await assert.rejects(limited.run(),/authorized/)
  const permitted=await workspace(t,path,[other])
  assert.deepEqual(await permitted.run(),['External'])
  assert.equal(permitted.host.state.sources[0].editable,false)
})

test('blank start and directory launch never load a JSON launch document',async t=>{
  const dir=directory(t)
  const blank=await fromArgs([])
  assert.equal(blank.inputs.selection.base,process.cwd())
  assert.equal(blank.inputs.org.length,0)
  assert.equal(blank.inputs.snapshots.length,0)
  const content='view "Untitled" { from all format .title ?? String(meta.id) }'
  const file=join(dir,'old.json')
  writeFileSync(file,'{"name":"Old","templates":[],"org":{"bad":"missing.org"}}')
  await assert.rejects(fromArgs([file]),/template or a directory/)
  const empty=await fromArgs([dir])
  assert.deepEqual(empty.templates,[])
  const {run}=await workspace(t,empty)
  assert.deepEqual(await run(content),[])
  writeFileSync(join(dir,'z.reorg'),content)
  writeFileSync(join(dir,'a.reorg'),content)
  writeFileSync(join(dir,'.private.reorg'),content)
  symlinkSync(join(dir,'a.reorg'),join(dir,'link.reorg'))
  writeFileSync(join(dir,'shared.reorg'),'library shared { export const n = 1 }')
  const folder=await fromArgs([dir,'--library','shared=shared.reorg'])
  assert.equal(folder.libraries.shared.text,'library shared { export const n = 1 }')
  assert.deepEqual(folder.templates.map(t=>t.name),['a','z'])
  assert.ok(folder.templates.every(t=>t.format==='reorg'))
  assert.deepEqual(folder.inputs.org,[])
  assert.deepEqual(folder.inputs.snapshots,[])
})

test('only launch options grant editing, capture and named collections',async t=>{
  const dir=directory(t),other=directory(t)
  const path=join(dir,'agenda.reorg')
  writeFileSync(path,'view "Agenda" { from collection("work") format .title }')
  writeFileSync(join(dir,'inbox.org'),'* Inbox\n')
  writeFileSync(join(dir,'other.org'),'* Other\n')
  writeFileSync(join(other,'read.org'),'* Read only\n')
  const lib=await fromArgs([path,'--allow-source',other,'--org','other=other.org',
    '--edit','notes=inbox.org','--external-completion','notes','--inherit','CLIENT,AREA',
    '--capture','task=notes:TODO:parent','--capture','note=notes',
    '--collection','work=org:inbox.org','--collection','work=org:'+other+'/*.org'])
  assert.equal(lib.capture.task.parentId,'parent')
  assert.equal(lib.capture.note.alias,'notes')
  assert.equal(lib.inputs.org.find(s=>s.alias==='notes').externalCompletion,true)
  assert.deepEqual(lib.inputs.selection.settings.inheritProperties,['CLIENT','AREA'])
  const {run,host}=await workspace(t,lib)
  assert.deepEqual(await run(),['Inbox','Read only'])
  assert.deepEqual(host.state.sources.filter(s=>s.editable).map(s=>s.alias),['notes'])
  await assert.rejects(fromArgs([path,'--org','a=inbox.org','--edit','a=other.org']),/Duplicate/)
  await assert.rejects(fromArgs([path,'--org','a=inbox.org','--capture','task=a']),/capture/)
  await assert.rejects(fromArgs([path,'--collection','work=shell:bad']),/Expected/)
})

test('recursive groups can replace or append sources without leaking expansion bindings',()=>{
  const data={
    a:snapshot([record(1,{title:'A',tags:['red','blue']})],'a'),
    b:snapshot([record(2,{title:'B',tags:['green']})],'b')
  }
  const script=`view Test {
    from ["a"]
    format .title
    group .@tags as tag {
      group .@tags {
        from ["b"]
        format tag.key + "/" + .@tags
      }
    }
    group "Together" { append ["b"] }
    group { from [] }
  }`
  assert.deepEqual(lines(projectReorg(data,script).tree),[
    ['red',['green','red/green']],['blue',['green','blue/green']],['Together','A','B']
  ])
})

test('named collections expose ordered choices and reject aliases from outside the selected group',async t=>{
  const dir=directory(t),path=join(dir,'files.reorg')
  for(const alias of ['a','b','other']){
    writeFileSync(join(dir,alias+'.json'),JSON.stringify({[alias]:snapshot([record(1,{name:alias})],alias)}))
  }
  const text='sources files = json("a.json", "b.json")\nsources extra = json("other.json")\nview X { from files }'
  writeFileSync(path,text)
  const {host}=await workspace(t,path)
  let serial=10
  async function render(files){
    const draft={id:'test',version:1,format:'reorg',text,config:{params:files?{files}:{}}}
    const {job}=host.start('view',++serial,host.state.generation,0,draft)
    let status
    do status=await host.wait(job)
    while(status.state==='pending')
    if(status.state!=='ready')throw Error(status.message??status.state)
    return JSON.parse(new TextDecoder().decode(host.result(job)))
  }
  const first=await render()
  assert.deepEqual(first.native.inputs.map(i=>[i.name,i.choices]),[['files',['a','b']],['extra',['other']]])
  assert.deepEqual(first.rows.map(r=>r[3]),['a','b'])
  assert.deepEqual((await render(['b','a'])).rows.map(r=>r[3]),['b','a'])
  assert.deepEqual((await render(['b'])).rows.map(r=>r[3]),['b'])
  assert.deepEqual((await render([])).rows,[])
  await assert.rejects(render(['other']),/Unavailable source/)
  await assert.rejects(render(['b','b']),/Unavailable source/)
})
