import {sample} from '../../examples/samples.mjs'
import {mkdtempSync, writeFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {openLibrary} from '../../dist/workspace/config.js'
import {template, r, b, expand} from '../helpers.mjs'

export function invitation(app) {
  const link=new URL(app.openUrl())
  return {invite:new URLSearchParams(link.hash.slice(1)).get('open')}
}

export function directory(t) {
  const dir=mkdtempSync(join(tmpdir(),'reorg-synthetic-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}

export async function jsonLibrary(t,n=200) {
  const dir=directory(t)
  const data=join(dir,'data.json')
  function write(size) {
    writeFileSync(data,JSON.stringify({main:{adapter:'memory',key:'synthetic',revision:'r'+size,
      records:Array.from({length:size},(_,i)=>({id:i,fields:{title:'Task '+i}}))}}))
  }
  write(n)
  const templates=[
    template({format:r('title')}),
    template({format:['call','upper@1',r('title')]}),
    template({steps:[{id:'hide',where:false}]}),
    template({format:['get','oops','title']}),
    template({format:'<img src=x onerror=alert(1)>'}),
    template({steps:[expand('item',r('title'))],format:b('item')})
  ].map((doc,i)=>{
    writeFileSync(join(dir,i+'.json'),JSON.stringify(doc))
    return {name:['Flat','Upper','Empty','Broken','Literal','Error'][i],file:i+'.json'}
  })
  const lib=await openLibrary(dir,{name:'JSON fixture',snapshots:['data.json'],templates})
  return {lib,write,data,dir}
}

export async function result(host,entry,serial) {
  const ticket=host.start(entry===-1?'reload':'view',serial,host.state.generation,entry)
  let status
  do status=await host.wait(ticket.job)
  while(status.state==='pending')
  if(status.state!=='ready') throw new Error(status.message??status.state)
  return entry===-1?status:host.result(ticket.job)
}

// A user's saved demo library must never become test input.
export function demoLibrary(t,name='studio') {
  return sample(name,join(directory(t),'templates'))
}
