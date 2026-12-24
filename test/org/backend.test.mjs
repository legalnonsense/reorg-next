import test from 'node:test'
import assert from 'node:assert/strict'
import { project } from '../../dist/index.js'
import { b, c, call, expand, leaves, lines, r, template } from '../helpers.mjs'
import { path, json, samples, repeat } from './support.mjs'

test('native Org capability profile and per-file settings isolation', async t => {
  const extra = samples(t, {plain:'* DEADLINE Unconfigured\n* NEXT Another\n* TODO Defaults\n'})
  const settings = json('workflow.json')
  const result = await repeat({
    notes:path('dates.org'), edge:path('edges.org'),
    team:{file:path('inherit.org'),settings:{inheritProperties:['OWNER','TEAM','CODE'], excludeTags:['secret']}},
    workflow:{file:path('workflow.org'),settings}, ...extra
  })
  const {snapshots:s,backend} = result
  t.diagnostic(JSON.stringify(backend))
  assert.ok(backend.org && backend.emacs)
  const workflow = s.workflow.records.map(row => row.fields)
  assert.deepEqual(workflow.map(f=>f.todo), ['TASK','DEADLINE','OPP_DUE','EVENT','DONE','CANCELLED','TODO','NEXT','DEFERRED','DELEGATED','WAITING'])
  for (const f of workflow) {
    assert.equal(f.properties.CATEGORY,'Applications')
    assert.equal(f.todoType, ['DONE','CANCELLED'].includes(f.todo) ? 'done':'todo')
  }
  assert.equal(workflow[1].inheritedProperties.CATEGORY,'Applications')
  assert.equal(workflow[1].events[0].kind,'deadline')
  assert.equal(workflow[1].events[0].slots[0].day,'2025-01-10')
  const dead = s.workflow.records[1]
  const locate = target => result.lookup(['org',s.workflow.key,dead.id],s.workflow.revision,target).slices[0].toString()
  assert.equal(locate(['todo']),'DEADLINE')
  assert.equal(locate(['events',0]),'<2025-01-10 Fri -2d>')
  assert.equal(locate(['properties','CATEGORY']),'Applications')
  assert.deepEqual(s.plain.records.map(x=>x.fields.todo),[undefined,undefined,'TODO'])
  assert.deepEqual(s.plain.records[0].fields.properties,{})
  assert.deepEqual(s.team.records[1].fields.tags,['all','shared','work','blue'])
  assert.equal(s.team.records[1].fields.properties.OWNER,'Ada')
  assert.deepEqual(s.notes.records[0].fields.events.map(e=>e.kind),
    ['closed','scheduled','deadline','clock','clock','active','active','active','history','range'])
  assert.equal(s.edge.records[0].fields.events[4].kind,'state')
  assert.equal(s.edge.records[0].fields.events[8].tokens[1].cookies[0].marker,'.+')
  assert.ok(!Object.isFrozen(settings.todoSequences))
  const select = template({steps:[{id:'kw',where:call('equal',r('todo'),'DEADLINE')},
    expand('e',r('events')),{id:'when',compute:{day:b('e','slots',0,'day')}}],format:c('day')},['workflow'])
  assert.deepEqual(lines(project(s,select).tree),['2025-01-10'])
  assert.equal(leaves(project(s,template({},['workflow'])).tree).length,11)
})
