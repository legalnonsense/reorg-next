import {directory} from './fixtures.mjs'
import {readFileSync,copyFileSync,writeFileSync} from 'node:fs'
import {library} from '../../dist/workspace/config.js'
import {join} from 'node:path'

export async function daily(t,configure=()=>{}){
  const dir=directory(t)
  const path=name=>join(dir,name)
  const read=name=>readFileSync(path(name),'utf8')
  const write=(name,text)=>writeFileSync(path(name),text)
  for(const name of ['workspace.json','inbox.org','studio.org','events.org','daily.reorg','all.reorg','inbox.reorg'])
    copyFileSync(join('examples/daily',name),path(name))
  const config=JSON.parse(read('workspace.json'))
  configure(config,write,read)
  write('workspace.json',JSON.stringify(config))
  return {lib:await library(path('workspace.json')),read,write}
}
