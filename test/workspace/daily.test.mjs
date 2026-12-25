import test from 'node:test'
import assert from 'node:assert/strict'
import {Coordinator} from '../../dist/workspace/coordinator.js'
import {Outline} from '../../dist/workspace/outline.js'
import {daily} from './daily-fixture.mjs'
import {result} from './fixtures.mjs'

async function setup(t,configure){
  const data=await daily(t,configure)
  const host=new Coordinator(data.lib)
  t.after(()=>host.close())
  let serial=0
  const generation=()=>host.state.generation
  await result(host,-1,++serial)
  async function view(template=1){
    const {job}=host.start('view',++serial,generation(),template)
    let state
    do state=await host.wait(job)
    while(state.state==='pending')
    assert.equal(state.state,'ready',state.message)
    const table=JSON.parse(Buffer.from(host.result(job)).toString())
    const open=row=>host.openEntry(generation(),{base:job,row,key:table.rows[row][0]})
    return {open,table}
  }
  async function entry(part,template=1,index=0){
    const {open,table}=await view(template)
    const rows=table.rows.flatMap((row,i)=>row[3].includes(part)?[i]:[])
    assert.ok(rows.length>index,'Missing '+part)
    return open(rows[index])
  }
  function capture(alias,op){
    const {token}=host.captureTicket(generation(),alias)
    const revision=host.state.sources.find(s=>s.alias===alias).revision
    return host.saveEntry({generation:generation(),token,op:{kind:'capture',type:'task',title:'Task title',keyword:'TASK',
      day:'2026-12-25',time:'',to:{alias,revision,where:'end'},...op}})
  }
  const save=(e,op)=>host.saveEntry({generation:e.generation,token:e.token,op})
  const act=(e,action,value,index)=>save(e,{kind:'task',action,value,index})
  return {...data,host,view,entry,capture,save,act,undo:()=>host.orgHistory(generation(),'undo')}
}

test('source reload respects a programmatic date pin even without a manifest date',async t=>{
  const {lib}=await daily(t,config=>{delete config.today})
  lib.today='2026-12-25'
  const host=new Coordinator(lib)
  t.after(()=>host.close())
  await result(host,-1,1)
  assert.equal(host.state.today,'2026-12-25')
  lib.today='2026-12-26'
  await result(host,-1,2)
  assert.equal(host.state.today,'2026-12-26')
})

test('daily sections, chronological order and repeated qualified occurrences survive filtering',async t=>{
  const {view,act,read}=await setup(t)
  const {table,open}=await view(0)
  assert.deepEqual(table.rows.filter(r=>r[1]<0).map(r=>r[3].split('    ')[0]),
    ['Friday, 25 December 2026','Overdue','Upcoming deadlines','Inbox'])
  assert.deepEqual(table.rows.slice(1,6).map(r=>r[3].slice(0,5)),['09:00','11:30','14:00','16:00','17:30'])
  assert.deepEqual(table.rows.filter(r=>r[1]===6).map(r=>r[3].slice(0,10)),['2026-12-23','2026-12-24'])
  assert.deepEqual(table.rows.filter(r=>r[1]===9).map(r=>r[3].slice(0,10)),['2026-12-26','2026-12-28','2026-12-30'])
  const filtered=new Outline(table,undefined,{query:'METER',source:'inbox',state:'todo'})
  assert.deepEqual(filtered.visible,[0,4,13,16])
  assert.equal(filtered.selected,4)
  filtered.arrow(false)
  filtered.arrow(true)
  assert.equal(filtered.selected,4)
  assert.deepEqual(filtered.matches('tape'),[])
  const a=await open(4),b=await open(16)
  assert.deepEqual(a.ref,b.ref)
  const before=read('inbox.org')
  await assert.rejects(act(a,'priority','C'),/expired/)
  await act(b,'priority','C')
  assert.equal(read('inbox.org'),before.replace('[#B]','[#C]'))
  const next=await view(0)
  assert.equal(next.table.rows.filter(r=>r[3].includes('C Return the light meter')).length,2)
  const empty=new Outline(table,undefined,{query:'missing',source:'',state:''})
  assert.equal(empty.selected,-1)
  assert.deepEqual(empty.visible,[])
})

test('capture from metadata supports configured parent IDs, event keywords and note-only files',async t=>{
  const {capture,host,entry,read}=await setup(t,(cfg)=>{
    cfg.capture.task={alias:'studio',parentId:'winter-edition',keyword:'OPP_DUE'}
  })
  assert.deepEqual(host.state.sources.find(f=>f.alias==='studio').openKeywords,['TASK','NEXT','WAIT','OPP_DUE','DEADLINE'])
  const revision=host.state.sources.find(f=>f.alias==='studio').revision
  const to={alias:'studio',where:'child',revision,anchor:JSON.stringify(['id','winter-edition'])}
  const before=read('studio.org')
  await assert.rejects(capture('studio',{to:{...to,anchor:'missing'}}),/destination/)
  await assert.rejects(capture('studio',{to:{...to,revision:'untrusted'}}),/changed/)
  await assert.rejects(capture('studio',{title:'Break\n* Extra'}),/single-line/)
  await assert.rejects(capture('studio',{keyword:'TODO'}),/open keyword/)
  await assert.rejects(capture('studio',{day:'2025-02-29'}),/calendar/)
  await assert.rejects(capture('studio',{type:'note',keyword:'',title:'TASK Accident',day:''}),/interpreted/)
  assert.equal(read('studio.org'),before)
  await capture('studio',{to,keyword:'OPP_DUE',time:'14:05',title:'Book fair'})
  assert.equal(read('studio.org'),before+'** OPP_DUE Book fair\nSCHEDULED: <2026-12-25 Fri 14:05>\n')
  const saved=await entry('Book fair')
  assert.equal(saved.form.inherited.AREA,'Studio')
  assert.deepEqual(saved.form.terminals,['SUBMITTED'])
  await capture('events',{type:'event',keyword:'EVENT',time:'08:30',title:'Maintenance'})
  assert.match(read('events.org'),/\* EVENT Maintenance\n<2026-12-25 Fri 08:30>\n$/)
  await capture('inbox',{type:'note',keyword:'',day:'',title:'Paper stock'})
  assert.match(read('inbox.org'),/\* Paper stock\n$/)
})

test('Org rescheduling keeps original time range, cookies, inheritance, comments and mixed line endings',async t=>{
  const doc='\ufeff#+TODO: TASK | SENT\r\n* Album :studio:\r\n:PROPERTIES:\n:AREA: West\r\n:END:\n'+
    '** TASK Print 🖼 :plate:\r\nSCHEDULED: <2026-12-25 Fri 09:10-10:00 ++1w -2d> DEADLINE: <2027-01-03 Sun>\n'+
    ':PROPERTIES:\r\n:ID: plate-42\n:END:\r\n# marker\nBody\r\n\n** TASK Keep'
  const {act,entry,read,undo}=await setup(t,(_,write)=>write('studio.org',doc))
  const e=await entry('Print 🖼')
  assert.equal(e.form.inherited.AREA,'West')
  assert.equal(e.form.recurring,true)
  await act(e,'scheduled','2026-12-28')
  assert.equal(read('studio.org'),doc.replace('25 Fri','28 Mon'))
  await undo()
  assert.equal(read('studio.org'),doc)
  await act(await entry('Print 🖼'),'priority','A')
  assert.equal(read('studio.org'),doc.replace('TASK Print','TASK [#A] Print'))
  await act(await entry('Print 🖼'),'priority','')
  assert.equal(read('studio.org'),doc)
})

test('rescheduling records file-requested time logs but refuses an interactive note',async t=>{
  const doc='#+TODO: TASK | CLOSED\n#+STARTUP: logreschedule logdrawer\n* TASK Extra sample :case:\n'+
    'SCHEDULED: <2026-12-25 Fri 12:00 +1d>\n# retain\n'
  const protectedDoc=doc.replace('logreschedule','lognotereschedule').replace('Extra','Protected')
  const {act,entry,read}=await setup(t,(_,write)=>{
    write('studio.org',doc)
    write('events.org',protectedDoc)
  })
  await assert.rejects(act(await entry('Protected sample'),'scheduled','2026-12-27'),/interactive/)
  assert.equal(read('events.org'),protectedDoc)
  await act(await entry('Extra sample'),'scheduled','2026-12-27')
  const changed=read('studio.org')
  assert.match(changed,/SCHEDULED: <2026-12-27 Sun 12:00 \+1d>\n:LOGBOOK:\n- Rescheduled from "\[2026-12-25 Fri 12:00 \+1d\]"/)
  assert.ok(changed.endsWith(':END:\n# retain\n'))
})

test('Org repeat completion updates multiple timestamps, logs and reopens the task, undo restores bytes',async t=>{
  const doc='#+TODO: TASK WAIT | FINISHED\n#+STARTUP: logdrawer logrepeat\n* WAIT Review :red:\r\n'+
    'SCHEDULED: <2026-12-25 Fri 09:00 +1w> DEADLINE: <2026-12-26 Sat +1m>\n'+
    ':PROPERTIES:\r\n:ID: r1\n:REPEAT_TO_STATE: WAIT\r\n:END:\n# preserved\r\n\n* TASK Neighbor'
  const {entry,act,read,undo}=await setup(t,(_,write)=>write('studio.org',doc))
  await act(await entry('WAIT  Review'),'complete','FINISHED')
  const after=read('studio.org')
  assert.match(after,/\* WAIT Review :red:\r\nSCHEDULED: <2027-01-01 Fri 09:00 \+1w> DEADLINE: <2027-01-26 Tue \+1m>\n/)
  assert.match(after,/:ID: r1\n:REPEAT_TO_STATE: WAIT\r\n:LAST_REPEAT: \[/)
  assert.match(after,/:LOGBOOK:[\s\S]*State "FINISHED"\s+from "WAIT"/)
  assert.ok(after.endsWith('# preserved\r\n\n* TASK Neighbor'))
  await undo()
  assert.equal(read('studio.org'),doc)
})

test('native terminal choices, explicit logging, interactive notes and external hooks fail closed',async t=>{
  const doc='#+TODO: TASK NEXT | FINISHED CANCELLED\n#+TODO: EVENT | HELD(@)\n#+STARTUP: logdone\n* EVENT First\n* TASK Second\n'
  const {entry,act,read,save}=await setup(t,(cfg,write)=>{
    write('studio.org',doc)
    cfg.org.inbox.externalCompletion=true
  })
  const e=await entry('First')
  assert.deepEqual(e.form.terminals,['HELD'])
  await assert.rejects(act(e,'complete','FINISHED'),/matching completion/)
  await assert.rejects(act(e,'complete','HELD'),/interactive/)
  assert.equal(read('studio.org'),doc)
  const ext=await entry('Order mounting tape')
  await assert.rejects(act(ext,'complete','DONE'),/hooks/)
  await assert.rejects(save(ext,{kind:'update',text:ext.form.text.replace('TASK','DONE')}),/Use Complete/)
  const task=await entry('Second')
  assert.deepEqual(task.form.terminals,['FINISHED','CANCELLED'])
  await act(task,'complete','FINISHED')
  assert.match(read('studio.org'),/\* FINISHED Second\nCLOSED: \[\d{4}-\d\d-\d\d \w+ \d\d:\d\d\]\n$/)
})

test('active stamps use Emacs character offsets and an explicit target, stale tasks cannot overwrite a file',async t=>{
  const doc='#+TODO: EVENT | HELD\n* EVENT Café 🖼\n<2026-12-25 Fri 08:00>\nOther <2026-12-26 Sat 13:30-15:00 +1w>\n'
  const {entry,act,read,write}=await setup(t,(_,write)=>write('events.org',doc))
  const e=await entry('Café')
  assert.equal(e.form.active.length,2)
  await assert.rejects(act(e,'active','2026-12-28',2),/Select/)
  await act(e,'active','2026-12-28',1)
  assert.equal(read('events.org'),doc.replace('26 Sat','28 Mon'))
  const stale=await entry('Café')
  write('events.org',doc+'External\n')
  await assert.rejects(act(stale,'complete','HELD'),/changed/)
  assert.equal(read('events.org'),doc+'External\n')
})

test('declared settings, missing dates, invalid priority and protected planning lines',async t=>{
  const doc='* TASK Check\n* OPP_DUE Paperwork\nDEADLINE: <2026-12-25 Fri> DEAd text\n'
  const {entry,act,read}=await setup(t,(cfg,write)=>{
    cfg.org.studio.settings.todoSequences=[{open:['TASK','EVENT'],done:['CLOSED']},{open:['OPP_DUE','DEADLINE'],done:['FILED']}]
    write('studio.org',doc)
  })
  const e=await entry('Check',1,0)
  assert.deepEqual(e.form.terminals,['CLOSED'])
  await assert.rejects(act(e,'priority','Z'),/priority/)
  await act(e,'scheduled','2027-03-12')
  assert.match(read('studio.org'),/SCHEDULED: <2027-03-12 Fri>/)
  const before=read('studio.org')
  await assert.rejects(act(await entry('Paperwork'),'deadline','2027-01-01'),/metadata/)
  await assert.rejects(act(await entry('Paperwork'),'complete','FILED'),/metadata/)
  assert.equal(read('studio.org'),before)
})

test('a native task action cannot silently update another record or use a capture as an edit ticket',async t=>{
  const doc='#+TODO: TASK | DONE\n#+PRIORITIES: 1 5 3\n* Parent [0/1]\n** TASK [#4] Review\n'
  const {entry,host,read,act}=await setup(t,(_,write)=>write('studio.org',doc))
  const e=await entry('Review')
  assert.deepEqual(e.form.priorities,['1','5'])
  await assert.rejects(act(e,'complete','DONE'),/another entry/)
  assert.equal(read('studio.org'),doc)
  await act(e,'priority','2')
  assert.equal(read('studio.org'),doc.replace('[#4]','[#2]'))
  const generation=host.state.generation
  const {token}=host.captureTicket(generation,'studio')
  await assert.rejects(host.saveEntry({generation,token,op:{kind:'delete'}}),/capture/)
  await assert.rejects(host.saveEntry({generation,token,op:{kind:'capture',type:'note',keyword:'',title:'X',time:'',day:'',
    to:{alias:'inbox',revision:host.state.sources[0].revision,where:'end'}}}),/Creation file/)
})

test('capture configuration rejects unknown destinations, file paths and read-only sources',async t=>{
  for(const value of [{alias:'../file'},{alias:'inbox',file:'other.org'},{alias:'studio'}]){
    await assert.rejects(daily(t,config=>{
      config.org.studio.editable=false
      config.capture.task=value
    }),/capture destination/)
  }
})
