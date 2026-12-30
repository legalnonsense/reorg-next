import test from "node:test"
import assert from "node:assert/strict"
import {join} from "node:path"
import {mkdirSync,symlinkSync,writeFileSync} from "node:fs"
import {directory,result} from "./fixtures.mjs"
import {daily} from "./daily-fixture.mjs"
import {library,openLibrary} from "../../dist/workspace/config.js"
import {Coordinator} from "../../dist/workspace/coordinator.js"
import {browseFolder,selectFiles} from "../../dist/workspace/source-files.js"
import {Outline} from "../../dist/workspace/outline.js"
import {starter} from "../../dist/workspace/controls.js"
import {fieldPatch} from "../../dist/workspace/script-tools.js"
import {readReorg} from "../../dist/language/index.js"
import {localFields} from "../../dist/language/fields.js"

async function start(t,lib){
  const host=new Coordinator(lib)
  t.after(()=>host.close())
  await result(host,-1,1)
  let serial=1
  async function view(text){
    const {job}=host.start("view",++serial,host.state.generation,0,text?{id:"draft",version:1,text,format:"reorg"}:undefined)
    let status
    do status=await host.wait(job)
    while(status.state==="pending")
    assert.equal(status.state,"ready",status.message)
    return {job,table:JSON.parse(new TextDecoder().decode(host.result(job)))}
  }
  return {host,view}
}
test("Read-only Daily keeps both appearances, navigates folded sections, and inspects a single source",async t=>{
  const {lib}=await daily(t,cfg=>{
    delete cfg.capture
    for(const f of Object.values(cfg.org))f.editable=false
  })
  const {view,host}=await start(t,lib)
  const {job,table}=await view()
  assert.ok(host.state.sources.find(s=>s.alias==="inbox").keywords.includes("TASK"))
  const outline=new Outline(table)
  assert.equal(outline.appearances.size,12)
  assert.equal(outline.entryRows,13)
  const [a,b]=outline.matches("light meter")
  assert.deepEqual(outline.related(a),[a,b])
  assert.deepEqual(outline.markedEntries([0,a,b]),[table.rows[a][3]])
  assert.equal(outline.location(a),"Friday, 25 December 2026")
  assert.equal(outline.location(b),"Inbox")
  outline.fold(true,"all")
  outline.reveal(b)
  assert.equal(outline.selected,b)
  assert.ok(outline.rank[b]>=0)
  const filtered=new Outline(table,undefined,{query:"light meter",source:"inbox",state:"todo"})
  assert.equal(filtered.entryRows,2)
  assert.equal(filtered.visible.length,4)
  assert.equal(filtered.appearances.size,1)
  assert.ok(table.rows.every(r=>!r[4]?.editable))
  const target={base:job,key:table.rows[a][0],row:a}
  const {samples}=await host.fields({mode:"inspect",revision:host.state.fieldRevision,generation:host.state.generation,target})
  assert.equal(samples[0].title,"Return the light meter")
  assert.equal(samples[0].sourceLine,7)
  assert.match(samples[0].headingLine,/light meter/)
  assert.match(samples[0].sectionText,/SCHEDULED/)
  const simple=(await view('view Test { from org format .title }')).table
  assert.equal(new Outline(simple,undefined,{query:"light meter",source:"inbox",state:"todo"}).entryRows,1)
})
test("Folder picker counts and file browser respect roots, hidden paths and links; never parse listed content",async t=>{
  const dir=directory(t),extra=directory(t),outside=directory(t)
  mkdirSync(join(dir,"sub"))
  mkdirSync(join(dir,".hidden"))
  writeFileSync(join(dir,"first.org"),"* First\n")
  writeFileSync(join(dir,"sub","second.org"),"")
  writeFileSync(join(dir,"sub","photo.bin"),Buffer.from([255,254]))
  writeFileSync(join(dir,".hidden","note.org"),"invisible")
  writeFileSync(join(extra,"sample.org"),"* Extra\n")
  symlinkSync(outside,join(dir,"linked"))
  symlinkSync(join(dir,"first.org"),join(dir,"alias.org"))
  const lib=await library(dir,[extra],{org:{first:{file:"first.org",editable:true}}})
  assert.deepEqual(await browseFolder(lib.inputs,dir,false,false),{folders:["sub"],paths:["first.org"],editable:["first.org"]})
  assert.equal((await browseFolder(lib.inputs,dir,true,false)).paths.length,2)
  assert.equal((await browseFolder(lib.inputs,dir,true,true)).paths.length,3)
  assert.equal((await browseFolder(lib.inputs,extra,false,false)).paths.length,1)
  for(const path of [outside,join(dir,"linked"),lib.store.dir,join(dir,".hidden")]){
    await assert.rejects(browseFolder(lib.inputs,path,false,true))
    await assert.rejects(selectFiles(lib.inputs,[[{adapter:"files",pattern:join(path,"*")}]]))
  }
  const {view,host}=await start(t,lib)
  const {table,job}=await view(starter("files",[],true,"Browse",'files("**/*")'))
  assert.equal(table.occurrences,3)
  assert.ok(table.rows.every(r=>!r[4]?.editable))
  const row=table.rows.findIndex(r=>r[3].includes("photo.bin"))
  const {samples}=await host.fields({mode:"inspect",generation:host.state.generation,revision:host.state.fieldRevision,
    target:{base:job,row,key:table.rows[row][0]}})
  assert.equal(samples[0].size,2)
  assert.equal(samples[0].extension,"bin")
  assert.equal(samples[0].path,join(dir,"sub","photo.bin"))
  assert.equal(samples[0].body,undefined)
  const mixed=(await view('view Both { from files("first.org"), org("first.org") format .title }')).table
  assert.deepEqual(mixed.rows.map(r=>r[3]),["first.org","First"])
  assert.deepEqual(mixed.rows.map(r=>!!r[4].editable),[false,true])
})
test("Field display defaults keep raw values for sorting, totals, expressions and equal titles",async t=>{
  const dir=directory(t)
  writeFileSync(join(dir,"work.json"),JSON.stringify([{title:"Same",time:600,tags:[]},{title:"Same",time:90,tags:["a","b"]}]))
  const defs=[{name:"part",type:"Number",expr:".time / 600",display:"percent",label:"Share"}]
  const {view}=await start(t,await openLibrary(dir,{name:"Fields",fields:defs,snapshots:["work.json"],templates:[]}))
  const definition={name:"minutes",type:"Number",expr:".time",label:"Time worked",display:"duration"}
  const initial='view Test { from all group "Time" { heading sum(.minutes) sort .minutes format .minutes " / " String(.minutes) " / " .part } }'
  const change=fieldPatch(initial,"",definition)
  const text=initial.slice(0,change.from)+change.insert+initial.slice(change.to)
  assert.equal(localFields(readReorg(text))[0].label,"Time worked")
  const {table}=await view(text)
  assert.deepEqual(table.rows.map(r=>r[3]),["690","1h 30m / 90 / 15%","10h 00m / 600 / 100%"])
  const basic=(await view("view Test { from all format .title }")).table
  assert.equal(new Outline(basic).appearances.size,2)
  const group=(await view("view Test { from all group .@tags { format .title } }")).table
  assert.deepEqual(group.native.empty.tags,{count:1,example:"Same"})
  assert.equal(new Outline(group).appearances.size,1)
  const fallback=(await view('view Test { field tagsOrEmpty = .tags.length ? .tags : ["No tag"] from all group .@tagsOrEmpty { format .title } }')).table
  assert.equal(fallback.occurrences,3)
  assert.ok(fallback.rows.some(r=>r[3]==="No tag"))
})
