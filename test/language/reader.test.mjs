import {convertTemplate} from '../../convert-template.mjs'
import {readPlan} from '../../dist/language/reader.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, globSync } from 'node:fs'
import {lines, record, snapshot} from '../helpers.mjs'
import { readReorg, printReorg, compileReorg, projectReorg } from '../../dist/language/index.js'

const libraries={
  org:{revision:'1',text:readFileSync('libraries/org.reorg','utf8')},
  'studio-tools':{revision:'1',text:readFileSync('examples/proposed/studio-tools.reorg','utf8')}
}
// Older files still open, but all shipped and converted examples teach
// the same group syntax. A final short group also has a children array.
function checkGroups(doc){
  function visit(node){
    assert.ok(!['section','branch'].includes(node.kind),doc.text.slice(node.from,node.end))
    if(node.kind==='group')assert.ok(node.children,doc.text.slice(node.from,node.end))
    if(node.kind==='order')assert.match(doc.text.slice(node.from,node.end),/^sort\s+groups\b/)
    node.children?.forEach(visit)
  }
  visit(doc.script)
}

const examples=globSync('{examples,libraries}/**/*.reorg').filter(path=>!path.includes('/.#'))
for (const file of examples) test('lossless reader / '+file, () => {
  const bytes=readFileSync(file)
  const doc=readReorg(bytes.toString())
  assert.deepEqual(doc.diagnostics, [])
  assert.deepEqual(Buffer.from(printReorg(doc)), bytes)
  assert.equal(doc.forms.length, 1)
  const library=file.startsWith('libraries/') || file.endsWith('/studio-tools.reorg')
  assert.equal(doc.script.kind,library?'library':'view')
  checkGroups(doc)
  if(!library)compileReorg(doc,{libraries})
})

test('offline migration preserves exported names and supports imported functions',()=>{
  const text=convertTemplate('(library tools (export get-title) (defn get-title [r] "Label" r.title))')
  const view=convertTemplate('(view list (use tools as t) (from ["items"]) (format (t/get-title record)))')
  const {resolver}=compileReorg(view,{libraries:{tools:{revision:'1',text}}})
  assert.ok(resolver.descriptions.some(f=>f.name==='get-title' && f.exported && f.documentation==='Label'))
  assert.throws(()=>convertTemplate('(view one (from [])) (view two (from []))'),/Extra top-level form/)
  assert.throws(()=>convertTemplate('(view one (from []) (defbranch x))'),/Unsupported clause/)
})

test('offline migration nests groups, keeps heading keys and sorts siblings independently',()=>{
  const data={s:snapshot([record(1,{role:'a',title:'A'}),record(2,{role:'b',title:'B'})])}
  const run=text=>{
    const doc=readReorg(convertTemplate(text))
    checkGroups(doc)
    return lines(projectReorg(data,compileReorg(doc)).tree)
  }
  assert.deepEqual(run('(view q (from ["s"]) (where .title) (group role .role) (order key) (format .title))'),
    [['a','A'],['b','B']])
  assert.deepEqual(run('(view q (from ["s"]) (section one "Roles" (group role .role) (order key) (format .title)))'),
    [['Roles',['a','A'],['b','B']]])
  assert.deepEqual(run('(view v (from ["s"]) (section today (concat "Day " key) (keep-empty) '+
    '(branch (group role .role) (order (desc key)) (format .title))) '+
    '(section missing-tasks "Empty" (where false) (keep-empty)) (branch (where .title) (format .title)))'),
    [['Day today',['b','B'],['a','A']],['Empty'],'A','B'])
})

test('scripts preserve BOM, comments, CRLF and Unicode offsets',()=>{
  const source='\ufeff// 🎵\r\nview v { from ["x"] /* note */\r\n  format .title\n}'
  const doc=readReorg(source)
  assert.deepEqual(doc.diagnostics,[])
  assert.equal(printReorg(doc),source)
  const format=doc.script.children.at(-1)
  assert.equal(source.slice(format.from,format.to),'format .title')
  compileReorg(doc)
})

test('the public reader never selects the internal plan syntax',()=>{
  for(const source of ['(view v (from ["x"]))','; old file\n(view v (from []))','(library x (export n) (def n 1))']){
    const doc=readReorg(source)
    assert.match(doc.diagnostics[0].message,/retired/)
    assert.equal(printReorg(doc),source)
    assert.throws(()=>compileReorg(source),/retired/)
  }
  assert.throws(()=>compileReorg('view x { use old as o from all }',
    {libraries:{old:{revision:'1',text:'(library old (export n) (def n 1))'}}}),/retired/)
})

test('incomplete JS drafts retain text and bounded source locations',()=>{
  for(const s of ['view x { from ["x"','view x { from all where (','view x { from all format "🎵"']){
    const d=readReorg(s),issue=d.diagnostics[0]
    assert.equal(printReorg(d),s)
    assert.ok(issue.from>=0 && issue.from<=issue.to && issue.to<=s.length)
    assert.throws(()=>compileReorg(d))
  }
})

for (const input of ['','(view a (from [])) ()','[)', '"bad\\q"', '"\\ud800"', '"\udc00"', '"oops',
    '01','1e333','9007199254740992','-.1','#.(evil)',"'x",'x..y','.a.01','..','.', ',x','x@1','(a . b)']) {
  test('reject syntax '+JSON.stringify(input), () => {
    const doc = readReorg(input)
    assert.ok(doc.diagnostics.length)
    assert.equal(printReorg(doc), input)
    assert.throws(()=>compileReorg(doc), e=>!!e.diagnostic.suggestion)
  })
}

test('reader bounds depth, token count and UTF-8 bytes even for incomplete input', () => {
  for (const s of ['('.repeat(257),'a '.repeat(250001),';'+'🎵'.repeat(262144)]) {
    const doc=readPlan(s)
    assert.equal(doc.diagnostics[0].code,'LIMIT')
    assert.equal(printReorg(doc),s)
  }
  assert.deepEqual(readPlan('('.repeat(256)+')'.repeat(256)).diagnostics,[])
})
