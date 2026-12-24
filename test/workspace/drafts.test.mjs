import test from 'node:test'
import assert from 'node:assert/strict'
import {completions,locate,syntaxIssues} from '../../dist/workspace/language.js'
import {draft,dirty,applyEdits,snapshot,current,edit,acknowledge,Debounce} from '../../dist/workspace/drafts.js'

const language={sources:[
  {alias:'studio',fields:[['tags'],['tags',''],['title'],['events'],['events',''],['events','','slots'],['events','','slots',''],['events','','slots','','day']]},
  {alias:'extra',fields:[['foreign']]}
],functions:[{name:'text@1',signature:'text@1(scalar) → string',description:'Scalar to text'}]}

function options(text){
  const pos=text.indexOf('|')
  assert.ok(pos>=0)
  return completions(text.replace('|',''),pos,language).options
}
function labels(text){return options(text).map(h=>h.label)}
const root=body=>'{"from":["studio"],"root":{"id":"n",'+body+'}}'

test('completion replaces whole tokens and distinguishes properties, values and functions',()=>{
  const property=options('{"id":"demo","|"}')
  assert.ok(!property.some(h=>h.label==='id'))
  assert.equal(property.find(h=>h.label==='root').insert,'"root": ')
  assert.ok(!labels(root('"group":{}, "|"')).includes('drill'))
  assert.deepEqual(labels(root('"steps":[{"expand":[],"|"}]')),['id','note','as'])
  assert.deepEqual(labels(root('"steps":[{"id":"x","|"}]')),['note','where','compute','expand'])
  assert.deepEqual(labels('{"from":["|"]}'),['studio','extra'])
  assert.deepEqual(labels(root('"format":["|"]')),['get','call','if','lit'])
  assert.deepEqual(labels(root('"sort":[["a","|"]]')),['asc','desc'])
  assert.deepEqual(labels(root('"aggregate":{"a":["|"]}')),['count','sum'])
  const str=root('"format":["call","teXt","v"]')
  const {from,to,options:fn}=completions(str,str.indexOf('Xt'),language)
  assert.equal(str.slice(from,to),'"teXt"')
  assert.deepEqual(fn,[{label:'text@1',detail:language.functions[0].signature,info:'Scalar to text',insert:'"text@1"'}])
})

test('completion observes source sets, prior steps, nested values and sibling isolation',()=>{
  const steps='"steps":[{"expand":["get","r","events"],"as":"e"},{"expand":["get","b","e","slots"],"as":"s"}],'
  assert.deepEqual(labels(root('"format":["get","r","|"]')),['tags','title','events'])
  assert.deepEqual(labels(root(steps+'"format":["get","b","s","|"]')),['day'])
  assert.deepEqual(labels(root(steps+'"format":["get","r","events",0,"|"]')),['slots'])
  assert.deepEqual(labels(root(steps+'"aggregate":{"n":["count",["object","|"]]}' )),['e','s'])
  assert.deepEqual(labels(root(steps.replace('"b","e"','"b","|"')+'"format":"a"')),['e'])
  const child='"children":[{"append":["extra"],"steps":[{"as":"private","expand":[]}]},{"format":["get","b","|"]}]'
  assert.deepEqual(labels(root(steps+child)),['e','s'])
  assert.ok(!labels(root(child.replace('"b"','"r"'))).includes('foreign'))
  assert.ok(labels(root('"children":[{"append":["extra"],"format":["get","r","|"]}]')).includes('foreign'))
  assert.deepEqual(labels(root('"steps":[{"compute":{"a":["get","c","|"],"later":1}},{"compute":{"after":0}}]')),['later'])
})

test('completion follows heading restrictions and summary and drill visibility',()=>{
  assert.deepEqual(labels(root('"group":{"label":["get","|"]}')),['g','param'])
  assert.deepEqual(labels(root('"group":{"by":["get","g","|"]}')),[])
  assert.deepEqual(labels(root('"group":{"label":["get","g","|"]}')),['n'])
  assert.deepEqual(labels(root('"aggregate":{"cost":["sum","record",3]},"format":["get","g","n","summary","|"]')),['cost'])
  assert.deepEqual(labels(root('"aggregate":{"cost":["sum","record",["get","g","n","summary","|"]]}')),[])
  assert.ok(labels(root('"drill":{"by":["get","|"]}')).includes('segment'))
  assert.ok(!labels(root('"drill":{"path":["get","|"]}')).includes('segment'))
})

test('syntax issues and typed diagnostic ranges use UTF-16, duplicate keys, array offsets and nearest containers',()=>{
  for(const broken of ['', '{"x":', '{"a":3,}', 'null null', '"\\u12"']) assert.ok(syntaxIssues(broken).length)
  const duplicate='{"🦋":"x","steps":[{"a":1,"\\u0061":2}]}'
  const [issue]=syntaxIssues(duplicate)
  assert.equal(issue.code,'DUPLICATE_KEY')
  assert.equal(duplicate.slice(issue.from,issue.to),'"\\u0061"')
  const text='{"note":"🦋","ro\\u006ft":{"steps":[{"where":true},{"where":["get","b","hidden"]}]}}'
  assert.deepEqual(syntaxIssues(text),[])
  const [d]=locate(text,[{code:'SCOPE',message:'Unavailable',node:'n',step:'s',path:['root','steps',1,'where'],record:['x'],positions:[0,2]}],'error',language)
  assert.equal(text.slice(d.from,d.to),'["get","b","hidden"]')
  assert.match(d.message,/root.steps.1.where.*node n.*step s.*record.*indices 0, 2/)
  const [parent]=locate(text,[{code:'SOURCE',message:'Invalid',path:['root','absent']}],'error',language)
  assert.equal(text.slice(parent.from,parent.to),JSON.stringify(JSON.parse(text).root))
  assert.match(parent.message,/studio, extra/)
})

test('draft splices preserve untouched raw bytes, mixed endings, Unicode and later edits during save',()=>{
  const raw='{\r\n  "a": "🦋",\n  "b": 1\r}\n'
  const lf=raw.replace(/\r\n?/g,'\n')
  const i=lf.indexOf('1')
  assert.equal(applyEdits(raw,[{from:2,to:4,insert:'\n'},{from:i,to:i+1,insert:'3'}]),
    raw.replace('  ','\r\n').replace('1','3'))
  const d=draft({id:'abc',name:'A',revision:'r1',text:raw})
  edit(d,[{from:i,to:i+1,insert:'2'}])
  const running=snapshot(d)
  assert.ok(current(d,running))
  edit(d,[{from:i,to:i+1,insert:'3'}])
  acknowledge(d,{...running,name:'A',revision:'r2'})
  assert.equal(d.revision,'r2')
  assert.equal(d.base,raw.replace('1','2'))
  assert.equal(d.text,raw.replace('1','3'))
  assert.ok(!current(d,running) && dirty(d))
  assert.throws(()=>acknowledge(d,{id:'b'}),/Unexpected/)
  edit(d,[{from:i,to:i+1,insert:'2'}])
  assert.ok(!dirty(d))
})

test('debounce coalesces changes and never revives an explicitly cancelled intent',t=>{
  t.mock.timers.enable({apis:['setTimeout']})
  const timer=new Debounce()
  const calls=[]
  timer.schedule(()=>calls.push(1))
  t.mock.timers.tick(170)
  timer.schedule(()=>calls.push(2))
  t.mock.timers.tick(179)
  assert.deepEqual(calls,[])
  t.mock.timers.tick(1)
  timer.schedule(()=>calls.push(3))
  timer.cancel()
  t.mock.timers.tick(500)
  assert.deepEqual(calls,[2])
})

test('misspelled keys select the actual key and suggest legal properties, literal data stays literal',()=>{
  const text=root('"formta":["get","r","title"]')
  const [error]=locate(text,[{code:'UNKNOWN_FIELD',path:['root','formta'],message:'Unknown field'}],'error',language)
  assert.equal(text.slice(error.from,error.to),'"formta"')
  assert.match(error.message,/Available properties.*format/)
  assert.deepEqual(labels(root('"format":["lit",["get","r","|"]]')),[])
  assert.deepEqual(labels(root('"aggregate":{"n":["count",["|"]]}')),['object'])
  assert.deepEqual(labels(root('"format":["get","history","|"]')),['0'])
  assert.equal(syntaxIssues(' '.repeat((1<<20)+1))[0].code,'SIZE')
})
