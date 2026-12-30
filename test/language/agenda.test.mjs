import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {orgLibraryInputs} from '../../dist/org/index.js'
import {ReorgSession, projectReorg, runs, layout} from '../../dist/language/index.js'
import {read,samples} from '../org/support.mjs'
import {leaves,lines} from '../helpers.mjs'
import {main} from '../../language-demo.mjs'

const file=f=>readFileSync(f,'utf8')
const cases='examples/proposed/cases/'
const expected=JSON.parse(file(cases+'expected.json'))
const settings=JSON.parse(file(cases+expected.settings))
const legacy=file('examples/proposed/agenda-cases.reorg')
const modern=file('examples/language/agenda-modern.reorg')
const libraries={org:{text:file('libraries/org.reorg'),revision:'1'}}
const id=r=>JSON.parse(r.record[2])[1]
const section=(tree,name)=>leaves(tree).filter(l=>l.route.at(-1)===name)
const heads=tree=>tree.flatMap(n=>n.kind==='leaf'?[]:[...(n.show?[n]:[]),...heads(n.children)])
const groups=tree=>tree[0].children.filter(g=>g.show)
const outline=tree=>groups(tree).map(g=>[g.label,g.children.filter(s=>s.show).map(s=>[s.label,s.children.map(id)])])
const opts=(descriptors,params={})=>({descriptors,libraries,today:expected.today,params:{...expected.params,...params}})

test('headless cases demo resolves the JavaScript agenda source declaration',async()=>{
  const rows=[],errors=[]
  const status=await main(['--cases','examples/language/agenda-script.reorg'],{
    log:line=>rows.push(line),error:line=>errors.push(line)
  })
  assert.equal(status,0,errors.join('\n'))
  assert.equal(rows.filter(line=>line.trimStart().startsWith('•')).length,38)
  assert.deepEqual(rows.filter(line=>line.endsWith('Send packet Acme, East')),['    • 14:00 Send packet Acme, East'])
})

test('complete legacy and modern agenda on one retained Org generation',async t=>{
  const batch=await read(Object.fromEntries(expected.files.map(([alias,f])=>[alias,{file:cases+f,settings}])))
  const {snapshots,descriptors}=orgLibraryInputs(batch,Object.fromEntries(expected.files))
  const run=(params={},text=legacy)=>projectReorg(snapshots,text,opts(descriptors,params)).tree
  const session=new ReorgSession()
  const initial=session.open('legacy',legacy,snapshots,opts(descriptors))
  const tree=initial.tree, rows=leaves(tree)
  await t.test('all headings, qualified occurrences, exact whitespace and every styled field',()=>{
    assert.deepEqual(initial.warnings.map(w=>w.code),['HINT','HINT'])
    assert.deepEqual(outline(tree),expected.tree)
    assert.equal(heads(tree).length,13)
    assert.equal(rows.length,expected.leaves)
    assert.equal(new Set(rows.map(l=>l.id)).size,rows.length)
    assert.deepEqual(rows.map(l=>l.text),expected.leafText)
    assert.deepEqual(section(tree,'schedule').map(l=>l.text.split('.')[0]),expected.scheduleTimes)
    assert.deepEqual(section(tree,'archive').map(l=>l.computed.shown.day.slice(-2)),expected.archiveDateDays)
    assert.deepEqual(groups(tree)[0].presentation.style,{scale:1.5})
    for (const l of rows) {
      const alias=id(l)[0].toLowerCase()
      assert.equal(l.source,alias)
      assert.deepEqual(l.record,['org',snapshots[alias].key,JSON.stringify(['id',id(l)])])
      const kind=l.route.at(-1)
      assert.deepEqual(l.route,[tree[0].node,['tasks','calendar','archive'].includes(kind)?'category':'daily',kind])
      const styled=[...runs(l.presentation??l.text)].filter(r=>Object.keys(r.style).length)
      const want=kind==='schedule' ? [{style:{tone:'accent'},text:l.text.slice(-18)}] :
        kind==='tasks-today' && expected.strikeInTasksToday.includes(id(l)) ? [{style:{strike:true},text:l.text}] :
        ['tasks','calendar'].includes(kind) ? [{style:{weight:'bold',tone:'accent'},text:l.text.slice(5,20)}] : []
      assert.deepEqual(styled,want)
    }
    assert.equal(rows.filter(l=>id(l)==='A1').length,5)
    assert.equal(section(tree,'schedule').at(-1).computed.timed.time,'14:00')
    assert.equal(section(tree,'archive')[3].computed.ordered.day,'2025-01-09')
    assert.equal(section(tree,'archive')[2].computed.ordered,undefined)
  })
  await t.test('parameter overlays, including independent uncertain fields',()=>{
    for (const change of expected.variants.filter(c=>c.params)) {
      const want=structuredClone(expected.tree)
      const other=run(change.params)
      if (change.omit) {
        want[1][1].pop()
        want[2][1].pop()
        assert.equal(heads(other).length,11)
      } else {
        want[0][1][0][1]=change.due
        want[1][1][2][1]=change.alphaArchive
        assert.ok(section(other,'archive')[3].text.startsWith(' '.repeat(20)+'Scheduled only'))
        assert.ok(section(other,'archive')[0].text.endsWith(change.clockSuffix.A7))
        assert.deepEqual(outline(run({'scheduledField':true})),want)
        assert.deepEqual(section(run({'scheduledField':true}),'archive').map(l=>l.text).slice(0,3),
          section(tree,'archive').map(l=>l.text).slice(0,3))
      }
      assert.deepEqual(outline(other),want)
      assert.equal(leaves(other).length,change.leaves)
    }
    const clock=run({'clockField':true})
    assert.deepEqual(outline(clock),expected.tree)
    assert.deepEqual(leaves(clock).map(l=>l.text),rows.map(l=>l.text+
      (l.route.at(-1)==='archive' && id(l)==='A7'?'0:45':'')))
  })
  await t.test('B and F only on the day heading, both round trips',()=>{
    for (const row of [...heads(tree),...rows]) {
      session.focus(row)
      assert.deepEqual(session.actions().map(a=>[a.key,a.scope,a.label]),row.node==='daily'?
        [['B','heading','Previous day'],['F','heading','Next day']]:[])
    }
    for (const variant of expected.variants.filter(c=>c.key)) {
      session.focus(groups(session.current.tree)[0])
      const adjacent=session.press(variant.key)
      assert.equal(leaves(adjacent.tree).length,variant.leaves)
      assert.deepEqual(outline(adjacent.tree),[variant.replaceFirst,...expected.tree.slice(1)])
      session.focus(groups(adjacent.tree)[0])
      assert.deepEqual(session.press(variant.key==='B'?'F':'B').tree,tree)
    }
    const today=projectReorg(snapshots,legacy,{today:expected.today,descriptors}).tree
    assert.equal(groups(today)[0].key,expected.today)
    assert.deepEqual(section(today,'schedule').map(l=>[id(l),l.text.split('.')[0]]),[['A1','12:00pm']])
    assert.deepEqual(section(today,'tasks-today').map(id),['A1','A3','B2','B1'])
  })
  await t.test('no matches, retained outer groups, archived and scheduled only',()=>{
    assert.deepEqual(lines(run({files:['x']})),[])
    const just=(orgId,params={})=>projectReorg({a:{...snapshots.a,
      records:snapshots.a.records.filter(r=>r.fields.orgId===orgId)}},legacy,opts(descriptors,params)).tree
    assert.deepEqual(outline(just('A11')),[['Monday, Jan.  6, 2025',[]],['Alpha',[['—TASKS—',['A11']]]]])
    assert.deepEqual(outline(just('A8')),[['Alpha',[['—ARCHIVE—',['A8']]]]])
    assert.deepEqual(outline(just('A12')),[['Alpha',[]]])
    assert.deepEqual(outline(just('A12',{'scheduledField':true})),[['Alpha',[['—ARCHIVE—',['A12']]]]])
    assert.deepEqual(outline(just('A6'))[0][1],[['--DEADLINES--',['A6']]])
  })
  await t.test('JavaScript agenda matches modern hierarchy, order, records and date navigation',()=>{
    const script=file('examples/language/agenda-script.reorg')
    const original=new ReorgSession(),translated=new ReorgSession()
    const same=(a,b)=>{
      assert.deepEqual(outline(a.tree),outline(b.tree))
      assert.deepEqual(leaves(a.tree).map(l=>l.record),leaves(b.tree).map(l=>l.record))
      assert.deepEqual(a.state,b.state)
    }
    const fileGroups=[expected.files.map(([alias])=>alias)]
    for(const params of [{},{files:['x']},{files:['b']},{files:['b','a']},{cutoff:'2025-01-06'}]){
      const options=opts(descriptors,params)
      same(original.open('a',modern,snapshots,options),translated.open('b',script,snapshots,{...options,fileGroups}))
      for(const [a,b] of [['n','n'],['p','p'],['t','0'],['a','v']])same(original.press(a),translated.press(b))
    }
    same(original.open('a',modern,snapshots,opts(descriptors,{files:['a']})),
      translated.open('b',script,snapshots,{...opts(descriptors),fileGroups:[['a']]}))
  })
  await t.test('modern policy, displayed time, local totals, selectable cutoff and commands',()=>{
    const v=session.open('modern',modern,snapshots,opts(descriptors))
    const actual=outline(v.tree)
    assert.deepEqual(actual.map(([name])=>name),['Monday, 6 January 2025  Earlier  Later','Alpha','beta'])
    assert.deepEqual(actual.map(([,s])=>s.map(([,ids])=>ids)),[
      [['A1','A2','A6','B1'],['B6','A2','A5','A1','B1'],['A1','A3','A7','A5','A4','B2','B1','B6'],['A1','A2','B2','B6']],
      [['A1','A3','A11','A2'],['A4','A5','A6'],['A7','A12','A9','A8']],
      [['B2','B3'],['B1'],['B5','B6','B4']]])
    assert.deepEqual(section(v.tree,'schedule').map(l=>l.text.slice(0,5)),['08:00','10:30','11:00','14:00','15:00'])
    assert.equal(section(v.tree,'archive')[0].text,'2025-01-06 Completed 0h 45m')
    const long=section(v.tree,'archive')[3]
    assert.ok(layout(long.presentation,38)[0].includes('…'))
    assert.ok(long.text.includes('for truncation'))
    assert.deepEqual(section(run({cutoff:'2025-01-06'},modern),'carry').map(id),['B2'])
    assert.equal(session.press('p').state.cursor,'2025-01-05')
    assert.deepEqual(session.press('n').tree,v.tree)
    assert.equal(session.press('t').state.cursor,expected.today)
    assert.equal(section(session.press('a').tree,'archive').length,0)
    assert.equal(section(session.press('a').tree,'archive').length,7)
    const empty=session.open('empty',modern,snapshots,opts(descriptors,{files:['x']}))
    assert.equal(heads(empty.tree).length,1)
    assert.equal(leaves(empty.tree).length,0)
    session.focus(groups(empty.tree)[0])
    assert.equal(session.dispatch(session.actions().find(a=>a.label==='Later')).state.cursor,'2025-01-07')
    assert.deepEqual(session.press('p').tree,empty.tree)
  })
  await t.test('agenda points retain physical tokens through selection and repeated expansion',()=>{
    const text=`view points {
      use org as o
      from ["a"]
      where .orgId === "A1"
      expand point = o["agenda-points"](record)
      expand copy = [1,2]
      measure tokens = count(objects(point))
      measure copies = count(rows)
    }`
    const [root]=projectReorg(snapshots,text,{libraries}).tree
    const events=snapshots.a.records[0].fields.events
    assert.deepEqual(root.summary,{tokens:5,copies:10})
    const origins=root.children.filter((_,i)=>i%2===0).map(l=>l.history[0].origin)
    assert.deepEqual(origins.map(o=>events[o.path[1]].kind),['active','active','active','deadline','scheduled'])
    assert.ok(origins.every(o=>o.spans.length && o.path[2]==='tokens' && o.path[3]===0))
  })
  await t.test('deadline status and theme token agree on all boundaries',()=>{
    const text=file('examples/language/deadlines.reorg')
    for (const [date,word,tone] of [['2025-01-05','Upcoming','success'],['2025-01-06','Due today','warning'],
      ['2025-01-07','Overdue','danger']]) {
      const rows=leaves(run({date},text))
      assert.deepEqual(rows.map(id),['B1','A6','A1','A11'])
      assert.equal(rows[0].text,word+' · 2025-01-06 · Public talk')
      assert.equal(rows[0].presentation.children[0].style.tone,tone)
    }
  })
})

test('physical duplicates, timed pair alone, absent time and midnight',async t=>{
  const files=samples(t,{probe:`#+PROPERTY: STATUS active
* TASK Repeat
<2025-01-06 Mon 14:00> <2025-01-06 Mon 14:00>
* EVENT Pair
<2025-01-05 Sun 15:00>--<2025-01-07 Tue 19:00>
* EVENT No time
<2025-01-06 Mon>
* EVENT Midnight
<2025-01-06 Mon> <2025-01-06 Mon 00:00>
`})
  const batch=await read({probe:{file:files.probe,settings}})
  const {snapshots,descriptors}=orgLibraryInputs(batch,{probe:'Test.org'})
  for (const text of [legacy,modern]) {
    const tree=projectReorg(snapshots,text,opts(descriptors)).tree
    assert.equal(section(tree,'tasks-today').length,4)
    const schedules=section(tree,'schedule')
    assert.deepEqual(schedules.map(l=>l.computed.timed.time),text===legacy?['14:00','00:00']:['00:00','14:00'])
    const dup=schedules.find(l=>l.text.includes('Repeat')).computed.active
    assert.equal(dup.length,2)
    assert.notEqual(dup[0],dup[1])
    assert.equal(schedules.some(l=>l.text.includes('Pair')),false)
  }
})
