import {dailySample} from '../../examples/samples.mjs'
import {directory} from './fixtures.mjs'
import {readFileSync,copyFileSync,writeFileSync} from 'node:fs'
import {openLibrary} from '../../dist/workspace/config.js'
import {join} from 'node:path'

export async function daily(t,configure=()=>{}){
  const dir=directory(t)
  const path=name=>join(dir,name)
  const read=name=>readFileSync(path(name),'utf8')
  const write=(name,text)=>writeFileSync(path(name),text)
  for(const name of ['inbox.org','studio.org','events.org','daily.reorg','all.reorg','inbox.reorg'])
    copyFileSync(join('examples/daily',name),path(name))
  const config=dailySample()
  configure(config,write,read)
  return {lib:await openLibrary(dir,config),read,write}
}
