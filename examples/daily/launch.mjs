// Give each demonstration its own real, editable Org files dated for today.
import {mkdtempSync,writeFileSync,readFileSync,copyFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {dailySample} from '../samples.mjs'
import {launch} from '../../dist/workspace/cli.js'
import {openLibrary} from '../../dist/workspace/config.js'
const source=file=>new URL(file,import.meta.url)
const dir=mkdtempSync(join(tmpdir(),'reorg-day-'))
const config=dailySample()
const today=new Intl.DateTimeFormat("sv-SE").format(new Date())
const diff=Date.parse(today)-Date.parse(config.today)
for(const {file} of Object.values(config.org)){
  const raw=readFileSync(source(file),'utf8')
  writeFileSync(join(dir,file),raw.replace(/(\d{4}-\d\d-\d\d) [A-Za-z]{3}/g,(_,day)=>{
    const next=new Date(Date.parse(day)+diff)
    return next.toISOString().slice(0,10)+' '+next.toUTCString().slice(0,3)
  }))
}
for(const {file} of config.templates)copyFileSync(source(file),join(dir,file))
delete config.today
console.log("Temporary demo. Reopen with npm run workspace -- "+dir+
  " --edit inbox=inbox.org --edit studio=studio.org --edit events=events.org --inherit AREA"+
  " --capture task=inbox --capture event=events:EVENT --capture note=inbox")
await launch(await openLibrary(dir,config))
