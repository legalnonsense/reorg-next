import assert from 'node:assert/strict'
import { project, ProjectionError } from '../dist/index.js'

export const get = (ns, ...path) => ['get', ns, ...path]
export const r = (...path) => get('r', ...path)
export const b = (...path) => get('b', ...path)
export const c = (...path) => get('c', ...path)
export const key = id => get('g', id, 'key')
export const call = (name, ...args) => ['call', name + '@1', ...args]
export const expand = (as, expr) => ({ id: 'pick-' + as, expand: expr, as })
export const group = (id, by, extra = {}) => ({ id, group: { by, sort: [[key(id), 'asc']] }, ...extra })
export const record = (id, fields, origins = []) => ({ id, fields, origins })
export const snapshot = (records, key = 'main', adapter = 'test') => ({ adapter, key, revision: '1', records })
export const template = (root, from = ['main']) => ({ version: 1, id: 'view', from, root: { id: 'root', ...root } })
export const view = (records, root, options) => project({ main: snapshot(records) }, template(root), options)
export const leaves = nodes => nodes.flatMap(n => n.kind === 'leaf' ? [n] : leaves(n.children))
export const lines = nodes => nodes.flatMap(n => n.kind === 'leaf' ? [n.text] :
  n.show ? [[n.label, ...lines(n.children)]] : lines(n.children))
export function bad(fn, code, details = {}) {
  assert.throws(fn, error => {
    assert.ok(error instanceof ProjectionError, String(error))
    for (const [k, v] of Object.entries({ code, ...details })) assert.deepEqual(error.diagnostic[k], v)
    return true
  })
}
export function freeze(x) {
  if (x && typeof x === 'object') {
    Object.values(x).forEach(freeze)
    Object.freeze(x)
  }
  return x
}
