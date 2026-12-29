import test from 'node:test'
import assert from 'node:assert/strict'
import {ReorgSession,evaluate,compileReorg,projectReorg,readReorg,LanguageError} from '../../dist/language/index.js'
import {workspaceFields} from '../../dist/language/fields.js'
import {RetainedInputs} from '../../dist/data.js'
import {freeze,record,snapshot,lines,leaves} from '../helpers.mjs'

const data=freeze({s:snapshot([
  record(1,{title:'Order #ink #art',todo:'TASK',properties:{RATE:'48','FILE-CODE':'blue'},path:['N','Desk'],hours:1.5,
    events:[{minutes:10},{minutes:20}],tags:['red','red'],nil:null},[{path:['events',1],objectId:'second'}]),
  record(2,{title:'Print #art',todo:'TASK',properties:{RATE:'3'},path:['N','Lab'],hours:2,events:[],tags:[]}),
  record(3,{title:'Review',todo:'DONE',properties:{},path:['S'],hours:1,events:[],tags:[]})
])})
const view=(body,from='all')=>'view "Print jobs" { from '+from+'\n'+body+'\n}'
const run=(body,opts={})=>projectReorg(data,view(body),opts).tree
const result=body=>lines(run(body))
const hashtags='field hashtags: String[] = capture(.title, /#(\\w+)/g, 1)\n'

test('JS view • multiple hashtag memberships, first item sorting, explicit drill and reusable axis',()=>{
  assert.deepEqual(result(hashtags+'where .todo === "TASK" group .@hashtags order key sort .title format .@hashtags'),
    [['art','art','art'],['ink','ink']])
  assert.deepEqual(result(hashtags+'sort .hashtags[0], .title format .title'),['Print #art','Order #ink #art','Review'])
  assert.deepEqual(result('group .!path format .title'),[['N',['Desk','Order #ink #art'],['Lab','Print #art']],['S','Review']])
  assert.deepEqual(result('field topics { from .title match /#(\\w+)/g capture 1 type String[] } format .topics.join("/")'),
    ['ink/art','art',''])
})

test('JS view • .@ accepts mixed single values and arrays without losing positions',()=>{
  const values=['work',['work','work',null],false,0,'',null,[]]
  const inputs=freeze({s:snapshot([...values.map((tags,i)=>record(i,{tags})),record(7,{})])})
  const rows=leaves(projectReorg(inputs,view('format .@tags ?? "none"')).tree)
  assert.deepEqual(rows.map(r=>r.history[0].value),['work','work','work',null,false,0,''])
  assert.deepEqual(rows.map(r=>r.history[0].origin.path),
    [['tags'],['tags',0],['tags',1],['tags',2],['tags'],['tags'],['tags']])
  assert.deepEqual(result('group .@todo format .@todo'),[['TASK','TASK','TASK'],['DONE','DONE']])
})

test('JS view • .@ binds one whole object and explicit expand and drill remain strict',()=>{
  assert.deepEqual(result('field owner = .properties group .@owner.RATE format .title'),
    [['48','Order #ink #art'],['3','Print #art']])
  const rows=leaves(run('group .@tags format .@properties.RATE'))
  assert.deepEqual(rows.map(r=>r.text),['48','48'])
  assert.equal(rows[0].history[1].objectKey,rows[1].history[1].objectKey)
  for(const body of ['expand item = .title','group .!title'])
    assert.throws(()=>run(body),e=>e.diagnostic.code==='COLLECTION')
})

test('JS view • functions, typed forward dependencies, lexical capture, parameters and template strings',()=>{
  const t=view('param factor: Number = 2\nfunction fee(x) { const round = n => Math.round(n); return round(x) }\n'+
    'field price: Number = fee(.rate * .hours) description "Amount"\nfield rate = Number(.properties.RATE)\n'+
    'let scale = .hours * factor\nwhere .price != null\n'+
    'let minutes = .events.map(e => e.minutes * scale).reduce((a, b) => a + b, 0)\n'+
    'format `${.price.toFixed(2)} / ${minutes} · ${.properties["FILE-CODE"] ?? "no code"}`')
  assert.deepEqual(lines(projectReorg(data,t).tree),['72.00 / 90 · blue','6.00 / 0 · no code'])
  assert.deepEqual(lines(projectReorg(data,t,{params:{factor:1}}).tree),['72.00 / 45 · blue','6.00 / 0 · no code'])
  assert.equal(data.s.records[0].fields.price,undefined)
})

test('JS view • nested selectors preserve clock object identity, constructed values are distinct',()=>{
  const t=run('field chosen = .events.filter(e=>e.minutes>10).slice(-1)\n'+
    'expand tag = .tags expand clock = .chosen measure a = sum(objects(clock), clock.minutes) measure b = count(rows)')
  assert.deepEqual([t[0].summary.a,t[0].summary.b],[20,2])
  assert.deepEqual(leaves(t).map(l=>l.history[1].origin.objectId),['second','second'])
  const rows=leaves(run('field made = .events.map(e=>({minutes:e.minutes})) expand clock = .made'))
  assert.equal(rows[1].history[0].origin,undefined)
  assert.notEqual(rows[1].history[0].objectKey,leaves(t)[0].history[1].objectKey)
})

test('JS view • missing, null, short circuits, comparisons and calendar operations',()=>{
  assert.deepEqual(result('where .nil === null && .unknown === undefined && !Boolean(.unknown) format .title'),['Order #ink #art'])
  assert.deepEqual(result('where .nil == null format false && (1 / 0) ? "oops" : "ok"'),['ok','ok','ok'])
  assert.deepEqual(result('where .todo === "DONE" format Date("2024-02-28").addDays(1).format("%Y-%m-%d")'),['2024-02-29'])
  assert.deepEqual(result('format .title.split(" ")[0].toUpperCase().slice(0, 3)'),['ORD','PRI','REV'])
  assert.deepEqual(result('format lookup(.todo, {TASK:"Open", DONE:"Closed"})'),['Open','Open','Closed'])
  assert.deepEqual(result('format ((x)=>{ const s=x.toLowerCase(); return s.trim() })(.todo)'),['task','task','done'])
  assert.deepEqual(result('where /ink/i.test(.title) format .title.match(/#\\w+/g).join(", ")'),['#ink, #art'])
})

test('JS view • local declarations derive only on selected sources, Lisp compatibility and isolation',()=>{
  const sources={...data,ignored:snapshot([record(1,{title:1})],'ignored')}
  const batch=new RetainedInputs(sources)
  const defs=[{name:'prefix',type:'String',expr:'.title.slice(0,3)',source:'s'}]
  const custom=workspaceFields(batch,defs)
  assert.equal(custom.records.get('ignored')[0].fields.prefix,undefined)
  const t=view('field short = .title.slice(0,1) format .prefix + .short','["s"]')
  assert.deepEqual(lines(projectReorg(custom,t).tree),['OrdO','PriP','RevR'])
  const native='(view v (field short ".title.slice(0,1)" "String") (from ["s"]) (format .short))'
  assert.deepEqual(lines(projectReorg(batch,native).tree),['O','P','R'])
  assert.equal(batch.records.get('s')[0].fields.prefix,undefined)
  assert.equal(custom.records.get('s')[0].fields.short,undefined)
  assert.equal(evaluate(data,view('field code = record["title"]'),{}).inputs.s.records[0].fields.code,'Order #ink #art')
})

test('JS view • comments, delimiter trivia, expression spans and source errors',()=>{
  const t='/* intro */\nview "Print" {\n from all\n group .todo // keep\n sort .title, .hours /* ok */\n format .title\n}'
  const d=readReorg(t)
  assert.deepEqual(d.script.children.map(c=>t.slice(c.value,c.end)),['all','.todo','.title, .hours','.title'])
  const c=d.script.children[1]
  const edited=t.slice(0,c.value)+'.title'+t.slice(c.end)
  assert.match(edited,/group \.title \/\/ keep\n sort/)
  assert.equal(compileReorg(edited).document.text,edited)
  assert.throws(()=>compileReorg(t.replace('sort .title','sort nonexistent')),e=>e.diagnostic.line===5)
})

test('JS view • command targets see template fields and updates rederive from the base batch',()=>{
  const session=new ReorgSession()
  const v=session.open('target',view('field cap = .title.toUpperCase() state chosen: String = "" '+
    'command pick "Pick" key "p" { chosen = target.record.cap } format chosen || .title'),data)
  session.focus(leaves(v.tree)[1])
  assert.equal(session.press('p').state.chosen,'PRINT #ART')
  assert.deepEqual(result('function show(x){if(x>1){return "long"} return "short"} format show(.hours)'),['long','long','short'])
  assert.deepEqual(result('format (.noSuchValue ?? null) === null ? "yes" : "no"'),['yes','yes','yes'])
  assert.deepEqual(result('format .hours > 1 ? 1 : 0'),['1','1','0'])
})

test('JS view • adapter scope, repeated reads and qualified record identity',()=>{
  const sources={...data,unrelated:snapshot([record(1,{title:123})],'diff','other')}
  const batch=new RetainedInputs(sources)
  const overlay=workspaceFields(batch,[{name:'firstWord',expr:'.title.split(" ")[0]',adapter:'test'}])
  assert.equal(overlay.records.get('s')[0].fields.firstWord,'Order')
  assert.equal(overlay.records.get('unrelated')[0].fields.firstWord,undefined)
  const t='view All { from all format .firstWord ?? String(.title) }'
  assert.deepEqual(lines(projectReorg(overlay,t).tree),['Order','Print','Review','123'])
  assert.deepEqual(projectReorg(overlay,t),projectReorg(overlay,t))
})

test('JS view • cycles, collisions, invalid metadata and invalid capture groups fail closed',()=>{
  for(const body of ['field a = .b field b = .a','field a = .a','field a = record["a"]',
    'field title = "override"','field a: Number = .title','field a: Date = "2023-02-29"',
    'field a = 1 field a = 2','field a = capture(.title, /(a)/g, 4)','field a = .title.match(/(a)\\1/g)',
    'field a = .title.match(/a(?=b)/g)','field a = __reRecord','field a = record'])
    assert.throws(()=>run(body),LanguageError,body)
})

test('JS view • budgets, no dynamic evaluation, prototype access or mutation',()=>{
  for(const expr of ['new Date()', 'globalThis.fetch("x")', 'eval("x")', 'import("x")', 'process.exit()', 'this',
    '.title = "oops"', '(()=>{while(true){} })()', 'record.constructor.constructor("return 1")()'])
    assert.throws(()=>run('format '+expr),LanguageError,expr)
  assert.deepEqual(result('format .properties.constructor ?? "absent"'),['absent','absent','absent'])
  assert.throws(()=>run(hashtags,{limits:{entries:1}}),e=>e.diagnostic.code==='LIMIT')
  assert.throws(()=>run(hashtags,{cancelled:()=>true}),e=>e.diagnostic.code==='CANCELLED')
  assert.throws(()=>run('function recurse(x){return recurse(x)} format recurse(1)'),e=>e.diagnostic.code==='LIMIT')
})


test('recursive groups share incoming rows and inherit presentation independently',()=>{
  const tree=run(`
    format .title
    group "Today" {
      where .todo === "TASK"
      group "Long" { where .hours > 1.5 }
      group "All" { sort .title }
    }
    group .todo as status {
      order key
      group "Items" { format status.key + ": " + .title }
    }
    group { where .todo === "DONE" }
  `)
  assert.deepEqual(lines(tree),[
    ['Today',['Long','Print #art'],['All','Order #ink #art','Print #art']],
    ['DONE',['Items','DONE: Review']],['TASK',['Items','TASK: Order #ink #art','TASK: Print #art']],
    'Review'
  ])
  assert.equal(new Set(leaves(tree).map(r=>r.id)).size,7)
})

test('group block expansion stays local, binds once and preserves drill paths',()=>{
  const tree=run(hashtags+`
    group .@hashtags {
      order key
      measure n = count(rows)
      heading key + " " + String(total.n)
      group .todo { format .@hashtags }
    }
    group .!path { format .title }
  `)
  assert.deepEqual(lines(tree),[['art 2',['TASK','art','art']],['ink 1',['TASK','ink']],
    ['N',['Desk','Order #ink #art'],['Lab','Print #art']],['S','Review']])
  assert.deepEqual(leaves(tree).slice(0,3).map(r=>r.history.length),[1,1,1])
})

test('fixed groups retain calculated empty headings and scoped totals',()=>{
  const tree=run(`
    param day: Date = today()
    group dateLabel(day) {
      where false
      keepEmpty
      measure n = count(rows)
      heading key + " / " + String(total.n)
    }
    group "Invisible" { where false }
    group .todo { where false keepEmpty }
  `,{today:'2025-01-06'})
  assert.deepEqual(lines(tree),[['Monday, 6 January 2025 / 0']])
  assert.deepEqual(result('group "Empty parent" { where false group "Fresh" { from ["s"] format .title } }'),
    [['Empty parent',['Fresh','Order #ink #art','Print #art','Review']]])
})

test('recursive group clauses expose accurate source spans and preserve earlier syntax',()=>{
  const src=view('group .todo as stateGroup { /* nested */ group "Titles" {format .title} } group {}')
  const [outer,anonymous]=readReorg(src).script.children.slice(1)
  assert.equal(src.slice(outer.value,outer.end),'.todo')
  assert.equal(src.slice(outer.children[0].from,outer.children[0].to),'group "Titles" {format .title}')
  assert.equal(src.slice(anonymous.value,anonymous.end),'')
  assert.deepEqual(result('format .title group "T" { group .todo { order key } } group {where false}'),
    result('format .title section "T" { branch { group .todo order key } } branch {where false}'))
  assert.deepEqual(run('group .todo { group .hours }'),run('group .todo { group .hours {} }'))
  assert.throws(()=>compileReorg(view('group .todo { group .hours format .title }')),/Conflicting group/)
  assert.throws(()=>compileReorg(view('group .todo { where true from ["s"] }')),/Put from first/)
  assert.throws(()=>compileReorg(view('group .todo { where true')),/Expected/)
})

test('format joins adjacent values literally and preserves nested JavaScript and expansions',()=>{
  assert.deepEqual(result('format .todo " | " .title'),['TASK | Order #ink #art','TASK | Print #art','DONE | Review'])
  assert.deepEqual(result('format .title "(" .properties.RATE ")" .missing'),['Order #ink #art(48)','Print #art(3)','Review()'])
  assert.deepEqual(result('format .todo.toLowerCase () " " .title.slice (0, 3)'),['task Ord','task Pri','done Rev'])
  assert.deepEqual(result('format .todo (.properties.RATE ?? "?")'),['TASK48','TASK3','DONE?'])
  assert.deepEqual(result('format .@events.minutes " / " .title.slice(0, 5)'),['10 / Order','20 / Order'])
  assert.deepEqual(result('format (.tags .join(", ") || "—") " " .todo'),['red, red TASK','— TASK','— DONE'])
  assert.deepEqual(result('format .todo === "DONE" ? "✓" : "•" " " .title'),['• Order #ink #art','• Print #art','✓ Review'])
})

test('format shorthand preserves column layout, styles, and text when a condition is false',()=>{
  const render=spec=>leaves(run('style finished = {strike: true}\nformat '+spec)).map(l=>[l.text,l.presentation])
  const actual=render(`
    .todo.toUpperCase():8 center warning when .todo === "TASK", // state
    .title finished when .todo === "DONE",
    .path[0] " " .properties.RATE:16 right ellipsis muted,
    (.hours ?? 0).toFixed(2):6 clip bold blue`)
  assert.deepEqual(actual,render(`[
    column(.todo.toUpperCase(), {width: 8, align: "center", style: .todo === "TASK" ? warning : normal}),
    column(.title, {style: .todo === "DONE" ? finished : normal}),
    column(\`\${.path[0]} \${.properties.RATE}\`, {width: 16, align: "right", overflow: "ellipsis", style: muted}),
    column((.hours ?? 0).toFixed(2), {width: 6, overflow: "clip", weight: "bold", color: "blue"})
  ]`))
  assert.equal(actual[2][0],'DONE Review S  1.00')
  assert.deepEqual(leaves(run('format .title bold when .todo === "DONE"')).map(r=>r.presentation.style),[{},{},{weight:'bold'}])
})

test('headings accept columns and preserve inline action targets',()=>{
  const group=spec=>run(`state count: Number = 0
    command next "Next" key "n" { count = count + 1 }
    group .todo { heading ${spec} order key format .title }`)[0].children[0]
  const actions='span(emphasis, key) "  " action(next, "Next")'
  assert.deepEqual(group(actions).presentation,group('line(span(emphasis, key), "  ", action(next, "Next"))').presentation)
  const header=group(actions+', "Total " count:10 right')
  assert.equal(header.label,'DONE  Next Total 0')
  assert.equal(header.presentation.children[0].children[2].kind,'action')
  assert.equal(header.presentation.children[1].align,'right')
})

test('format modifier errors identify malformed columns',()=>{
  for(const [spec,message] of [
    ['.title:0',/column width/],['.title:3.5',/column width/],['.title:3:4',/one width/],
    ['.title right left',/one alignment/],['.title clip wrap',/one overflow/],
    ['.title when .isDone',/after a style/],['.title:8 unknown',/format modifier/],
    ['.title,',/after the comma/],['.title, group .todo {}',/after the comma/]
  ])assert.throws(()=>compileReorg(view('format '+spec)),message,spec)
})

test('readable sort clauses preserve local group order, row order and comparator behavior',()=>{
  assert.deepEqual(result('group .todo { sort groups ascending sort .hours descending }'),
    [['DONE','Review'],['TASK','Print #art','Order #ink #art']])
  assert.deepEqual(result('group .todo { sort groups descending sort .title }'),
    result('group .todo { order key desc sort .title format .title }'))
  assert.deepEqual(result('const states = ["DONE"] sort .todo by states, .hours descending'),
    ['Review','Print #art','Order #ink #art'])
  assert.deepEqual(result('group .todo { sort groups by ["DONE", "TASK"] }'),
    [['DONE','Review'],['TASK','Order #ink #art','Print #art']])
  const fn='function rev(a,b) {return a>b ? -1 : a<b ? 1 : 0} '
  assert.deepEqual(result(fn+'group .todo { sort groups using rev sort .title using rev }'),
    [['TASK','Print #art','Order #ink #art'],['DONE','Review']])
  assert.deepEqual(result('group .todo { sort groups key.toLowerCase() descending }'),
    result('group .todo { order key.toLowerCase() desc }'))
})

test('membership uses list values with normal precedence and leaves text and identifiers alone',()=>{
  assert.deepEqual(result('const open = ["TASK"] where .todo in open && .hours not in [2]'),['Order #ink #art'])
  assert.deepEqual(result('where .todo not /* skip */ in ["TASK"] || "red" in .tags'),
    ['Order #ink #art','Review'])
  assert.deepEqual(result('where .absent not in ["DONE"] && 0 in [false,0] format "not in"'),['not in','not in','not in'])
  assert.deepEqual(result('where 0 in ["x"] || 1 in ["1"]'),[])
  assert.deepEqual(result('field open = .todo in ["TASK"] where .open'),['Order #ink #art','Print #art'])
  assert.throws(()=>run('where .todo in "TASK"'),/array|vector/i)
})

test('default labels and final groups work across mixed records and explicit overrides',()=>{
  const input=freeze({s:snapshot([record(1,{title:'T',name:'N'}),record(2,{filename:'F'}),record(3,{name:'N'}),record(4,{})])})
  assert.deepEqual(lines(projectReorg(input,view('')).tree),['T','F','N','4'])
  assert.deepEqual(run('group .todo'),run('group .todo {}'))
  assert.deepEqual(run('group .!path;'),run('group .!path {}'))
  assert.deepEqual(result('format .title.toUpperCase() group .todo'),
    [['TASK','ORDER #INK #ART','PRINT #ART'],['DONE','REVIEW']])
})

test('inline totals distinguish records and occurrences, with the same basis checks as named measures',()=>{
  assert.deepEqual(result('group .@tags { heading key " " count() "/" count(rows) " " sum(.hours) "/" sum(rows, .hours) }'),
    [['red 1/2 1.5/3','Order #ink #art','Order #ink #art']])
  assert.deepEqual(result('group .todo { sort groups count(records) ascending heading key " " count() }'),
    [['DONE 1','Review'],['TASK 2','Order #ink #art','Print #art']])
  assert.deepEqual(result('expand event = .events group .todo { heading duration(sum(objects(event), event.minutes)) }'),
    [['0h 30m','Order #ink #art','Order #ink #art']])
  assert.throws(()=>run('expand event = .events group .todo { heading sum(event.minutes) }'),/Record sum depends/)
})

test('inputs infer constrained types and day navigation uses real commands and host dates',()=>{
  const session=new ReorgSession(),opts={today:'2024-02-29',params:{date:'2024-03-01'}}
  const template=view('param date = today() state cursor = date state visible = true param size = 3 param tags = ["red"] navigate cursor by day format cursor')
  const first=session.open('days',template,data,opts)
  assert.deepEqual({...first.state},{cursor:'2024-03-01',visible:true})
  assert.equal(session.press('p').state.cursor,'2024-02-29')
  assert.equal(session.press('n').state.cursor,'2024-03-01')
  assert.equal(session.press('0').state.cursor,'2024-02-29')
  session.open('custom',view('navigate cursor by day { previous "b" next "f" today "t" } format cursor'),data,{today:opts.today})
  assert.equal(session.press('b').state.cursor,'2024-02-28')
  assert.equal(session.press('f').state.cursor,'2024-02-29')
  assert.equal(session.press('t').state.cursor,'2024-02-29')
  assert.throws(()=>run('param date = today()', {today:opts.today,params:{date:'2024-02-30'}}),/Invalid civil/)
  assert.throws(()=>run('param flag = false',{params:{flag:'false'}}),/Expected Bool/)
  assert.throws(()=>run('state cursor = "2024-01-02" navigate cursor by day'),/requires a Date/)
  assert.throws(()=>run('param value = null'),/explicit type/)
})
