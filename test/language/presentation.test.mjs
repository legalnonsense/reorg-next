import {compilePlan,projectPlan} from './plan.mjs'
import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {projectReorg,ReorgSession,runs,plainText,layout,LanguageError} from '../../dist/language/index.js'
import {read} from '../org/support.mjs'
import {snapshot,record,lines,leaves} from '../helpers.mjs'

const readText=f=>readFileSync('examples/'+f,'utf8')
const proposed=f=>readText('proposed/'+f+'.reorg')
const example=f=>readText('language/'+f+'.reorg')
const json=f=>JSON.parse(readText(f+'.json'))
const data={s:snapshot([record(1,{title:'One'})])}
const view=(body,defs='')=>'(view v '+defs+' (from ["s"]) '+body+')'
const run=(body,defs='',opts={})=>projectPlan(data,view(body,defs),opts).tree
const format=(expr,defs,opts)=>leaves(run('(format '+expr+')',defs,opts))[0]
const tools={libraries:{'studio-tools':{text:proposed('studio-tools'),revision:'1'}}}
const fails=(code,fn)=>assert.throws(fn,e=>e instanceof LanguageError && e.diagnostic.code===code)

test('nested named styles, conditional override, literal markup, exported reusable formatter',()=>{
  const theme=`library theme {
    export style outer = {tone:"warning", background:"accent", weight:"bold", scale:1.25, italic:true, underline:true, strike:true, border:true}
    export function wrap(x) { return span(outer, "[", x, "]") }
  }`
  const defs='(use theme as t) (style inner :tone danger :weight normal :scale 0.75 :strike false :border false)'
  const leaf=format('(t/wrap (span (if (= .title "One") inner muted) "<script>"))',defs,
    {libraries:{theme:{text:theme,revision:'1'}}})
  const outer={tone:'warning',background:'accent',weight:'bold',scale:1.25,italic:true,underline:true,strike:true,border:true}
  assert.equal(leaf.text,'[<script>]')
  assert.deepEqual([...runs(leaf.presentation)],[
    {text:'[',style:outer},{text:'<script>',style:{...outer,tone:'danger',scale:0.75,weight:'normal',strike:false,border:false}},
    {text:']',style:outer}])
  const portable=JSON.parse(JSON.stringify(leaf.presentation))
  assert.equal(plainText(portable),leaf.text)
  assert.deepEqual(portable,leaf.presentation)
  assert.equal(format('(line missing "" null (span normal .absent))').text,'')
})

test('grapheme-aware padding and truncation, including clipped suffix, combining marks and ZWJ',()=>{
  const family='👨‍👩‍👧‍👦', accent='e\u0301'
  for (const [input,expected] of [
    ['(pad-left "x" 3 "'+accent+'")',accent+accent+'x'],
    ['(pad-right "'+family+'" 3 ".")',family+'..'],
    ['(pad-left "long" 1)','long'],['(pad-right "" 3)','   '],
    ['(truncate "'+accent+family+'abc" 3 "…")',accent+family+'…'],
    ['(truncate "abc" 1 "'+family+'..")',family],
    ['(truncate "a" 0 "...")',''],['(truncate "abc" 3 "...")','abc']
  ]) assert.equal(format(input).text,expected)
  fails('WIDTH',()=>format('(pad-left "x" 2 "ab")'))
  fails('WIDTH',()=>format('(truncate "x" -1 "")'))
  fails('LIMIT',()=>format('(pad-left "x" 9007199254740991)'))
})

test('exact headless layout, residual flex units, minimum widths, multiline cells and full search text',()=>{
  const leaf=format(`(lines (line "Top")
    (row (cell 4 right clip "a\\nbc")
         (cell (flex 1 2) center ellipsis "abcdefgh")
         (cell (flex 2 2) left wrap "12345678"))
    (row (cell 3 center clip "o") (cell 2 left clip "e" (span emphasis "́") "xy")))`)
  assert.equal(leaf.text,'Top\na\nbc abcdefgh 12345678\no éxy')
  assert.deepEqual(layout(leaf.presentation,15),['Top','   a abc… 12345','  bc      678  ',' o  éx'])
  assert.deepEqual(layout(leaf.presentation,0).slice(1,3),['   a a… 12','  bc    34'])
  assert.equal(plainText(leaf.presentation).includes('efgh'),true)
  assert.equal(layout(leaf.presentation,15).join('').includes('efgh'),false)
  assert.deepEqual(layout(format('(row (cell (flex 1 0) left ellipsis "hidden"))').presentation,0),[''])
})

for (const [body,defs,code] of [
  ['','(style a :tone blue)','STYLE'],['','(style a :scale 2.1)','STYLE'],
  ['','(style a :weight bold :weight normal)','DUPLICATE'],['','(style a :italic yes)','STYLE'],
  ['','(style a :css "x")','STYLE'],['','(style a :background "danger")','STYLE'],
  ['(format (row "x"))','','TYPE'],['(format (line (line "x")))','','TYPE'],
  ['(format (span "bad" "x"))','','TYPE'],['(compute [x (span muted "v")])','','TYPE'],
  ['(group g (line "key"))','','TYPE'],['(format (cell 3 left clip "x"))','','TYPE'],
  ['(format (row (cell 0 center wrap "x")))','','WIDTH'],
  ['(format (row (cell 1 base wrap "x")))','','CELL'],
  ['(format (row (cell (flex -1 0) left clip "x")))','','WIDTH'],
  ['(section s "x" (keep-empty) (hide))','','PARTITION'],
  ['(section s "x" (heading "y"))','','PARTITION'],
  ['(section s "x" (order key))','','PARTITION'],
  ['(section s "x" (scope t))','','PARTITION'],
  ['(section s "x" (group t 1))','','PARTITION'],
  ['(drill d items []) (keep-empty)','','PARTITION']
]) test('invalid display '+body+defs,()=>fails(code,()=>compilePlan(view(body,defs))))

test('presentation is opaque, bounded and cannot smuggle actions in hidden headings or forged JSON',()=>{
  fails('TYPE',()=>format('(span {"tone" "danger"} "bad")'))
  fails('TYPE',()=>format('((fn [x] (line x)) {"kind" "action" "command" "inc"})'))
  fails('BINDING',()=>run('(group g 1) (heading (action inc "go")) (hide)',
    '(state a Int 0) (command inc "x" (set a 1))'))
  fails('LIMIT',()=>format('(grow 20 "")','(defn grow [n v] (if (= n 0) v (grow (- n 1) (span muted v v))))',
    {limits:{entries:500}}))
  fails('LIMIT',()=>format('(line "abc")','',{limits:{item:4}}))
  fails('LIMIT',()=>format('(line "abc")','',{limits:{bytes:12}}))
})

test('sections retain zero totals, hidden levels promote, ancestor pruning and inherited formatting',()=>{
  const tree=run(`(group root "Outer") (format (span emphasis .title))
    (branch (group intermediate "Hidden") (hide)
      (section s (line key " " (text total.n))
        (where false) (measure n (count records)) (keep-empty)))
    (section pruned "Gone" (where false))
    (section visible "Visible"
      (section a "a")
      (section b "b" (format (line "override " .title))))`)
  assert.deepEqual(lines(tree),[['Outer',['s 0'],['Visible',['a','One'],['b','override One']]]])
  const empty=tree[0].children[0].children[0]
  assert.deepEqual([empty.kind,empty.show,empty.depth,empty.children.length],['section',true,2,0])
  assert.deepEqual(leaves(tree).map(l=>l.presentation.kind),['span','line'])
  assert.deepEqual(run('(where false) (group absent 1) (keep-empty)'),[])
  const appended=projectReorg(data,'view v { from [] group "Added" { group { append ["s"] format .title } } }')
  assert.deepEqual(lines(appended.tree),[['Added','One']])
  fails('LIMIT',()=>run('(section s "Empty" (where false) (keep-empty))','',{limits:{output:0}}))
})

test('remaining static examples, selected origins, styled calendar and distinct time report',()=>{
  const inputs=json('proposed/data'), notes=json('notes')
  const run=(name,source=inputs)=>projectReorg(source,proposed(name),tools).tree
  assert.deepEqual(lines(run('siblings')),[['Wait','zz'],['New','bb','cc','aa'],['Hot','ZZ','DD','AA']])
  assert.deepEqual(lines(run('multiple-views')),[['People and tags','Ada/a','Ada/m','Ada/z','Bo/a','Bo/m','Bo/z'],
    ['Dates','2025-01-04  Review','2025-01-05  Review']])
  const [summaryYear]=run('calendar-summary',notes)[0].children
  const [summary]=summaryYear.children
  assert.equal(summary.children.length,7)
  assert.equal(summary.children[2].label,'4 · 2 visits / 1 records')
  const dates=run('selected-dates',notes)
  assert.equal(leaves(dates).length,9)
  assert.equal(leaves(dates)[0].text,'2025-01-01 —')
  assert.deepEqual(leaves(dates).at(-2).history[0].origin.spans,[[170,186],[188,204]])
  const [year]=projectReorg(notes,example('calendar-styled')).tree[0].children, month=year.children[0]
  assert.deepEqual([year.label,year.presentation.style.scale,month.label,month.presentation.style.tone],['2025',1.5,'January','accent'])
  assert.deepEqual(month.children[2].presentation.style,{background:'warning',weight:'bold'})
  assert.deepEqual(month.children[2].children.map(r=>r.text),['09:00  Inspect','17:00  Inspect'])
  const [report]=projectReorg(notes,example('time-report')).tree[0].children
  assert.equal(report.label,'Clock total · 1h 30m')
  assert.equal(report.presentation.children[2].style.tone,'danger')
  assert.deepEqual(report.children.map(r=>r.label),['work · 1h 30m','review · 1h 30m'])
  assert.deepEqual(lines(projectReorg(json('items'),example('catalog-styled')).tree),[['x · 1','J Map'],['y · 2','K Atlas','J Map']])
})

test('interactive interval advances both bounds, respects inclusive dates and disabled commands',()=>{
  const s=new ReorgSession()
  const day=()=>s.current.tree[0].children[0]
  const key=k=>{s.focus(day());return s.press(k)}
  s.open('interval',example('date-range'),json('notes'))
  assert.equal(day().children.length,3)
  key('-')
  assert.equal(day().children.length,2)
  fails('DISABLED',()=>key('-'))
  assert.deepEqual(key('n').state,{begin:'2025-01-05',end:'2025-01-05'})
  assert.equal(day().children.length,1)
  key('n')
  assert.equal(day().children.length,0)
  key('+')
  assert.equal(day().children.length,1)
})

test('library columns and date actions use one studio batch',async()=>{
  const {snapshots}=await read(Object.fromEntries(['studio','events'].map(k=>[k,{
    file:'examples/workspace/'+k+'.org',settings:{inheritProperties:['CATEGORY']}}])))
  const work=projectReorg(snapshots,proposed('work-list'),tools).tree
  const rows=leaves(work)
  assert.deepEqual(work[0].children.map(h=>[h.label,h.children.length]),
    [['NEXT',7],['TODO',12],['WAITING',4],['DONE',4],['Follow up',4]])
  assert.equal(rows.length,31)
  assert.ok(rows.slice(-4).every(l=>l.presentation.kind==='lines' && l.text.includes('\nWaiting  ')))
  assert.equal(rows[0].text,'NEXT Editorial Check trail names against the survey')
  assert.deepEqual(layout(rows[0].presentation,36),['NEXT            Editorial Check tra…'])
  assert.equal(rows[0].presentation.children[0].children[0].style.weight,'bold')
  const other={studio:snapshot(['Z','A','TODO'].map(x=>record(x,{todo:x,title:x,properties:{}}))),events:snapshot([],'e')}
  const buckets=projectReorg(other,proposed('work-list'),tools).tree[0].children
  assert.deepEqual(buckets.filter(b=>b.show).map(b=>b.label),['TODO','A','Z'])
  const s=new ReorgSession()
  const first=s.open('day',proposed('date-navigation'),snapshots,tools)
  assert.equal(leaves(first.tree).length,4)
  const focus=()=>s.focus(s.current.tree[0].children[0])
  focus()
  assert.deepEqual(s.actions().map(a=>a.label),['Previous day','Next day','Return to start','Earlier','Later'])
  const next=s.press('n')
  assert.equal(next.state.cursor,'2026-09-15')
  assert.equal(leaves(next.tree).length,4)
  s.focus(leaves(next.tree)[0])
  assert.deepEqual(s.press('p').tree,first.tree)
  focus()
  s.press('n')
  focus()
  assert.deepEqual(s.press('0').tree,first.tree)
  s.edit(first.text,{params:{start:'2099-12-25'}})
  assert.equal(leaves(s.current.tree).length,0)
  focus()
  assert.equal(s.press('n').state.cursor,'2099-12-26')
})

test('built-in styles cannot leak mutations across projections or mask row bindings',()=>{
  const read=()=>format('(span muted "x")').presentation
  assert.throws(()=>{read().style.tone='danger'},TypeError)
  assert.equal(read().style.tone,'subdued')
  assert.deepEqual(lines(run('(expand muted ["value"]) (format muted)')),['value'])
})

test('all display branches are checked and a width may switch from fixed to flexible',()=>{
  for (const expr of ['(if false 1 "ok")','(line (if true "ok" 1))','(lines (if true "ok" muted))'])
    fails('TYPE',()=>compilePlan(view('(format '+expr+')')))
  const leaf=format('(row (cell (if true (flex 1 1) 3) left wrap "OK"))')
  assert.deepEqual(layout(leaf.presentation,4),['OK  '])
  fails('BINDING',()=>compilePlan(view('(where false) (group g 1) (heading (action inc "go")) (hide)',
    '(state a Int 0) (command inc "x" (set a 1))')))
})

test('layout checks total height before padding and keeps CRLF as a single break',()=>{
  const wide=format('(row (cell 200000 left clip "a\\nb"))').presentation
  assert.throws(()=>layout(wide,5),RangeError)
  assert.deepEqual(layout(format('(row (cell 2 left clip "a\\r\\nb"))').presentation,3),['a ','b '])
})

test('color agenda keeps a textual role for every theme color',()=>{
  const rows=leaves(projectReorg(json('notes'),example('agenda-color')).tree)
  assert.deepEqual(rows.map(r=>r.presentation.children[0].style.tone),
    ['accent','danger',...Array(6).fill('success')])
  assert.equal(rows[1].text,'DEADLINE  All day  Inspect')
})
