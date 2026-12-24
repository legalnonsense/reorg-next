import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { readReorg, printReorg, compileReorg, completeHead } from '../../dist/language/index.js'

const examples = readdirSync('examples/proposed').filter(f => f.endsWith('.reorg'))
for (const file of examples) test('lossless reader / '+file, () => {
  const bytes = readFileSync('examples/proposed/'+file)
  const doc = readReorg(bytes.toString())
  assert.deepEqual(doc.diagnostics, [])
  assert.deepEqual(Buffer.from(printReorg(doc)), bytes)
  assert.equal(doc.forms.length, 1)
  assert.equal(doc.forms[0].items[0].value, file === 'studio-tools.reorg' ? 'library' : 'view')
})

test('preserves trivia, exact spellings, BOM, CRLF and Unicode offsets', () => {
  const text = '\ufeff; note 🎵\r\n(view v\t(from ["x"]) ;inline\r\n (format (concat "x;\\"\\u0061" (text 2.5e+1))))\n'
  const doc = readReorg(text)
  assert.deepEqual(doc.diagnostics, [])
  assert.equal(printReorg(doc), text)
  assert.deepEqual(doc.tokens.filter(t=>t.kind==='comment').map(t=>text.slice(t.from,t.to)), ['; note 🎵',';inline'])
  const call = doc.forms[0].items[3].items[1]
  assert.equal(call.items[1].value,'x;"a')
  assert.equal(call.items[2].items[1].value,25)
  assert.equal(call.from,text.indexOf('(concat'))
  assert.equal(text.slice(call.from,call.to),'(concat "x;\\"\\u0061" (text 2.5e+1))')
  compileReorg(doc)
})

test('incomplete delimiters preserve later forms and bounded locations', () => {
  const text = '(view v (from ["x")\n (format "🎵") (sort .x))'
  const doc = readReorg(text)
  assert.equal(doc.diagnostics[0].from,text.indexOf('['))
  assert.equal(doc.diagnostics[0].to,text.indexOf('[')+1)
  assert.equal(doc.forms[0].items.at(-1).items[0].value,'sort')
  const start = text.indexOf('sort')
  assert.deepEqual(completeHead(doc,start+2),{from:start,to:start+4,names:['sort']})
  assert.equal(printReorg(doc),text)
  assert.throws(()=>compileReorg(doc),e=>e.diagnostic.code==='DELIMITER')
  const missing = readReorg(text.replace('"x")','"x"])').slice(0,-1))
  assert.equal(missing.diagnostics[0].from,0)
  assert.equal(missing.forms[0].closed,false)
  assert.equal(missing.forms[0].items.at(-1).items[0].value,'sort')
})

test('head completion follows the recovered syntax without projecting a draft', () => {
  const atEnd = text => completeHead(readReorg(text), text.length)?.names
  const body = '(view v (from ["x"]) '
  assert.deepEqual(atEnd('(view v (fr'), ['from'])
  assert.deepEqual(atEnd(body+'(branch (app'), ['append'])
  assert.deepEqual(atEnd(body+'(branch) ('), ['branch','section'])
  assert.deepEqual(atEnd(body+'(sort (de'), ['desc'])
  assert.deepEqual(atEnd(body+'(measure n (count (ob'), ['objects'])
  assert.deepEqual(atEnd(body+'(format ( ; note\r\n up'), ['upper'])
  assert.equal(atEnd(body+'(format "; (up'), undefined)
  assert.equal(atEnd(body+'(; (so'), undefined)
  assert.equal(atEnd(body+'(sort .field'), undefined)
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
    const doc=readReorg(s)
    assert.equal(doc.diagnostics[0].code,'LIMIT')
    assert.equal(printReorg(doc),s)
  }
  assert.deepEqual(readReorg('('.repeat(256)+')'.repeat(256)).diagnostics,[])
})
