import test from 'node:test'
import assert from 'node:assert/strict'
import { project, parseDocument } from '../dist/index.js'
import { get, r, b, c, call, expand, group, record, snapshot, template, view, leaves, lines, freeze, bad } from './helpers.mjs'

test('mixed sources, lazy conditional, forward references, missing and null', () => {
  const sources = {
    notes: snapshot([record(7, { title: 'Inspect', minutes: 30 })], 'same', 'notes'),
    jobs: snapshot([record(7, { title: { short: 'Pack' }, minutes: null }), record(8, { title: { short: 'Ship' } })], 'same', 'jobs')
  }
  const from = get('meta', 'source')
  const root = {
    steps: [{
      id: 'fields', compute: {
        label: ['if', call('equal', from, 'notes'), r('title'), r('title', 'short')],
        charge: call('multiply', c('hours'), get('param', 'rate')),
        hours: call('divide', r('minutes'), 60)
      }
    }], format: c('label'), group: { by: from }
  }
  const run = (...extra) => project(sources, template({ ...root, steps: [...root.steps, ...extra] }, ['notes', 'jobs']), { params: { rate: 40 } }).tree
  const tree = run()
  assert.deepEqual(lines(tree), [['notes', 'Inspect'], ['jobs', 'Pack', 'Ship']])
  const [a, d, e] = leaves(tree)
  assert.deepEqual(a.computed, { label: 'Inspect', hours: 0.5, charge: 20 })
  assert.equal(d.computed.charge, null)
  assert.ok(!Object.hasOwn(e.computed, 'charge'))
  assert.notEqual(a.id, d.id)
  assert.deepEqual(lines(run({ id: 'missing', where: call('missing', c('charge')) })), [['jobs', 'Ship']])
  assert.deepEqual(lines(run({ id: 'null', where: call('isNull', c('hours')) })), [['jobs', 'Pack']])
  assert.deepEqual(JSON.parse(JSON.stringify(tree)), tree)
})

test('E: full snapshot replay, no mutation or cross-source changes', () => {
  const sourceB = freeze(snapshot([record('B', { title: 'Review', tags: ['red', 'blue'], todo: 'TODO' })], 'b'))
  const t = freeze(template({
    children: [
      group('tags', b('tag'), { steps: [expand('tag', r('tags'))] }),
      { id: 'open', steps: [{ id: 'todo', where: call('equal', r('todo'), 'TODO') }], group: { by: 'Open' }, format: r('title') }
    ]
  }, ['a', 'b']))
  const versions = [['red', 'blue'], ['green'], ['green']].map((tags, i) => freeze({
    a: { ...snapshot([record('A', { title: 'Review', tags, todo: i === 2 ? 'DONE' : 'TODO' })], 'a'), revision: String(i) },
    b: sourceB
  }))
  const results = [0, 1, 2, 1, 0].map(i => {
    const result = project(versions[i], t)
    assert.deepEqual(result, project(structuredClone(versions[i]), structuredClone(t)))
    return result.tree
  })
  assert.deepEqual(results.map(t => leaves(t).length), [6, 5, 4, 5, 6])
  assert.deepEqual(results[0], results[4])
  assert.deepEqual(results[1], results[3])
  assert.deepEqual(lines(results[1]), [['blue', 'B'], ['green', 'A'], ['red', 'B'], ['Open', 'Review', 'Review']])
  assert.deepEqual(lines(results[2]), [['blue', 'B'], ['green', 'A'], ['red', 'B'], ['Open', 'Review']])
  const selectB = tree => leaves(tree).filter(l => l.source === 'b')
  results.forEach(tree => assert.deepEqual(selectB(tree), selectB(results[0])))
  const sameID = project({ a: { ...sourceB, key: 'a' }, b: sourceB }, t)
  assert.equal(new Set(leaves(sameID.tree).map(l => l.id)).size, 6)
})

test('scope and shape errors are found even in empty or inactive branches', () => {
  const run = (root, code, details) => bad(() => view([], root), code, details)
  run({ steps: [expand('x', [r('a'), r('b')])] }, 'AXES', { node: 'root', step: 'pick-x' })
  run({ steps: [expand('x', 'abc')] }, 'TYPE')
  run({ children: [{ id: 'a' }, { id: 'a' }] }, 'DUPLICATE_ID', { node: 'a', path: ['root', 'children', 1, 'id'] })
  run({ steps: [{ id: 'root', where: true }] }, 'DUPLICATE_ID')
  run({ format: ['if', true, 'ok', call('absent')] }, 'FUNCTION', { path: ['root', 'format', 3] })
  run({ steps: [{ id: 'calc', compute: { hours: c('charge'), charge: ['if', true, 0, c('hours')] } }] }, 'CYCLE', { step: 'calc' })
  run({ steps: [{ id: 'a', compute: { first: c('second') } }, { id: 'b', compute: { second: 1 } }] }, 'SCOPE')
  run({ children: [{ id: 'a', steps: [expand('item', r('items'))] }, { id: 'b', format: b('item') }] }, 'SCOPE', { node: 'b' })
  run({ format: b('item'), children: [{ id: 'a', steps: [expand('item', r('items'))] }] }, 'SCOPE')
  run({ steps: [expand('x', r('items'))], children: [{ id: 'a', steps: [{ id: 'nested', as: 'x', expand: r('other') }] }] }, 'SCOPE')
  run({ group: { by: 'A', label: r('title') } }, 'SCOPE')
  run({ aggregate: { n: ['sum', 'occurrence', get('g', 'root', 'summary', 'n')] } }, 'SCOPE')
  run({ steps: [expand('x', r('items')), { id: 'calc', compute: { v: b('x') } }], aggregate: { n: ['sum', 'record', c('v')] } }, 'BASIS')
  run({ group: { by: 'X' }, drill: { path: r('items'), as: 'x' } }, 'PARTITION')
  run({ format: call('upper', 1) }, 'TYPE')
  run({ format: call('upper') }, 'ARITY')
  run({ unknown: 2 }, 'UNKNOWN_FIELD')
  run({ steps: [{ id: 'two', where: true, compute: {} }] }, 'STEP')
  run({ aggregate: { n: ['count', ['object', 'no']] } }, 'BASIS')
  bad(() => project({}, template({})), 'SOURCE')
  bad(() => project({ a: snapshot([]), b: snapshot([]) }, template({}, ['a', 'b'])), 'SOURCE')
  bad(() => view([record('x', {}), record('x', {})], {}), 'DUPLICATE_RECORD')
})

test('runtime failures carry source, expression location and selection positions', () => {
  const records = [record('p', { xs: [{ items: 42 }] })]
  bad(() => view(records, { steps: [expand('x', r('xs')), expand('item', b('x', 'items'))] }), 'COLLECTION',
    { node: 'root', step: 'pick-item', path: ['root', 'steps', 1, 'expand'], record: ['test', 'main', 'p'], positions: [0] })
  const run = (root, code) => bad(() => view(records, root), code, { record: ['test', 'main', 'p'] })
  run({ format: r('xs') }, 'FORMAT')
  run({ steps: [{ id: 'bad', where: r('xs') }] }, 'TYPE')
  run({ format: r('xs', 'length') }, 'ACCESS')
  run({ group: { by: r('xs') } }, 'KEY')
  run({ steps: [{ id: 'charge', compute: { x: call('divide', 1, 0) } }] }, 'CALL')
  run({ aggregate: { n: ['sum', 'occurrence', r('xs')] } }, 'SUM')
  assert.deepEqual(lines(view(records, { format: ['if', false, call('text', call('divide', 1, 0)), 'safe'] }).tree), ['safe'])
})

test('JSON parser rejects escaped duplicate names, preserves unknown drafts and own fields', () => {
  bad(() => parseDocument('{"x":1,"\\u0078":null}'), 'DUPLICATE_KEY')
  bad(() => parseDocument('[}'), 'JSON')
  const draft = parseDocument('{"future":{"a":"{}:"},"children":[{"a":1},{"a":2}]}')
  assert.deepEqual(parseDocument(JSON.stringify(draft)), draft)
  const fields = parseDocument('{"__proto__":"value","constructor":"other"}')
  assert.deepEqual(lines(view([record('X', fields)], { format: r('__proto__') }).tree), ['value'])
  assert.deepEqual(lines(view([record('X', {})], { format: r('toString') }).tree), [''])
  bad(() => view([record('X', { n: Infinity })], {}), 'VALUE')
  bad(() => view([record('X', { n: Number.MAX_SAFE_INTEGER + 1 })], {}), 'VALUE')
  bad(() => view([record('X', { xs: [1] }, [{ path: ['xs', 0], spans: [[3, 2]] }])], {}), 'ORIGIN')
})
