import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {Coordinator} from '../../dist/workspace/coordinator.js'
import {library} from '../../dist/workspace/config.js'
import {directory,result} from './fixtures.mjs'
import {indexDraft,at,add,checked,source,branch,step,clause,move,shift,one,remove,replace,wrap,op,body,inherited,
  protectedRegion,identifierText,swap} from '../../dist/workspace/builder.js'
import {starter,choices,create,suggestions} from '../../dist/workspace/controls.js'
import {normalized,rawRange,applyEdits} from '../../dist/workspace/drafts.js'
import {projectReorg} from '../../dist/language/index.js'

const odd='title) (where false) ;'
const language={sources:[{alias:'a',adapter:'org',count:2,fields:[['title'],[odd],['0'],['tags'],['tags',''],['path','nested name']]}],
  functions:[],libraries:{org:{revision:'test',text:readFileSync('libraries/org.reorg','utf8')}}}
const index=text=>indexDraft(text,language)
const apply=(i,p)=>applyEdits(i.raw,checked(i,language,p))
const site=(i,k,n=0)=>i.places.filter(p=>op(p.form)===k)[n]
const before='(view example (from ["a"]) '

test('every starter compiles, independent of the display name and selected aliases',()=>{
  for(const k of ['blank','grouped','columns','daily']) {
    const i=index(starter(k,['a'],true,'42) 🌳 ; test'))
    assert.equal(i.root.items[1].value,'view-42-test')
    const options=choices(i,i.root,language)
    assert.equal(options.some(o=>o.kind==='format'),k==='daily')
    assert.equal(options.some(o=>o.kind==='use:org'),k!=='daily')
  }
  assert.throws(()=>identifierText('a) (where false)'))
  assert.throws(()=>index(before+'(where ' ))
  const i=index(starter('blank',[],false))
  assert.throws(()=>apply(i,add(i,i.root,'branch','(branch (append ["other"]))')),/Unavailable source/)
  assert.throws(()=>checked(i,language,{edits:[replace(i.root,''),replace(i.root,'')]}),/Overlapping/)
})

test('minimal label change, attached comments, mixed separators and unsupported code survive moves',()=>{
  const fn='  (defn fmt [s]\r\n    (let [k (fn [x] (upper x))]\n      (k s)))'
  const a='; notes 🌳\n  (section a1 "α" (format   (fmt .title))) ; trailing'
  const b='(section b1 "β"\r\n    (format (let [x 3] (text x))))'
  const src='; banner\r\n(view example\n'+fn+'\r\n  (from ["a"])\r\n  '+a+'\n  '+b+')\n'
  const i=index(src),p=site(i,'section'),q=site(i,'section',1)
  assert.equal(rawRange(src,q.form),b)
  assert.equal(apply(i,one(replace(p.form.items[2],'"A"'))),src.replace('"α"','"A"'))
  const moved=apply(i,shift(i,p,'down'))
  assert.ok(moved.includes(fn))
  assert.ok(moved.includes(b+'\r\n  '+a))
  assert.ok(moved.startsWith('; banner\r\n'))
  assert.ok(apply(i,shift(i,q,'up')).includes(b+'\r\n  '+a))
  assert.equal(apply(i,shift(i,p,'copy')).split(a).length,3)
  assert.throws(()=>remove(i,q),/custom code/)
  assert.throws(()=>remove(i,site(i,'defn')),/custom code/)
  assert.throws(()=>apply(i,one(replace({from:0,to:8},''))),/comment/)
  assert.throws(()=>apply(i,one(replace(site(i,'defn').form,''))),/fmt/)
  const j=index(before+'(where true) ; last line\n  (where true))')
  assert.equal(apply(j,remove(j,site(j,'where',1))),before+'(where true) ; last line\n)')
})

test('step order and sibling scope changes cannot silently redirect a reference',()=>{
  const i=index(before+'(branch (expand x [1]) (section left "Left" (format (text x)))) (branch (expand x [2])))')
  const p=site(i,'section'),other=site(i,'branch',1)
  assert.throws(()=>move(i,p,other,'inside'),/declaration supplies x/)
  assert.throws(()=>apply(i,shift(i,p,'out')),/x/)
  assert.throws(()=>move(i,site(i,'branch'),p,'inside'),/itself/)
  assert.throws(()=>apply(i,remove(i,site(i,'expand'))),/x/)
  assert.equal(at(i,p.form.items[2].from),p)
  const a=index(before+'(format .title) (expand z [1]) (sort .title) (where (= z 1)))')
  assert.throws(()=>apply(a,shift(a,site(a,'where'),'up')),/z/)
  const b=index(apply(a,create(a,a.root,'compute',language)))
  assert.deepEqual(body(b.root).filter(step).map(op),['expand','where','compute'])
  const c=index(before+'(sort .title) (format .title) (branch (reset-sort) (format meta.source) (branch)))')
  const child=site(c,'branch',1).form
  assert.deepEqual(inherited(c,child,'sort'),[])
  assert.equal(source(c.doc,inherited(c,child,'format').at(-1)),'(format meta.source)')
  assert.ok(body(c.root).some(branch))
})

test('visual field completion quotes arbitrary keys, respects lexical scope and calls custom functions',()=>{
  const i=index('(view v (defn decorate [r] "Render one" (upper r.title)) (from ["a"]) (expand item .tags) (format .title))')
  const f=clause(i.root,'format').items[1]
  const options=suggestions(i,f,language)
  const lookup=n=>options.find(o=>o.name===n)
  assert.equal(lookup('decorate').info,'Render one')
  assert.equal(lookup('decorate').insert,'(decorate record)')
  assert.equal(lookup('item').category,'Bindings')
  assert.equal(lookup('.0').insert,'(at record "0")')
  assert.equal(lookup('.path.nested name').insert,'(at (at record "path") "nested name")')
  const inserted=lookup('.'+odd).insert
  assert.equal(inserted,'(at record '+JSON.stringify(odd)+')')
  const next=apply(i,one(replace(f,inserted)))
  const result=projectReorg({a:{adapter:'memory',key:'synthetic',revision:'r',records:[{id:0,fields:{tags:['x'],[odd]:'Literal'}}]}},next)
  assert.equal(result.tree[0].children[0].text,'Literal')
  assert.ok(!suggestions(i,clause(i.root,'expand').items[2],language).some(o=>o.name==='item'))
})

test('opaque functions and comments permit wrapping, while preserving their original bytes',()=>{
  const test='(let [x ; keep\r\n   .title] (not (missing? x)))'
  const i=index(before+'(where '+test+')\n (sort .title meta.id))')
  const f=clause(i.root,'where').items[1]
  assert.ok(protectedRegion(i.doc,f))
  const wrapped=apply(i,{edits:wrap(f,'(and ',' true)')})
  assert.ok(wrapped.includes('(and '+test+' true)'))
  const [,a,b]=clause(i.root,'sort').items
  assert.equal(apply(i,swap(i,a,b)),i.raw.replace('.title meta.id','meta.id .title'))
  assert.equal(normalized(i.raw),i.doc.text)
})

test('all seven visual exports reopen and run against one pinned synthetic workspace',async t=>{
  const manifest=JSON.parse(readFileSync('examples/builder/workspace.json','utf8'))
  for(const entry of [...Object.values(manifest.org),...manifest.templates]) entry.file=resolve('examples/builder',entry.file)
  const path=join(directory(t),'workspace.json')
  writeFileSync(path,JSON.stringify(manifest))
  const lib=await library(path),host=new Coordinator(lib)
  t.after(()=>host.close())
  await result(host,-1,1)
  const tables=[]
  for(let i=0;i<lib.templates.length;i++){
    const bytes=await result(host,i,i+2)
    const table=JSON.parse(new TextDecoder().decode(bytes))
    tables.push(table)
    const parsed=indexDraft(lib.templates[i].text,host.state)
    const owners=new Set(parsed.places.filter(p=>p.form===p.owner).map(p=>p.form.from))
    assert.equal(table.native.owners.length,table.rows.length)
    assert.ok(table.native.owners.every(offset=>owners.has(offset)))
    assert.equal(new Set(table.rows.map(r=>r[0])).size,table.rows.length)
  }
  const headings=i=>tables[i].rows.filter(r=>r[4]?.kind==='heading').map(r=>r[3])
  const texts=i=>tables[i].rows.map(r=>r[3])
  assert.deepEqual(tables.map(t=>t.occurrences),[25,27,25,2,14,27,3])
  assert.deepEqual(texts(0).slice(0,5),['2026-09-14','09:00 Edit the river walk introduction','11:00 Walk the north loop with the guides',
    '13:30 Compare uncoated paper samples','16:00 Confirm sign language interpreters'])
  assert.deepEqual(headings(1),['Editorial','Events','Production'].flatMap(n=>[n,'NEXT','TODO','WAITING','DONE']))
  assert.deepEqual(headings(2),'2026 9 14 15 16 17 18 19 20 10 2 15 12 1 2027 1 8'.split(' '))
  assert.deepEqual(texts(6),['Thursday, 17 September 2026','Check radio batteries','Send the subscriber preview','Order stock for the first run'])
  assert.deepEqual(headings(0),[...headings(0)].sort())
  assert.deepEqual(texts(3),['Confirm sign language interpreters','Confirm image credits with contributors'])
  assert.deepEqual(headings(4),['Editorial 4h 30m','Production 1h 25m','Events 1h 55m'])
  assert.deepEqual(tables[5].rows.filter(r=>r[1]===-1).map(r=>r[3]),['In progress','Completed'])
  assert.equal(host.metrics.loads,1)
})
