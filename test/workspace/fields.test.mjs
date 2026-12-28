import test from 'node:test'
import assert from 'node:assert/strict'
import {directory,result,jsonLibrary} from './fixtures.mjs'
import {library} from '../../dist/workspace/config.js'
import {Coordinator} from '../../dist/workspace/coordinator.js'
import {serve} from '../../dist/workspace/server.js'
import {firefox,ready} from './firefox.mjs'
import {join} from 'node:path'
import {copyFileSync,readFileSync,writeFileSync} from 'node:fs'
import {nativeHints} from '../../dist/workspace/native-language.js'
import {fieldPatch} from '../../dist/workspace/script-tools.js'

async function example(t){
  const dir=directory(t)
  for(const file of ["workspace.json","studio.org","tasks.reorg","topics.reorg","day.reorg","outline.reorg"])
    copyFileSync(join("examples/fields",file),join(dir,file))
  const path=join(dir,'workspace.json')
  return {lib:await library(path),path,dir}
}

test('Fields • preview all sample views, exact occurrence and stale request handling',async t=>{
  const {lib,dir,path}=await example(t)
  const host=new Coordinator(lib)
  t.after(()=>host.close())
  await result(host,-1,1)
  const base={generation:host.state.generation,revision:host.state.fieldRevision,alias:'studio'}
  const tables=[]
  for(let i=0;i<4;i++)tables.push(JSON.parse(new TextDecoder().decode(await result(host,i,i+1))))
  assert.deepEqual(tables.map(t=>t.occurrences),[3,6,3,6])
  const inspect=await host.fields({...base,mode:'inspect',index:1})
  assert.deepEqual([inspect.samples[0].rate,inspect.samples[0].clockedMinutes,inspect.samples[0].properties.CLIENT,
    inspect.samples[0].scheduled.time],[48,30,"North Gallery","10:30"])
  const defs=[...lib.fieldDefinitions,{name:'hashtags',expr:'capture(.title, /#(\\w+)/g, 1)',type:'String[]'}]
  const preview=await host.fields({...base,mode:'preview',defs,index:1})
  assert.deepEqual(preview.samples[0].hashtags,['print','stock'])
  assert.equal(host.state.fieldDefinitions.length,1)
  await assert.rejects(host.fields({...base,mode:'save',defs:[{name:'title',expr:'"oops"'}]}),/already exists/)
  await assert.rejects(host.fields({...base,mode:'save',defs:[{name:'bad',expr:'.title',type:'Number'}]}),/Number/)
  await assert.rejects(host.fields({...base,mode:'inspect',target:{base:'wrong',row:1,key:'wrong'}}),/current result/)
  await host.fields({...base,mode:'save',defs})
  assert.equal(host.metrics.loads,1)
  await assert.rejects(host.fields({...base,mode:'save',defs:[]}),/expired/)
  assert.deepEqual((await library(path)).fieldDefinitions,defs)
  const saved=join(dir,'.reorg-workspace.json.templates','fields.json')
  writeFileSync(saved,'[]')
  await assert.rejects(host.fields({...base,generation:host.state.generation,revision:host.state.fieldRevision,mode:'save',defs:[]}),/changed on disk/)
  assert.equal(readFileSync(saved,'utf8'),'[]')
})

test('Fields • JSON projection and completion use workspace definitions, original data stays intact',async t=>{
  const {lib,data}=await jsonLibrary(t,2)
  const before=readFileSync(data)
  const host=new Coordinator(lib)
  t.after(()=>host.close())
  await result(host,-1,1)
  const defs=[{name:'header',expr:'.title.toUpperCase()'}]
  await host.fields({generation:host.state.generation,revision:host.state.fieldRevision,alias:'main',defs,mode:'save'})
  const template=lib.templates[0]
  template.text=template.text.replace('"title"','"header"')
  const table=JSON.parse(new TextDecoder().decode(await result(host,0,1)))
  assert.deepEqual(table.rows.map(r=>r[3]),['TASK 0','TASK 1'])
  assert.deepEqual(readFileSync(data),before)
  for(const text of ['view Test { field local = .header from all format .h','(view t (from ["main"]) (format .h))']){
    const h=nativeHints(text,text.indexOf('format .h')+9,host.state)
    assert.ok(h.options.some(x=>x.label==='.header'))
  }
  const templateText='view Test {\n // unrelated\n from all\n format .title\n}'
  const patch=fieldPatch(templateText,'',{name:'volume',expr:'.title.length'})
  assert.equal(patch.from,templateText.indexOf('from'))
})

test('Firefox • explore, preview, save, group visually and undo a JavaScript view edit',async t=>{
  const {lib,path}=await example(t)
  const app=await serve(lib)
  t.after(()=>app.close())
  const page=await firefox(t,app)
  page.setDefaultTimeout(12000)
  t.after(async()=>{
    if(!t.passed&&!page.isClosed())console.error(await page.evaluate(()=>document.body.innerText.slice(-1500)).catch(()=>null))
  })
  const key=k=>page.keyboard.press(k)
  const button=async name=>{
    const b=await page.evaluateHandle(name=>Array.from(document.querySelectorAll('button')).find(el=>el.getClientRects().length && el.innerText.trim()===name),name)
    assert.ok(b.asElement(),'Missing '+name)
    await b.asElement().click()
    await b.dispose()
  }
  const wait=selector=>page.waitForSelector(selector,{visible:true})
  const screenshot=async name=>{if(process.env.REORG_CAPTURE==='1')await page.screenshot({path:'docs/screenshots/fields-'+name+'.png'})}
  await ready(page,'Open tasks')
  await page.click('.tree .row[title*="Order paper"]')
  await key('F7')
  await wait('.fields .field-sample')
  assert.match(await page.$eval('.fields .field-sample pre',el=>el.innerText),/Order paper/)
  await screenshot('inspect')
  await button('＋ New field')
  await wait('.fields .primary:enabled')
  assert.match(await page.$eval('.fields .field-sample',el=>el.innerText),/\["print","stock"\]/)
  await screenshot('designer')
  await button('Save field')
  await page.waitForSelector('.fields',{hidden:true})
  assert.equal((await library(path)).fieldDefinitions.at(-1).name,'hashtags')
  await key('F7')
  await wait('.fields .field-sample')
  await page.type('[aria-label="Find a field"]','hashtags')
  await page.click('.fields .field-scroll button')
  await button('Edit field')
  await wait('.fields .primary:enabled')
  assert.equal(await page.$eval('.field-form > label:nth-of-type(2) select',el=>el.value),'Extract pattern')
  await key('Escape')
  await key('Escape')
  await key('F3')
  await wait('.script-list button')
  await page.click('.script-list button:nth-child(4)')
  await page.select('.properties select','.hashtags')
  await page.select('.properties label:nth-of-type(2) select','each')
  await button('Replace group')
  await wait('.tree .row[title="stock"]')
  assert.deepEqual(await page.$$eval('.properties select',nodes=>nodes.map(n=>n.value)),['.hashtags','each'])
  await screenshot('group')
  await page.keyboard.down('Control')
  await key('z')
  await page.keyboard.up('Control')
  await wait('.tree .row[title="North Gallery"]')
  await page.focus('.tree')
  await key('F3')
  await wait('.cm-editor')
  await key('F7')
  await wait('.fields .field-sample')
  await button('＋ New field')
  await page.type('[name="field-name"]','labels')
  await page.select('.fields .field-form select','template')
  await wait('.fields .primary:enabled')
  await button('Apply to template')
  await page.waitForFunction(()=>document.querySelector('.cm-content')?.textContent.includes('field labels: String[]'))
  await page.waitForFunction(()=>!document.querySelector('.stale'))
  await screenshot('editor')
  await page.click('[title="New JavaScript view"]')
  await wait('dialog[open] form.manage input')
  await page.keyboard.type('Quick list')
  await key('Enter')
  await page.waitForFunction(()=>document.querySelector('.cm-content')?.textContent.includes('view "Quick list"'))
  await page.focus('.cm-content')
  await key('End')
  await page.keyboard.down('Control')
  await key('Space')
  await page.keyboard.up('Control')
  await wait('.cm-tooltip-autocomplete')
})
