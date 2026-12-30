import test from 'node:test'
import assert from 'node:assert/strict'
import {Coordinator} from '../../dist/workspace/coordinator.js'
import {demoLibrary,result} from './fixtures.mjs'
import {starter} from '../../dist/workspace/controls.js'
import {normalized,applyEdits} from '../../dist/workspace/drafts.js'
import {readReorg,compileReorg,projectReorg} from '../../dist/language/index.js'
import {insertScriptClause,fieldPatch,fieldPath} from '../../dist/workspace/script-tools.js'

test('every visual starter produces editable JS with quoted names and sources',()=>{
  for(const kind of ['blank','columns','grouped','daily']){
    const text=starter(kind,['a"b'],true,'42) 🌳 ; test')
    const p=compileReorg(text)
    assert.equal(p.document.script.kind,'view')
    assert.deepEqual(p.template.from,['a"b'])
    assert.equal(compileReorg(starter(kind,[],true,'A','org("*.org")')).document.fileGroups[0][0].pattern,'*.org')
  }
})

test('visual edits keep unrelated functions, comments and line endings',()=>{
  const source='view example {\r\n  // keep\n  function label(r) { return r.title }\r\n  from ["a"]\n  format label(record)\r\n}'
  const text=normalized(source)
  const field=fieldPatch(text,'',{name:'copy',expr:'.title'})
  const modified=applyEdits(source,[field])
  assert.equal(modified.replace(field.insert.replaceAll('\n','\r\n'),''),source)
  assert.equal(compileReorg(modified).document.script.children.find(c=>c.kind==='field').kind,'field')
  const odd='title) (where false) ;'
  const key=fieldPath([odd])
  const result=projectReorg({a:{adapter:'memory',key:'a',revision:'1',records:[{id:1,fields:{[odd]:'ok'}}]}},
    'view Test {from all format '+key+'}')
  assert.equal(result.tree[0].children[0].text,'ok')
})

test('a sibling cannot refer to a binding in another group',()=>{
  const source='view Test { from all group "A" { let x = .title } group "B" {} }'
  const b=readReorg(source).script.children.at(-1)
  const next=applyEdits(source,[insertScriptClause(source,b,'format','x')])
  assert.throws(()=>compileReorg(next),/Unavailable name x/)
  compileReorg(source)
})

test('all seven visual exports reopen and run against one pinned synthetic workspace',async t=>{
  const lib=await demoLibrary(t,'builder'),host=new Coordinator(lib)
  t.after(()=>host.close())
  await result(host,-1,1)
  const tables=[]
  for(let i=0;i<lib.templates.length;i++){
    const bytes=await result(host,i,i+2)
    const table=JSON.parse(new TextDecoder().decode(bytes))
    tables.push(table)
    const root=readReorg(lib.templates[i].text).script
    const owners=new Set()
    function walk(c){owners.add(c.from);c.children?.forEach(walk)}
    walk(root)
    assert.equal(table.native.owners.length,table.rows.length)
    assert.ok(table.native.owners.every(offset=>owners.has(offset)))
    assert.equal(new Set(table.rows.map(r=>r[0])).size,table.rows.length)
  }
  const headings=i=>tables[i].rows.filter(r=>r[4]?.kind==='heading').map(r=>r[3])
  const texts=i=>tables[i].rows.map(r=>r[3])
  assert.deepEqual(tables.map(t=>t.occurrences),[25,27,25,2,14,27,3])
  assert.deepEqual(texts(0).slice(0,5),['2026-09-14','09:00 Edit the river walk introduction','11:00 Walk the north loop with the guides',
    '13:30 Compare uncoated paper samples','16:00 Confirm sign language interpreters'])
  assert.deepEqual(headings(1),['Editorial','Events','Production'].flatMap(n=>[n,'NEXT','TODO','WAITING','DONE']))
  assert.deepEqual(headings(2),'2026 9 14 15 16 17 18 19 20 10 2 15 12 1 2027 1 8'.split(' '))
  assert.deepEqual(texts(6),['Thursday, 17 September 2026','Check radio batteries','Send the subscriber preview','Order stock for the first run'])
  assert.deepEqual(headings(0),[...headings(0)].sort())
  assert.deepEqual(texts(3),['Confirm sign language interpreters','Confirm image credits with contributors'])
  assert.deepEqual(headings(4),['Editorial 4h 30m','Production 1h 25m','Events 1h 55m'])
  assert.deepEqual(tables[5].rows.filter(r=>r[1]===-1).map(r=>r[3]),['In progress','Completed'])
  assert.equal(host.metrics.loads,1)
})
