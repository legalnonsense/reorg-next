import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { project } from '../../dist/index.js'
import { readOrg } from '../../dist/org/index.js'
import { template, r, b, expand, leaves } from '../helpers.mjs'

const dir = mkdtempSync(join(tmpdir(), 'org-bench-'))
const file = join(dir, 'synthetic.org')
const view = template({
  steps: [expand('event', r('events')), expand('slot', b('event','slots'))],
  sort: [[b('slot','day'),'asc']], format: r('title')
})
try {
  for (const n of [100, 1000, 10000]) {
    const text = Array.from({length:n}, (_,i) =>
      '* TODO Task ' + i + ' :work:review:\nSCHEDULED: <2025-01-' + String(28-i%28).padStart(2,'0') + '>\nBody α\n').join('')
    writeFileSync(file, text)
    const start = performance.now()
    const { snapshots, timings, backend } = await readOrg({ main:file }, {timeoutMs:180000, emacs:process.env.EMACS})
    const normalized = performance.now()
    const {tree} = project(snapshots, view)
    const end = performance.now()
    assert.equal(snapshots.main.records.length, n)
    assert.equal(leaves(tree).length, n)
    console.log(JSON.stringify({n, backend, inputBytes:Buffer.byteLength(text), ...timings,
      projectionMs:end-normalized, totalMs:end-start}, (_,v) => typeof v === 'number' ? Math.round(v*10)/10 : v))
  }
} finally { rmSync(dir, {recursive:true}) }
