import {readFileSync} from 'node:fs'
import {join} from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import {firefox,ready} from './firefox.mjs'
import {jsonLibrary} from './fixtures.mjs'
import {serve} from '../../dist/workspace/server.js'
import {compileReorg} from '../../dist/language/index.js'

async function start(t,lib){
  const app=await serve(lib)
  t.after(()=>app.close())
  const page=await firefox(t,app)
  await page.setViewport({width:1420,height:860})
  await ready(page,lib.templates[0].name)
  const key=k=>page.keyboard.press(k)
  const wait=s=>page.waitForSelector(s,{visible:true,timeout:8000})
  const button=async(text,scope='.properties')=>{
    const el=await page.evaluateHandle((text,scope)=>Array.from(document.querySelectorAll(scope+' button'))
      .find(b=>b.innerText.trim()===text && b.getClientRects().length),text,scope)
    assert.ok(el.asElement(),'Missing '+text)
    await el.asElement().click()
    await el.dispose()
  }
  const clause=async label=>{
    await page.waitForFunction(name=>[...document.querySelectorAll('.script-list button b')].some(b=>b.innerText===name),{},label)
    await page.evaluate(name=>[...document.querySelectorAll('.script-list button b')].find(b=>b.innerText===name).parentElement.click(),label)
  }
  const replace=async(selector,value)=>{
    await wait(selector)
    await page.focus(selector)
    await page.keyboard.down('Control')
    await key('a')
    await page.keyboard.up('Control')
    await page.keyboard.type(value)
  }
  const row=text=>page.waitForFunction(s=>[...document.querySelectorAll('.tree .row')].some(r=>r.innerText.includes(s)) &&
    !document.querySelector('.stale,.build-error'),{},text)
  return {page,key,wait,clause,button,replace,row,app}
}

test('Firefox creates a JavaScript visual starter and persists its group and display edits',async t=>{
  const {lib}=await jsonLibrary(t,4)
  const {page,key,wait,clause,button,replace,row,app}=await start(t,lib)
  await key('F8')
  await wait('dialog[open] [role=combobox]')
  await page.keyboard.type('New view')
  await key('Enter')
  await wait('dialog[open] input[maxlength]')
  await page.type('dialog[open] input[maxlength]','By source')
  await page.select('[aria-label=Starter]','grouped')
  await page.focus('dialog[open] input[maxlength]')
  await key('Enter')
  await row('main')
  await clause('Sort groups')
  await page.click('.properties input[type=checkbox]')
  await button('Apply sort groups')
  await clause('Display')
  await button('Custom expression')
  await replace('.properties textarea','"Item " .title')
  await button('Apply expression')
  await row('Item Task 0')
  await page.keyboard.down('Control')
  await page.keyboard.down('Shift')
  await key('Enter')
  await page.keyboard.up('Shift')
  await page.keyboard.up('Control')
  await page.waitForFunction(()=>document.querySelector('.message')?.textContent.includes('Saved'))
  const text=readFileSync(join(lib.store.dir,lib.templates.at(-1).id+'.reorg'),'utf8')
  assert.match(text,/sort groups descending/)
  assert.match(text,/format "Item " .title/)
  assert.equal(compileReorg(text).document.script.kind,'view')
  assert.equal(app.coordinator.metrics.loads,1)
})

test('Firefox protects the last valid draft and keeps comments when adding and deleting a filter',async t=>{
  const {lib}=await jsonLibrary(t,4)
  Object.assign(lib.templates[0],{format:'reorg',text:'view List {\n  // Keep me\n  from ["main"]\n  format .title\n}'})
  const {page,key,wait,clause,button,replace,row}=await start(t,lib)
  await key('F3')
  await clause('View')
  await button('＋ Filter')
  await button('Custom expression')
  await replace('.properties textarea','unknown(')
  await button('Apply expression')
  await wait('.properties [role=alert]')
  assert.equal(await page.$('.stale'),null)
  await replace('.properties textarea','.title === "Task 1"')
  await button('Apply expression')
  await row('Task 1')
  await clause('Filter')
  await button('Delete')
  await button('Confirm delete')
  await row('Task 0')
  await clause('Display')
  await button('Edit code ↗')
  await wait('.cm-content')
  const source=await page.$eval('.cm-content',el=>el.innerText)
  assert.match(source,/Keep me/)
  assert.doesNotMatch(source,/where|unknown/)
})
