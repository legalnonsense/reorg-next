import test from 'node:test'
import assert from 'node:assert/strict'
import { main } from '../demo.mjs'

function demo(...args) {
  let stdout = '', stderr = ''
  const status = main(args, {
    log: line => { stdout += line + '\n' },
    error: line => { stderr += line + '\n' }
  })
  return { status, stdout, stderr }
}

test('demo renders flat and nested outlines and exits nonzero on invalid input', () => {
  const flat = demo('examples/items.json', 'examples/catalog.json')
  assert.equal(flat.status, 0, flat.stderr)
  assert.equal(flat.stdout, '• x/Map\n• y/Atlas\n• y/Map\n')
  const grouped = demo('examples/notes.json', 'examples/clocks.json')
  assert.equal(grouped.status, 0, grouped.stderr)
  assert.match(grouped.stdout, /displayed=180  elapsed=90\nwork  elapsed=90\n  • Clock K · 30 min/)
  const invalid = demo('examples/items.json', 'examples/clocks.json')
  assert.equal(invalid.status, 1)
  assert.equal(invalid.stdout, '')
  assert.equal(JSON.parse(invalid.stderr).code, 'SOURCE')
})
