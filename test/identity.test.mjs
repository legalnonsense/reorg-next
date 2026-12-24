import test from 'node:test'
import assert from 'node:assert/strict'
import { project } from '../dist/index.js'
import { b, bad, c, call, expand, freeze, get, leaves, r, record, snapshot, template, view } from './helpers.mjs'

const clocks = freeze([record('P', { clocks: [{ minutes: 45 }], tags: ['a', 'b'] }, [
  { path: ['clocks', 0], objectId: 'K', spans: [[2, 7]] }
])])
const clock = expand('clock', r('clocks'))
const tags = expand('tag', r('tags'))
const save = expr => ({ id: 'save', compute: { saved: expr } })
const replay = expand('entry', c('saved'))
const count = { unique: ['count', ['object', 'entry']], rows: ['count', 'occurrence'] }

test('an edited derived collection can change the value at the same producer position', () => {
  const input = [record('P', {})]
  const run = (items, expr) => leaves(view(input, {
    steps: [expand('item', expr ?? ['lit', items])], format: b('item')
  }, { params: { items } }).tree)
  for (const expr of [undefined, get('param', 'items')]) {
    const [before] = run(['red', 'blue'], expr)
    const [after] = run(['blue', 'red'], expr)
    assert.deepEqual(before.record, after.record)
    assert.equal(before.revision, after.revision)
    assert.equal(before.history[0].index, after.history[0].index)
    assert.equal(after.history[0].origin, undefined)
    assert.deepEqual([before.bindings.item, after.bindings.item], ['red', 'blue'])
    assert.deepEqual([before.text, after.text], ['red', 'blue'])
  }
})

test('saved history counts the same 45-minute entry once across two tags', () => {
  const minutes = b('entry', 'value', 'minutes')
  const root = {
    steps: [clock, save(get('history')), tags, replay],
    aggregate: { elapsed: ['sum', ['object', 'entry'], minutes], displayed: ['sum', 'occurrence', minutes] }
  }
  const { tree } = view(clocks, root)
  assert.deepEqual(tree[0].summary, { elapsed: 45, displayed: 90 })
  const [left, right] = leaves(tree)
  assert.notEqual(left.id, right.id)
  assert.equal(left.history.at(-1).objectKey, right.history.at(-1).objectKey)
  assert.deepEqual(left.bindings.entry.origin, clocks[0].origins[0])
  assert.deepEqual(tree, view(clocks, root).tree)
})

test('a saved route keeps its positions across fan-out without merging separate computations', () => {
  const child = { id: 'child', steps: [save(get('route')), tags, replay], aggregate: count }
  const run = node => view(clocks, { children: [node] }).tree[0].children[0].summary
  assert.deepEqual(run(child), { unique: 2, rows: 4 })
  assert.deepEqual(run({ ...child, steps: [tags, save(get('route')), replay] }), { unique: 4, rows: 4 })
})

test('a conditional and a computed reference retain an ancestor group path across fan-out', () => {
  const child = {
    id: 'child',
    steps: [save(['if', true, get('g', 'root', 'path'), null]), tags,
      { id: 'forward', compute: { again: c('saved') } }, expand('entry', c('again'))],
    aggregate: count
  }
  const { tree } = view(clocks, { group: { by: 'work' }, children: [child] })
  assert.deepEqual(tree[0].children[0].summary, { unique: 1, rows: 2 })
})

test('nested literal, function and parameter arrays retain distinct equal positions', () => {
  const box = freeze({ items: ['same', 'same'] })
  const options = {
    params: { box },
    functions: { 'box@1': { description: 'shared result', args: [], returns: 'object', run: () => box } }
  }
  const run = steps => view(clocks, {
    steps: [...steps, expand('entry', c('saved', 'items'))], aggregate: count
  }, options).tree[0].summary
  for (const expr of [['lit', box], call('box'), get('param', 'box')]) {
    assert.deepEqual(run([save(expr), tags]), { unique: 2, rows: 4 })
    // Parameters refer to a constant. Each literal or function evaluation creates a new collection.
    assert.deepEqual(run([tags, save(expr)]), { unique: expr[0] === 'get' ? 2 : 4, rows: 4 })
  }
})

test('nested metadata in saved history retains collection identity through an expanded binding', () => {
  const steps = [clock, save(get('history')), tags, expand('binding', c('saved')),
    expand('entry', b('binding', 'origin', 'spans', 0))]
  assert.deepEqual(view(clocks, { steps, aggregate: count }).tree[0].summary, { unique: 2, rows: 4 })
})

test('a saved binding preserves both its generated path and its original nested source arrays', () => {
  const input = [record('P', { clocks: [{ parts: [45] }], tags: ['a', 'b'] })]
  const steps = [clock, save(get('history', 0)), tags,
    expand('entry', c('saved', 'origin', 'path')), expand('part', c('saved', 'value', 'parts'))]
  const { tree } = view(input, { steps, aggregate: count })
  assert.deepEqual(tree[0].summary, { unique: 2, rows: 4 })
  for (const row of leaves(tree)) {
    assert.deepEqual(row.history.at(-1).origin.path, ['clocks', 0, 'parts', 0])
    assert.equal(row.computed.saved.value, row.bindings.clock)
  }
})

test('saving history adds no input depth penalty to validated adapter locators', () => {
  let locator = [1]
  for (let i = 0; i < 510; i++) locator = [locator]
  const input = value => [record('P', { clocks: [45] }, [{ path: ['clocks', 0], locator: value }])]
  const steps = [clock, save(get('history')), replay]
  const [row] = leaves(view(input(locator), { steps }).tree)
  assert.deepEqual(row.bindings.entry.origin.locator, locator)
  bad(() => view(input([locator]), { steps }), 'VALUE')
})

test('drill and expansion of its prefix reuse the saved route identity', () => {
  const { tree } = view(clocks, {
    steps: [save(get('route')), tags], drill: { path: c('saved'), as: 'path' },
    children: [{ id: 'child', steps: [expand('entry', b('path'))], aggregate: count }]
  })
  const [left, right] = leaves(tree)
  assert.deepEqual(left.groups.child.summary, { unique: 1, rows: 2 })
  assert.equal(left.history[1].objectKey, right.history[1].objectKey)
  assert.equal(left.history[1].objectKey, left.history[2].objectKey)
})

const original = freeze(snapshot(clocks))
const appended = template({ children: [{
  id: 'extra', append: ['again'], steps: [clock], format: get('meta', 'source'),
  aggregate: { records: ['count', 'record'], rows: ['count', 'occurrence'], elapsed: ['sum', ['object', 'clock'], b('clock', 'minutes')] }
}] })

const appendOnly = template({ children: [{ id: 'extra', append: ['again'] }] })

test('source aliases cannot disagree on revisions even for empty snapshots', () => {
  const main = snapshot([])
  bad(() => project({ main, again: { ...main, revision: '2' } }, appended), 'SNAPSHOT_CONFLICT',
    { path: ['sources', 'again', 'revision'] })
})

test('same-revision aliases cannot disagree on nested data, IDs, order, membership or origins', () => {
  const main = snapshot([...clocks, record(2, { tags: [] })])
  for (const change of [
    records => { records[0].fields.clocks[0].minutes++ },
    records => records[0].fields.tags.reverse(),
    records => { records[1].id = '2' },
    records => records.reverse(),
    records => records.pop(),
    records => { records[0].origins[0].spans[0][1]++ },
    records => { records[0].origins[0].objectId = 'new' },
    records => { records[0].origins[0].locator = { part: 2 } },
    records => { delete records[0].origins }
  ]) {
    const again = structuredClone(main)
    change(again.records)
    bad(() => project({ main, again }, appendOnly), 'SNAPSHOT_CONFLICT')
  }
})

test('aliases are checked across sibling source lists before projection', () => {
  const siblings = template({ children: [
    { id: 'left', append: ['main'] },
    { id: 'right', children: [{ id: 'nested', append: ['again'] }] }
  ] }, [])
  const again = { ...original, revision: 'other' }
  bad(() => project({ main: original, again }, siblings), 'SNAPSHOT_CONFLICT',
    { path: ['sources', 'again', 'revision'] })
})

test('equivalent aliases preserve both introduction routes, one record and one clock', () => {
  const copy = structuredClone(original)
  const first = copy.records[0]
  first.fields = { tags: first.fields.tags, clocks: first.fields.clocks }
  for (const again of [original, copy]) {
    const { tree } = project({ main: original, again }, appended)
    assert.deepEqual(tree[0].children[0].summary, { records: 1, rows: 2, elapsed: 45 })
    const rows = leaves(tree)
    assert.deepEqual(rows.map(row => row.text), ['main', 'again'])
    assert.notEqual(rows[0].id, rows[1].id)
    assert.deepEqual(rows[0].record, rows[1].record)
  }
  bad(() => project({ main: original, again: copy }, template({}, ['main', 'again'])), 'SOURCE')
})

test('origin maps agree regardless of entry order or omitted empty maps', () => {
  const main = structuredClone(original)
  main.records[0].origins.push({ path: ['tags', 0], objectId: 'A' })
  main.records.push(record('Q', {}))
  const again = structuredClone(main)
  again.records[0].origins.reverse()
  delete again.records[1].origins
  const { tree } = project({ main, again }, appendOnly)
  assert.deepEqual(leaves(tree).map(row => row.record[2]), ['P', 'Q', 'P', 'Q'])
})

test('unused aliases and different adapter namespaces do not conflict', () => {
  const again = { ...original, revision: 'other' }
  assert.equal(leaves(project({ main: original, again }, template({})).tree).length, 1)
  const { tree } = project({ main: original, again: { ...again, adapter: 'other' } }, appended)
  assert.deepEqual(tree[0].children[0].summary, { records: 2, rows: 2, elapsed: 90 })
})
