import { mkdtempSync, writeFileSync, readFileSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { parseDocument, project } from '../../dist/index.js'
import { OrgError, readOrg } from '../../dist/org/index.js'
import { leaves, template } from '../helpers.mjs'

export const path = name => 'examples/org/' + name
export const fixture = name => readFileSync(path(name), 'utf8')
export const json = name => parseDocument(fixture(name))
export const read = (sources, options) => readOrg(sources, {emacs:process.env.EMACS, ...options})
export const errorCode = code => e => {
  assert.ok(e instanceof OrgError, String(e))
  assert.equal(e.diagnostic.code, code, e.message)
  return true
}

export function samples(t, contents) {
  const dir = mkdtempSync(join(tmpdir(), 'reorg-test-'))
  const entries = Object.entries(contents)
  const sources = Object.fromEntries(entries.map(([name,data]) => {
    const file = join(dir, name+'.org')
    writeFileSync(file,data)
    return [name,file]
  }))
  t.after(() => {
    try {
      assert.deepEqual(readdirSync(dir).sort(), entries.map(([name]) => name+'.org').sort())
      for (const [name,data] of entries) assert.deepEqual(readFileSync(sources[name]),Buffer.from(data))
    } finally { rmSync(dir, {recursive:true}) }
  })
  return sources
}

export async function repeat(request) {
  const before = Object.values(request).map(s => readFileSync(s.file ?? s))
  const result = await read(request)
  const again = await read(request)
  for (const key of ['snapshots','metadata','backend','warnings']) assert.deepEqual(again[key],result[key])
  for (const [name,source] of Object.entries(result.snapshots)) {
    const view = template({}, [name])
    const first = project(result.snapshots,view)
    assert.deepEqual(first,project(again.snapshots,view))
    assert.deepEqual(leaves(first.tree).map(l=>l.record[2]),source.records.map(r=>r.id))
  }
  assert.deepEqual(Object.values(request).map(s => readFileSync(s.file ?? s)), before)
  assert.ok(Object.isFrozen(result.snapshots))
  return result
}
