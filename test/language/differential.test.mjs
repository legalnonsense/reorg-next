import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {compileReorg,projectReorg} from '../../dist/language/index.js'
import {readOrg} from '../../dist/org/index.js'
import {project} from '../../dist/index.js'
import {functions} from '../../dist/demo-functions.js'
import {freeze, leaves, lines, snapshot, record} from '../helpers.mjs'
import {main} from '../../language-demo.mjs'

const read = path => readFileSync('examples/'+path,'utf8')
const json = path => JSON.parse(read(path+'.json'))
const source = name => read('proposed/'+name+'.reorg')

// Align only structural handles by the written node/step pairing. Check the
// full output including IDs by giving the corresponding v1 sites those handles.
function align(actual, original, names) {
  assert.equal(actual.steps?.length,original.steps?.length)
  assert.equal(actual.children?.length,original.children?.length)
  names.set(original.id,actual.id)
  original.id = actual.id
  for (const [i,s] of (original.steps ?? []).entries()) {
    // The paths example's .@localTags gives the old tag binding a generated name.
    if (s.id==='select-tag') {
      assert.deepEqual(original.group.by,['get','b',s.as])
      s.as=actual.steps[i].as
      original.group.by[2]=s.as
    }
    assert.equal(s.as,actual.steps[i].as)
    s.id = actual.steps[i].id
  }
  original.children?.forEach((child,i)=>align(actual.children[i],child,names))
}
function remap(expr,names) {
  if (expr && typeof expr==='object') {
    if (expr[0]==='get' && expr[1]==='g') expr[2]=names.get(expr[2])
    Object.values(expr).forEach(x=>remap(x,names))
  }
}

function compare(name, inputs, original, expectedLeaves, expectedItems) {
  const text=source(name)
  const before=JSON.stringify([inputs,original])
  const compiled=compileReorg(text)
  const actual=projectReorg(inputs,compiled)
  const legacy=project(inputs,original,{functions})
  const paired=structuredClone(original)
  paired.id=compiled.template.id
  // Block groups sit under the view's invisible root. Mirror that one
  // boundary in the v1 plan, keeping the original filters and expansions
  // at view level. Still compare every projected field and occurrence ID.
  if (paired.root.group) {
    const {steps,...group}=paired.root
    paired.root={id:'viewRoot',steps,children:[group]}
  }
  const names=new Map()
  align(compiled.template.root,paired.root,names)
  remap(paired,names)
  if (name==='tag-index') paired.root.drill.as='path'
  if (name==='briefing') {
    const next=paired.root.children[1], compute=next.steps[1].compute
    compute['lineText']=compute.line
    delete compute.line
    next.sort[0][0][2]='lineText'
    next.format[2]='lineText'
  }
  assert.deepEqual(actual,project(inputs,paired,{functions}))
  assert.deepEqual(lines(actual.tree),lines(legacy.tree))
  assert.deepEqual(projectReorg(inputs,compiled),actual)
  assert.deepEqual(projectReorg(inputs,'// remark\r\n'+text.replaceAll('\n','\r\n\t')),actual)
  assert.equal(JSON.stringify([inputs,original]),before)
  const ids=new Set()
  let displayed=0
  function visit(rows, parentDepth) {
    for (const row of rows) {
      assert.equal(row.depth,parentDepth)
      assert.ok(!ids.has(row.id))
      ids.add(row.id)
      if (row.kind==='leaf' || row.show) displayed++
      if (row.kind!=='leaf') visit(row.children,parentDepth+Number(row.show))
      else {
        for(const b of row.history) {
          assert.ok(compiled.sites.has(b.step))
          assert.ok(compiled.sites.has(b.node))
        }
      }
    }
  }
  visit(actual.tree,1)
  assert.equal(leaves(actual.tree).length,expectedLeaves)
  assert.equal(displayed,expectedItems)
}

test('studio JSON differential on one retained batch', async t => {
  const request=Object.fromEntries(['studio','events'].map(alias=>[alias,{
    file:'examples/workspace/'+alias+'.org',settings:{inheritProperties:['CATEGORY']}
  }]))
  const {snapshots}=await readOrg(request,{emacs:process.env.EMACS})
  freeze(snapshots)
  for(const [name,n,m] of [['agenda',25,36],['status',27,31],['category',27,42],['calendar',25,42],
      ['hours',7,10],['paths',30,75],['briefing',9,11],['tag-index',48,66]]) {
    await t.test(name,()=>compare(name,snapshots,freeze(json('workspace/'+name)),n,m))
  }
  assert.equal(leaves(projectReorg(snapshots,source('tasks')).tree).length,23)
})

test('non-Org catalog differential',()=>{
  compare('catalog',freeze(json('items')),freeze(json('catalog')),3,3)
})

test('native metadata checks leave JSON v1 validation timing and diagnostics intact',()=>{
  const v1 = freeze({version:1,id:'example',from:['main'],root:{
    id:'root',steps:[{id:'choice',expand:['get','meta','id'],as:'item'}]
  }})
  assert.deepEqual(lines(project({main:snapshot([])},v1).tree),[])
  assert.throws(()=>project({main:snapshot([record('A',{})])},v1),e=>{
    assert.deepEqual(e.diagnostic,{
      code:'COLLECTION',message:'Expected an array',path:['root','steps',0,'expand'],
      node:'root',step:'choice',record:['test','main','A'],positions:[]
    })
    return true
  })
})

test('axes, terminal drill, immutable original objects and distinct clock totals',()=>{
  const data=freeze(json('proposed/data'))
  const a=projectReorg(data,source('axes'))
  assert.deepEqual(a.tree[0].summary,{assignments:12,tasks:1})
  const rows=leaves(a.tree)
  assert.equal(rows.length,12)
  assert.equal(new Set(rows.map(r=>r.id)).size,12)
  assert.equal(rows[0].text,'2025-01-04/Ada/a')
  assert.equal(rows.at(-1).text,'2025-01-05/Bo/z')
  assert.deepEqual(rows[0].history.map(b=>b.index),[1,1,1])
  const d=projectReorg(data,source('drill'))
  assert.deepEqual(lines(d.tree),[['A',['B',['C',['red','p']],['blue','q']],['red','r']],['blue','s']])
  assert.deepEqual(leaves(d.tree).map(r=>r.bindings.prefix),[['A','B','C'],['A','B'],['A'],[]])
  const notes=freeze(json('notes'))
  const c=projectReorg(notes,source('clocks'))
  const [report]=c.tree[0].children
  assert.deepEqual(report.summary,{displayed:180,elapsed:90,clocks:2})
  assert.deepEqual(report.children.map(x=>x.summary.elapsed),[90,90])
  for (const [input,name,result] of [[data,'axes',a],[data,'drill',d],[notes,'clocks',c]]) {
    assert.deepEqual(projectReorg(input,source(name)),result)
    assert.deepEqual(projectReorg(input,source(name).replace('  ','\n //comment\n')),result)
  }
})

test('CLI renders a view and rejects unsupported code before loading any input',async()=>{
  const lines=[],errors=[]
  const out={log:s=>lines.push(s),error:s=>errors.push(s)}
  assert.equal(await main(['examples/items.json','examples/proposed/catalog.reorg'],out),0)
  assert.deepEqual(lines,['• x/Map','• y/Atlas','• y/Map'])
  assert.equal(await main(['missing.json','examples/proposed/studio-tools.reorg'],out),1)
  assert.match(errors[0],/studio-tools.reorg:1:1 UNSUPPORTED/)
  assert.equal(await main([],out),2)
})

test('CLI worker times out and rejects oversized packed outlines without losing retained inputs',async()=>{
  const {render}=await import('../../language-demo.mjs')
  const snapshots=freeze(json('items'))
  const load=()=>({snapshots})
  const text=source('catalog')
  await assert.rejects(render(text,load,0),/timeout/)
  await assert.rejects(render(text,()=>({snapshots,limits:{bytes:20}})),/Encoded outline/)
  assert.deepEqual((await render(text,load)).logs,['• x/Map','• y/Atlas','• y/Map'])
})

test('previously deferred function forms and the parameterized tag example execute',()=>{
  const rows={s:snapshot([record('a',{x:'b'}),record('b',{x:'a'})])}
  const t='view t { from ["s"] where true && ((x) => x)(true) group .x as g sort groups ((x) => x)(key) sort ((x) => x)(.x) format meta.id }'
  assert.deepEqual(lines(projectReorg(rows,t).tree),[['a','b'],['b','a']])
  const data={studio:snapshot([record(1,{title:'A',outlinePath:[]})]),events:snapshot([],'empty')}
  const opts={params:{separator:' / '}}
  assert.deepEqual(lines(projectReorg(data,source('tag-index'),opts).tree),['A / tags #0   untagged'])
  const libraries={'studio-tools':{text:source('studio-tools'),revision:'1'}}
  for(const name of ['work-list','selected-dates','date-navigation']) compileReorg(source(name),{libraries})
  compileReorg(source('generated'),{libraries})
})
