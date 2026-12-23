import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseDocument, project } from '../dist/index.js'
import { get, r, b, c, call, expand, group, template, leaves, lines, freeze } from './helpers.mjs'

const fixture = name => parseDocument(readFileSync('examples/' + name + '.json', 'utf8'))
const input = freeze(fixture('notes'))
const date = b('slot', 'day'), time = b('slot', 'time')
const steps = [
  expand('event', r('events')),
  { id: 'active', where: call('include', b('event', 'kind')) },
  expand('slot', b('event', 'slots'))
]
const flat = {
  steps, sort: [[date, 'asc'], [time, 'asc']],
  format: call('concat', date, ['if', call('missing', time), '', call('concat', ' ', time)], ' ', r('title'))
}
const datePart = index => ({ description: 'ISO date component', args: ['string'], returns: 'number', run: s => Number(s.split('-')[index]) })
const options = {
  functions: {
    'include@1': {
      description: 'Active planning', args: ['string'], returns: 'boolean',
      run: x => ['deadline', 'scheduled', 'active', 'range'].includes(x)
    },
    'year@1': datePart(0), 'month@1': datePart(1), 'day@1': datePart(2)
  }
}
const run = (root, source = input) => project(source, template(root, ['notes']), options).tree
test('D: flat chronology keeps event and slot provenance after sorting', () => {
  const tree = run(flat)
  assert.deepEqual(lines(tree), ['01', '02', '04 09:00', '04 17:00', '05', '07', '08', '09'].map(x => '2025-01-' + x + ' Inspect'))
  const rows = leaves(tree)
  assert.ok(rows.every(x => x.depth === 1))
  assert.deepEqual(rows[3].history.map(h => h.origin.path), [['events', 4], ['events', 4, 'slots', 0]])
  assert.deepEqual(rows[3].history[0].origin.spans, [[130, 152]])
  assert.equal(rows[3].revision, 'r1')
  assert.equal(rows[6].bindings.event.id, 'R')
  assert.deepEqual(rows[6].history.map(h => h.index), [7, 1])
  assert.deepEqual(rows[6].history[1].origin, input.notes.records[0].origins[3])
  assert.equal(leaves(run({ ...flat, steps: [steps[0], steps[2]] })).length, 12)
  const copy = structuredClone(input)
  copy.notes.records[0].fields.events[4].slots[0].time = '09:00'
  const tied = leaves(run(flat, copy)).slice(2, 4)
  assert.deepEqual(tied.map(x => x.history[0].origin.objectId), ['M', 'E'])
  assert.notEqual(tied[0].id, tied[1].id)
  assert.equal(tied[0].text, tied[1].text)
})
test('D: calendar grouping reuses the same fan-out, numeric keys and per-day totals', () => {
  const days = group('days', c('day'), { aggregate: { count: ['count', 'occurrence'], records: ['count', 'record'] } })
  const months = group('months', c('month'), { children: [days] })
  months.group.label = 'January'
  const calendar = {
    ...flat, steps: [...steps, {
      id: 'parts', compute: {
        month: call('month', date), day: call('day', date), year: call('year', date)
      }
    }], children: [group('years', c('year'), { children: [months] })]
  }
  const [root] = run(calendar)
  const month = root.children[0].children[0]
  assert.deepEqual([root.children.length, root.children[0].key, month.key, month.label], [1, 2025, 1, 'January'])
  assert.deepEqual(month.children.map(n => n.key), [1, 2, 4, 5, 7, 8, 9])
  assert.deepEqual(month.children[2].summary, { count: 2, records: 1 })
  assert.deepEqual(leaves([root]).map(x => x.bindings.event.id), ['S', 'D', 'M', 'E', 'V', 'R', 'R', 'R'])
  const shorter = structuredClone(input)
  shorter.notes.records[0].fields.events[7].slots.pop()
  assert.deepEqual(leaves(run(calendar, shorter)).map(x => x.id), leaves([root]).slice(0, -1).map(x => x.id))
})
test('clock measure counts selected objects independently of repeated tag occurrences', () => {
  const t = fixture('clocks')
  const [root] = project(input, t).tree
  assert.deepEqual(root.summary, { displayed: 180, elapsed: 90 })
  assert.deepEqual(root.children.map(n => [n.label, n.summary.elapsed]), [['work', 90], ['review', 90]])
  assert.equal(leaves([root]).length, 4)
  const changed = structuredClone(input)
  changed.notes.records[0].fields.events[9].minutes = 30
  assert.equal(project(changed, t).tree[0].summary.elapsed, 60)
  // Reverse the axes. Object identity must be independent of the outer tag.
  t.root.steps.unshift(t.root.steps.pop())
  assert.deepEqual(project(input, t).tree[0].summary, root.summary)
})
test('F: grouped labels and structural round trip of the portable flat example', () => {
  const source = fixture('items'), original = fixture('catalog')
  const before = project(source, original)
  assert.deepEqual(lines(before.tree), ['x/Map', 'y/Atlas', 'y/Map'])
  const draft = structuredClone(original)
  draft.root.sort[1][1] = 'desc'
  const roundTrip = parseDocument(JSON.stringify(draft))
  assert.deepEqual(roundTrip, draft)
  const after = project(source, roundTrip)
  assert.deepEqual(lines(after.tree), ['x/Map', 'y/Map', 'y/Atlas'])
  assert.deepEqual(leaves(after.tree).map(x => x.id).sort(), leaves(before.tree).map(x => x.id).sort())
  original.root.group = { by: b('label'), sort: [[get('g', 'all', 'key'), 'asc']] }
  const grouped = project(source, original).tree
  assert.deepEqual(lines(grouped), [['x', 'x/Map'], ['y', 'y/Atlas', 'y/Map']])
  assert.deepEqual(leaves(grouped).map(x => x.record[2]), ['J', 'K', 'J'])
})
