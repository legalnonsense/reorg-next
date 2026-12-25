import puppeteer from 'puppeteer-core'
import assert from 'node:assert/strict'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

export async function firefox(t,app) {
  const home=mkdtempSync(join(tmpdir(),'reorg-firefox-'))
  const failures=[]
  let browser
  t.after(async()=>{
    try {await browser?.close()} finally {rmSync(home,{recursive:true,force:true})}
    assert.deepEqual(failures,[])
  })
  browser=await puppeteer.launch({
    browser:'firefox',executablePath:process.env.FIREFOX ?? '/usr/bin/firefox', headless:true,
    env:{HOME:home,PATH:process.env.PATH},defaultViewport:{width:1100,height:700}
  })
  const page=await browser.newPage()
  page.setDefaultTimeout(8000)
  page.on('pageerror',e=>failures.push(e.message))
  page.on('request',req=>{
    // Firefox's native date control loads an embedded font without network I/O.
    if(req.url().startsWith('data:font/woff2;base64,')) return
    if(new URL(req.url()).origin!==app.url) failures.push('External request')
  })
  await page.goto(app.url)
  await page.waitForSelector('#code')
  await page.type('#code',app.pair())
  await page.evaluate(()=>performance.mark('connect'))
  await page.keyboard.press('Enter')
  return page
}
export async function ready(page,label) {
  await page.waitForFunction(name=>document.querySelector('[role="tree"]')?.getAttribute('aria-label')===name &&
    document.activeElement?.getAttribute('role')==='tree',{},label)
}
export const active=page=>page.evaluate(()=>{
  const tree=document.querySelector('[role="tree"]')
  const id=tree.getAttribute('aria-activedescendant')
  const el=document.getElementById(id)
  return [id, el?.getAttribute('aria-label'),el?.getAttribute('aria-expanded')]
})
