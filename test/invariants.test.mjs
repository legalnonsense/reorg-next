import test from 'node:test'
import assert from 'node:assert/strict'
import { get, r, b, c, call, expand, record, view, leaves, lines, bad } from './helpers.mjs'

test('equal values survive, explicit object keys deduplicate only at the chosen basis', () => {
  const picks = [expand('tag', r('tags'))]
  const root = { steps: picks, group: { by: b('tag') }, aggregate: { objects: ['count', ['object', 'tag']] } }
  const rows = [record('P', { tags: ['a', 'a'] })]
  const result = view(rows, root)
  const [a, both] = leaves(result.tree)
  assert.equal(result.tree[0].summary.objects, 2)
  assert.notEqual(a.id, both.id)
  assert.deepEqual([a.history[0].index, both.history[0].index], [0, 1])
  const shared = record('P', rows[0].fields, [0, 1].map(i => ({ path: ['tags', i], objectId: 'shared' })))
  const [bucket] = view([shared], root).tree
  assert.equal(bucket.summary.objects, 1)
  assert.equal(new Set(leaves([bucket]).map(x => x.id)).size, 2)
  assert.deepEqual(leaves([bucket]).map(x => x.history[0].ordinal), [0, 1])
})

test('derived collections have creation identity, direct references keep nested origins', () => {
  const xs = [record('A', { tags: ['x', 'y'], parts: [{ inner: [1, 2] }] })]
  const direct = { id: 'compute', compute: { all: ['if', true, r('parts'), null] } }
  const steps = [direct, expand('outer', c('all')), expand('inner', b('outer', 'inner'))]
  const row = leaves(view(xs, { steps }).tree)[1]
  assert.deepEqual(row.history[1].origin.path, ['parts', 0, 'inner', 1])
  const derived = { id: 'make', compute: { parts: call('parts') } }
  const tags = expand('tag', r('tags'))
  const options = { functions: { 'parts@1': { args: [], returns: 'array', description: 'make two', run: () => [2, 2] } } }
  const count = order => view(xs, {
    steps: [...order, expand('part', c('parts'))],
    aggregate: { n: ['count', ['object', 'part']] }
  }, options).tree[0].summary.n
  assert.equal(count([derived, tags]), 2)
  assert.equal(count([tags, derived]), 4)
})

test('distinct measures reject conflicting values even when one is absent', () => {
  const root = {
    steps: [expand('part', r('parts')), expand('tag', r('tags'))],
    aggregate: { sum: ['sum', ['object', 'part'], b('tag', 'value')] }
  }
  for (const tag of [{ value: 3 }, { value: null }, {}]) {
    bad(() => view([record('A', { parts: [1], tags: [{ value: 2 }, tag] })], root), 'CONFLICT', { positions: [0, 1] })
  }
  assert.equal(view([], root).tree[0].summary.sum, 0)
})

test('hidden partitions preserve boundaries and typed keys independent of labels', () => {
  const input = [record('a', { xs: [false, 0, '', null, '0', 0] })]
  const root = { steps: [expand('x', r('xs'))], group: { by: b('x'), label: 'same', show: false } }
  const { tree } = view(input, root)
  assert.deepEqual(tree.map(g => g.key), [false, 0, '', null, '0'])
  assert.equal(new Set(tree.map(g => g.id)).size, 5)
  assert.equal(leaves(tree).length, 6)
  assert.ok(leaves(tree).every(l => l.depth === 1))
  const changed = view(input, { ...root, group: { by: b('x'), label: 'changed' } })
  assert.deepEqual(leaves(changed.tree).map(l => l.id), leaves(tree).map(l => l.id))
  assert.deepEqual(leaves(tree).map(l => l.history[0].index), [0, 1, 5, 2, 3, 4])
})
test('missing, null and empty axes emit zero. A selected null counts as an object', () => {
  const input = [{}, { xs: null }, { xs: [] }, { xs: [null] }].map((fields, i) => record(i, fields))
  const { tree } = view(input, { steps: [expand('x', r('xs'))], format: b('x'), aggregate: { count: ['count', ['object', 'x']] } })
  assert.equal(tree[0].summary.count, 1)
  assert.deepEqual(lines(tree), [''])
  assert.equal(leaves(tree)[0].record[2], 3)
})

test('sort keys use Unicode scalars, stable ties, null then missing in both directions', () => {
  const input = [{}, { x: null }, { x: '😀' }, { x: '\uE000' }, { x: '😀' }].map((fields, i) => record(i, fields))
  const sorted = dir => lines(view(input, { sort: [[r('x'), dir]] }).tree)
  assert.deepEqual(sorted('asc'), ['3', '2', '4', '1', '0'])
  assert.deepEqual(sorted('desc'), ['2', '4', '3', '1', '0'])
  bad(() => view([...input, record(5, { x: 2 })], { sort: [[r('x'), 'asc']] }), 'SORT_TYPE')
})

test('headings sort by completed summaries and retain input totals despite child filters', () => {
  const input = ['a', 'b', 'b', 'c'].map((x, i) => record(i, { x }))
  const count = get('g', 'root', 'summary', 'n')
  const { tree } = view(input, {
    group: { by: r('x'), sort: [[count, 'desc']], label: call('text', count) },
    aggregate: { n: ['count', 'occurrence'] }, children: [{ id: 'child', steps: [{ id: 'only', where: call('equal', r('x'), 'b') }] }]
  })
  assert.deepEqual(lines(tree), [['2', '1', '2']])
  assert.deepEqual(tree.map(n => n.summary.n), [2, 1, 1])
})

test('work budget includes intermediate seeds, empty roots and drill depth boundaries', () => {
  const input = [record('P', { a: [1, 2], b: [1, 2, 3] })]
  const root = { steps: [expand('a', r('a')), expand('b', r('b'))] }
  bad(() => view(input, root, { maxRows: 5 }), 'ROW_LIMIT', { node: 'root', step: 'pick-b', positions: [0] })
  assert.equal(leaves(view(input, root, { maxRows: 9 }).tree).length, 6)
  assert.deepEqual(lines(view([], root, { maxRows: 0 }).tree), [])
  bad(() => view(input, root, { maxRows: 0 }), 'ROW_LIMIT')
  const path = { drill: { path: r('a'), as: 'segments' } }
  assert.equal(leaves(view(input, path, { maxDepth: 3 }).tree)[0].depth, 3)
  bad(() => view(input, path, { maxDepth: 2 }), 'DEPTH_LIMIT', { positions: [0] })
  bad(() => view([], { children: [{ id: 'nested' }] }, { maxDepth: 1 }), 'DEPTH_LIMIT', { node: 'nested' })
  bad(() => view(input, root, { cancelled: () => true }), 'CANCELLED')
})

test('sibling output can exceed the work budget, and drill depth includes the root', () => {
  const input = [record('P', { xs: ['a', 'b'] })]
  const root = { steps: [expand('x', r('xs'))], children: [{ id: 'a' }, { id: 'b' }, { id: 'c' }] }
  const rows = leaves(view(input, root, { maxRows: 3 }).tree)
  assert.equal(rows.length, 6)
  assert.equal(new Set(rows.map(row => row.id)).size, 6)
  bad(() => view(input, root, { maxRows: 2 }), 'ROW_LIMIT')
  const drill = n => view([record('P', { path: Array(n).fill('same') })],
    { drill: { as: 'path', path: r('path') } })
  const [leaf] = leaves(drill(63).tree)
  assert.equal(leaf.depth, 64)
  assert.equal(leaf.history.length, 63)
  bad(() => drill(64), 'DEPTH_LIMIT', { path: ['root', 'drill'] })
})

test('cancellation during final formatting discards the projection and allows a clean rerun', () => {
  const input = [record('P', { xs: ['one', 'two'] })]
  const root = { steps: [expand('x', r('xs'))], format: call('observe', b('x')) }
  let seen = false
  const functions = { 'observe@1': {
    args: ['string'], returns: 'string', run: text => { seen = true; return text }
  } }
  bad(() => view(input, root, { functions, cancelled: () => seen }), 'CANCELLED')
  assert.equal(seen, true)
  assert.deepEqual(lines(view(input, root, { functions }).tree), ['one', 'two'])
})

test('a hidden heading promotes duplicate-looking leaves without losing their group or identity', () => {
  const input = Array.from({ length: 200 }, (_, i) => record(i + 1, { xs: ['same', 'same'] }))
  const run = (show, format, ...steps) => view(input, {
    steps: [expand('x', r('xs')), ...steps], group: { by: get('meta', 'id'), show }, format
  }).tree
  const shown = run(true, b('x')), hidden = run(false, 'changed')
  assert.equal(shown.length, 200)
  assert.ok(hidden.every(group => !group.show))
  const before = leaves(shown), after = leaves(hidden)
  assert.equal(new Set(before.map(row => row.id)).size, 400)
  assert.deepEqual(after.map(row => row.id), before.map(row => row.id))
  const selected = after[199]
  assert.equal(selected.depth, 1)
  assert.equal(selected.groups.root.key, 100)
  assert.equal(selected.history[0].index, 1)
  assert.equal(selected.text, 'changed')
  const filtered = run(true, 'changed', { id: 'onlyFirstAt100', where: [
    'if', call('equal', get('meta', 'id'), 100), call('equal', get('history', 0, 'index'), 0), true
  ] })
  assert.equal(filtered[99].id, shown[99].id)
  assert.deepEqual(filtered[99].children.map(row => row.id), [before[198].id])
  assert.equal(leaves(filtered).length, 399)
})

test('drill stops at null, never calls key at exhaustion and warns on unreachable suffix', () => {
  const source = [record('a', { path: ['x', null, 'y'] }), record('b', { path: [] })]
  const result = view(source, { drill: { path: r('path'), as: 'parts', by: call('upper', get('segment')) } })
  assert.deepEqual(lines(result.tree), [['X', 'a'], 'b'])
  assert.deepEqual(leaves(result.tree).map(l => l.bindings.parts), [['x'], []])
  assert.equal(result.warnings.length, 1)
  assert.equal(result.warnings[0].code, 'UNREACHABLE')
  assert.deepEqual(result.warnings[0].positions, [0])
})

test('invariant: every path terminates once, sibling routes never collide', () => {
  const input = Array.from({ length: 60 }, (_, i) => record('id|' + i, { path: Array.from({ length: i % 8 }, (_, j) => ['a', 'a|b', 'b', ''][i * j % 4]) }))
  const branch = id => ({ id, drill: { path: r('path'), as: 'segments' }, format: get('route', 1) })
  const one = view(input, { children: [branch('a|b')] })
  const two = view(input, { children: [branch('a|b'), branch('b')] })
  const rows = leaves(two.tree)
  assert.deepEqual(rows.slice(0, 60), leaves(one.tree))
  assert.equal(new Set(rows.map(r => r.id)).size, 120)
  assert.deepEqual(rows.slice(0, 60).map(x => x.record[2]).sort(), input.map(x => x.id).sort())
  for (const row of rows) {
    assert.deepEqual(row.bindings.segments, input.find(x => x.id === row.record[2]).fields.path)
    assert.equal(row.text, row.route[1])
  }
})

test('trusted functions receive immutable data and cannot mutate input through a reference', () => {
  const input = [record('A', { objects: [{ inner: ['ok'] }] })]
  const options = {
    functions: {
      'try@1': {
        args: ['object'], returns: 'string', description: 'mutation probe', run: o => {
          o.inner[0] = 'bad'
          return 'oops'
        }
      }
    }
  }
  bad(() => view(input, { steps: [expand('obj', r('objects'))], format: call('try', b('obj')) }, options), 'CALL')
  assert.deepEqual(input[0].fields.objects[0].inner, ['ok'])
  assert.ok(!Object.isFrozen(input[0].fields))
})

test('derived identity survives inserting an unrelated earlier sibling and uses stable producer IDs', () => {
  const child = { id: 'original', steps: [{ id: 'define', compute: { xs: ['lit', ['a', 'a']] } }, expand('x', c('xs'))] }
  const rows = children => leaves(view([record('s', {})], { children }).tree).filter(l => l.route.includes('original'))
  const original = rows([child])
  assert.deepEqual(rows([{ id: 'inserted' }, child]), original)
  assert.deepEqual(rows([{ ...child, steps: [{ id: 'keep', where: true }, ...child.steps] }]), original)
})

test('group path and binding history are immutable while running aggregate callbacks', () => {
  const root = {
    steps: [expand('x', r('items'))], group: { by: b('x') },
    aggregate: { n: ['sum', 'occurrence', call('probe', get('g', 'root', 'path'), get('history'))] }
  }
  const options = {
    functions: {
      'probe@1': {
        description: 'check frozen', args: ['array', 'array'], returns: 'number',
        run: (path, history) => Object.isFrozen(path) && Object.isFrozen(history[0]) ? 1 : 0
      }
    }
  }
  assert.equal(view([record('x', { items: ['a'] })], root, options).tree[0].summary.n, 1)
})

test('branch types and illegal references fail before evaluating rows', () => {
  bad(() => view([], { format: ['if', true, 'yes', 23] }), 'TYPE', { path: ['root', 'format', 3] })
  bad(() => view([], { format: get('g', 'root', 'key', 'typo') }), 'SCOPE')
  bad(() => view([], { format: get('history', 'wrong') }), 'SCOPE')
  bad(() => view([], { steps: [{ id: 'a', compute: { x: 1 } }], format: c('x', 'bad') }), 'SCOPE')
})
