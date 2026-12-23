import test from 'node:test'
import assert from 'node:assert/strict'
import { Missing, project } from '../dist/index.js'
import { r, b, call, expand, group, record, snapshot, template, view, leaves, lines, freeze, key } from './helpers.mjs'

const P = record('P', { people: ['Bo', 'Ada'], tags: ['z', 'a', 'm'], points: 5, dates: ['05', '04'] })
const axes = [expand('person', r('people')), expand('tag', r('tags'))]
const root = {
  steps: axes, aggregate: {
    rows: ['count', 'occurrence'], records: ['count', 'record'],
    all: ['sum', 'occurrence', r('points')], once: ['sum', 'record', r('points')]
  },
  children: [group('people', b('person'), {
    children: [
      group('tags', b('tag'), { format: call('concat', b('person'), '/', b('tag')) })]
  })]
}
test('A: original and selected values survive repeated frozen runs and replacement', () => {
  const sources = freeze({ main: snapshot([P]) })
  const t = freeze(template(root))
  const first = project(sources, t)
  assert.deepEqual(project(sources, t), first)
  assert.deepEqual(first.tree[0].summary, { rows: 6, records: 1, all: 30, once: 5 })
  assert.deepEqual(lines(first.tree), [
    ['Ada', ['a', 'Ada/a'], ['m', 'Ada/m'], ['z', 'Ada/z']],
    ['Bo', ['a', 'Bo/a'], ['m', 'Bo/m'], ['z', 'Bo/z']]])
  const sample = leaves(first.tree)[1]
  assert.deepEqual(sample.route, ['root', 'people', 'tags'])
  assert.equal(sample.depth, 3)
  assert.deepEqual(sample.history.map(h => [h.value, h.index, h.origin.path]), [['Ada', 1, ['people', 1]], ['m', 2, ['tags', 2]]])
  const replacement = view([record('P', { ...P.fields, tags: ['m'] })], root)
  assert.deepEqual(leaves(replacement.tree).map(x => x.text), ['Ada/m', 'Bo/m'])
  assert.equal(leaves(first.tree).length, 6)
  assert.deepEqual(P.fields.tags, ['z', 'a', 'm'])
})

test('flat three-axis product and independent sibling pipelines', () => {
  const { tree } = view([P], {
    steps: [...axes, expand('date', r('dates'))],
    sort: ['date', 'person', 'tag'].map(k => [b(k), 'asc']),
    format: call('concat', b('date'), '/', b('person'), '/', b('tag'))
  })
  const rows = leaves(tree)
  assert.equal(new Set(rows.map(x => x.id)).size, 12)
  assert.equal(rows.filter(x => x.text.startsWith('04')).length, 6)
  assert.deepEqual([rows[0].text, rows[11].text], ['04/Ada/a', '05/Bo/z'])
  assert.deepEqual([rows[0], rows[11]].map(x => x.history.map(h => h.index)), [[1, 1, 1], [0, 0, 0]])
  const sibling = view([P], { children: [{ id: 'peopleTags', steps: axes }, { id: 'dates', steps: [expand('date', r('dates'))] }] })
  assert.deepEqual(sibling.tree[0].children.map(n => n.children.length), [6, 2])
})

const B = [
  record(1, { state: 'New', rank: 2, title: 'aa', hot: true }), record(2, { state: 'Wait', rank: 1, title: 'zz', hot: true }),
  record(3, { state: 'New', rank: 1, title: 'cc' }), record(4, { state: 'New', rank: 1, title: 'bb' }),
  record(5, { rank: 1, title: 'dd', hot: true })]
const rank = { description: 'Wait first', args: ['string'], returns: 'number', run: x => x === 'Wait' ? 0 : 1 }
test('B: custom order, inherited sort and branch-local overrides', () => {
  const state = { id: 'states', group: { by: r('state'), sort: [[call('rank', key('states')), 'asc']] }, sort: [[r('title'), 'asc']] }
  const hot = {
    id: 'hot', steps: [{ id: 'filter', where: r('hot') }], group: { by: 'Hot' },
    sort: [[r('title'), 'desc']], format: call('upper', r('title'))
  }
  const base = { format: r('title'), sort: [[r('rank'), 'asc']], children: [state] }
  const options = { functions: { 'rank@1': rank } }
  const before = view(B, base, options)
  const after = view(B, { ...base, children: [state, hot] }, options)
  assert.deepEqual(lines(after.tree), [['Wait', 'zz'], ['New', 'bb', 'cc', 'aa'], ['Hot', 'ZZ', 'DD', 'AA']])
  assert.deepEqual(after.tree[0].children.slice(0, 2), before.tree[0].children)
  assert.equal(new Set(leaves(after.tree).map(x => x.id)).size, 7)
  assert.equal(view(B, { group: { by: r('state') } }).tree[0].key, 'New')
  assert.deepEqual(lines(view(B, { ...base, children: [{ ...hot, resetSort: true, sort: [[r('title'), 'asc']] }] }).tree),
    [['Hot', 'AA', 'DD', 'ZZ']])
})

test('local append seeds enter once per bucket, without ancestor bindings', () => {
  const t = template({
    steps: [{ id: 'wait', where: call('equal', r('state'), 'Wait') }, expand('a', ['lit', ['x']])],
    group: { by: 'Only' }, children: [{ id: 'states', append: ['other'], group: { by: r('state') } }]
  })
  const { tree } = project({ main: snapshot(B), other: snapshot([record(6, { state: 'New' })], 'other') }, t)
  assert.deepEqual(lines(tree), [['Only', ['Wait', '2'], ['New', '6']]])
  assert.deepEqual(leaves(tree).map(x => [x.history.length, x.introducedAt]), [[1, 'root'], [0, 'states']])
})

const paths = [record('p', { path: ['A', 'B', 'C'], kind: 'red' }), record('q', { path: ['A', 'B'], kind: 'blue' }),
record('r', { path: ['A'], kind: 'red' }), record('s', { path: [], kind: 'blue' })]
const drill = { path: r('path'), as: 'path' }
test('C: drill has bounded terminals, ordered history, prefix totals and a named filter', () => {
  const { tree } = view(paths, { drill, aggregate: { n: ['count', 'occurrence'] }, children: [{ id: 'kind', group: { by: r('kind') } }] })
  assert.deepEqual(lines(tree), [['A', ['B', ['C', ['red', 'p']], ['blue', 'q']], ['red', 'r']], ['blue', 's']])
  assert.deepEqual(leaves(tree).map(x => x.depth), [5, 4, 3, 2])
  assert.deepEqual(leaves(tree)[0].history.map(x => [x.value, x.index, x.drillDepth]), [['A', 0, 1], ['B', 1, 2], ['C', 2, 3]])
  assert.deepEqual(leaves(tree).map(x => x.groups.root.summary.n), [1, 2, 3, 4])
  const by = call('deep', b('path'), r('kind'))
  const result = view(paths, { drill, children: [{ id: 'filtered', group: { by } }] },
    {
      functions: {
        'deep@1': {
          description: 'Keep deep entries', args: ['array', 'string'], returns: 'string',
          run: (path, kind) => path.length >= 2 ? kind.toUpperCase() : Missing
        }
      }
    })
  assert.deepEqual(lines(result.tree), [['A', ['B', ['C', ['RED', 'p']], ['BLUE', 'q']]]])
})

test('drill by prior prefix with local group sorting and history-based formatting', () => {
  const { tree } = view([record('one', { path: ['a', 'b'] }), record('two', { path: ['z'] })], {
    drill: {
      ...drill,
      by: ['if', call('missing', key('root')), ['get', 'segment'], call('concat', key('root'), '/', ['get', 'segment'])],
      sort: [[key('root'), 'desc']]
    },
    format: call('concat', ['get', 'history', 0, 'value'], '-', ['get', 'meta', 'id'])
  })
  assert.deepEqual(lines(tree), [['z', 'z-two'], ['a', ['a/b', 'a-one']]])
  assert.deepEqual(leaves(tree)[1].groups.root.path, ['a', 'a/b'])
})

test('appending the same source preserves separate introduction routes and resets row state', () => {
  const { tree } = view([record('P', { tags: ['x', 'y'] })], {
    steps: [expand('t', r('tags')), { id: 'remember', compute: { tag: b('t') } }],
    group: { by: b('t') },
    children: [{ id: 'again', append: ['main'], format: ['if', call('missing', ['get', 'c', 'tag']), 'new', b('t')] }]
  })
  assert.deepEqual(lines(tree), [['x', 'x', 'new'], ['y', 'y', 'new']])
  assert.equal(new Set(leaves(tree).map(l => l.id)).size, 4)
})
