import assert from 'node:assert/strict'
import {writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {cpus} from 'node:os'
import {serve} from '../../dist/workspace/server.js'
import {library} from '../../dist/workspace/config.js'
import {template,expand,r,b} from '../helpers.mjs'
import {directory} from './fixtures.mjs'
import {firefox,ready} from './firefox.mjs'

const round=x=>Math.round(x*10)/10
const paint=page=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(performance.now())))))
const distribution=samples=>{
  samples.sort((a,b)=>a-b)
  return {median:round(samples[Math.floor(samples.length/2)]),p95:round(samples[Math.ceil(samples.length*.95)-1])}
}

// Time from Firefox keydown until the second animation frame after the
// expected DOM change. This bounds frame scheduling, not physical display.
async function sample(page,key) {
  await page.evaluate(()=>{
    window.measured=new Promise((resolve,reject)=>{
      window.addEventListener('keydown',()=>{
        const start=performance.now()
        const previous=document.querySelector('[role=tree]')
        const selected=previous.getAttribute('aria-activedescendant')
        const timer=setTimeout(()=>{observer.disconnect();reject(new Error('Missing tree update'))},5000)
        const observer=new MutationObserver(()=>{
          const next=document.querySelector('[role=tree]')
          if(!next || (next===previous && selected===next.getAttribute('aria-activedescendant'))) return
          if(!document.getElementById(next.getAttribute('aria-activedescendant'))) return
          observer.disconnect()
          clearTimeout(timer)
          requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(performance.now()-start)))
        })
        observer.observe(document.querySelector('.panes'),{
          childList:true,subtree:true,attributeFilter:['aria-activedescendant']
        })
      },{once:true,capture:true})
    })
  })
  await page.keyboard.press(key)
  return page.evaluate(()=>window.measured)
}

const mixed=process.argv.includes('--mixed')
const native=mixed || process.argv.includes('--native')
for(const n of [100,1000,10000]) {
  const cleanup=[]
  const t={after:f=>cleanup.unshift(f)}
  try {
    const dir=directory(t)
    const view=template({
      steps:[expand('event',r('events')),expand('slot',b('event','slots'))],
      sort:[[b('slot','day'),'asc']],format:r('title')
    })
    writeFileSync(join(dir,'synthetic.org'),Array.from({length:n},(_,i)=>
      '* TODO Task '+i+' :work:review:\nSCHEDULED: <2025-01-'+String(28-i%28).padStart(2,'0')+'>\nBody α\n').join(''))
    const templates=['Agenda','Reverse'].map((name,i)=>{
      const file=i+(native?'.reorg':'.json')
      if(i) view.root.sort[0][1]='desc'
      const format=mixed?'(if (= (mod .order 2) 0) (lines (span emphasis .title) (line slot.day)) .title)':'.title'
      const text='(view bench (from ["main"]) (expand event .events) (expand slot event.slots) '+
        '(sort ('+(i?'desc':'asc')+' slot.day)) (format '+format+'))'
      writeFileSync(join(dir,file),native?text:JSON.stringify(view))
      return {name,file}
    })
    const config=join(dir,'config.json')
    writeFileSync(config,JSON.stringify({name:'Bench',org:{main:'synthetic.org'},templates}))
    const app=await serve(await library(config))
    t.after(()=>app.close())
    const page=await firefox(t,app)
    page.setDefaultTimeout(90000)
    const {metrics}=app.coordinator
    await page.waitForFunction(()=>document.querySelector('[role=tree],.message.failure'))
    const failure=await page.evaluate(()=>document.querySelector('.message.failure')?.textContent)
    if(failure) throw new Error(failure)
    await ready(page,'Agenda')
    const cold=await paint(page)-await page.evaluate(()=>performance.getEntriesByName('connect')[0].startTime)
    const bytes=await page.evaluate(()=>performance.getEntriesByType('resource').find(r=>r.name.endsWith('/api/result')).decodedBodySize)
    assert.ok(bytes>0 && bytes<(mixed?6:2)*1024**2)
    assert.equal(Number(await page.$eval('[aria-selected=true]',el=>el.getAttribute('aria-setsize'))),n)
    const coldStages={...metrics}
    const uncached=await sample(page,']')
    await ready(page,'Reverse')
    const report={n,native,mixed,firefox:await page.browser().version(),node:process.version,cpu:cpus()[0].model,
      coldMs:round(cold),coldStages,outlineBytes:bytes,uncachedMs:round(uncached),warmProjectionMs:round(metrics.projectionMs)}
    if(n===10000){
      const times=[]
      for(let j=0;j<30;j++) {
        times.push(await sample(page,j%2===0?'[':']'))
        await ready(page,j%2===0?'Agenda':'Reverse')
      }
      assert.equal(metrics.projections,2)
      assert.equal(metrics.hits,30)
      assert.equal(metrics.loads,1)
      report.cachedSwitchMs=distribution(times)
      await page.keyboard.press('r')
      await page.waitForSelector('.message')
      const moves=[]
      for(let i=0;i<100;i++) moves.push(await sample(page,'ArrowDown'))
      assert.equal(metrics.projections,2)
      assert.equal(metrics.loads,2)
      assert.equal(await page.$eval('[role=tree]',el=>el.getAttribute('aria-activedescendant')),'row-100')
      report.moveDuringReloadMs=distribution(moves)
      await page.waitForSelector('.message',{hidden:true})
      await ready(page,'Reverse')
      assert.equal(app.coordinator.state.generation,2)
    }
    report.peakHostMiB=round(process.resourceUsage().maxRSS/1024)
    console.log(JSON.stringify(report,(_,v)=>typeof v==='number'?round(v):v))
  } finally { for(const clean of cleanup) await clean() }
}
