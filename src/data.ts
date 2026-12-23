import { at, fail, finite, object } from "./model.js"
import type { Fields, Input, Json, Origin, Path, Site } from "./model.js"

// Check duplicate names before returning the parsed draft. JSON.parse alone
// silently overwrites them. Once syntax is known valid, only object boundaries
// and quoted tokens followed by ':' matter here.
export function parseDocument(text: string): Json {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    fail({ path: [] }, "JSON", String(error))
  }
  const stack: Set<string>[] = []
  for (const match of text.matchAll(/"(?:\\[\s\S]|[^"\\])*"\s*:?|[{}]/g)) {
    const token = match[0]
    if (token === "{") stack.push(new Set())
    else if (token === "}") stack.pop()
    else if (token.endsWith(":")) {
      const name: string = JSON.parse(token.slice(0, -1))
      const keys = stack.at(-1)!
      if (keys.has(name)) fail({ path: [name] }, "DUPLICATE_KEY", "Duplicate JSON property at offset " + match.index)
      keys.add(name)
    }
  }
  return parsed as Json
}

export function shape(x: unknown, site: Site, allowed?: string[]): Fields {
  if (!object(x) || ![Object.prototype, null].includes(Object.getPrototypeOf(x))) fail(site, "SHAPE", "Expected a plain object")
  if (allowed) for (const name of Object.keys(x)) {
    if (!allowed.includes(name)) fail(at(site, name), "UNKNOWN_FIELD", "Unknown property " + name)
  }
  return x
}
export function list(x: unknown, site: Site): Json[] {
  if (!Array.isArray(x)) fail(site, "SHAPE", "Expected an array")
  return x
}
export function name(x: unknown, site: Site): string {
  if (typeof x !== "string" || !x) fail(site, "NAME", "Expected a nonempty string")
  return x
}
export function isIndex(x: unknown): x is number {
  return typeof x === "number" && Number.isSafeInteger(x) && x >= 0
}

export type Collection = { path: Path, derived?: string }
export type Locations = WeakMap<Json[], Collection>

// Own the values we expose to extensions. The collection index follows direct
// references through bindings, conditional arms and computed fields.
export function own(x: unknown, site: Site, locations?: Locations, derived?: string): Json {
  const ancestors = new Set<object>()
  const path: Path = []
  function copy(v: unknown): Json {
    if (typeof v === "string" || typeof v === "boolean" || v === null) return v
    if (typeof v === "number" && finite(v)) return v
    if (typeof v !== "object" || !v || ancestors.has(v) || path.length > 512)
      fail(at(site, ...path), "VALUE", "Expected finite, acyclic JSON with safe integers and depth ≤ 512")
    ancestors.add(v)
    let result: Fields | Json[]
    if (Array.isArray(v)) {
      const items: Json[] = []
      for (let i = 0; i < v.length; i++) {
        path.push(i)
        items.push(copy(v[i]))
        path.pop()
      }
      locations?.set(items, { path: [...path], derived })
      result = items
    } else {
      const proto = Object.getPrototypeOf(v)
      if (proto !== Object.prototype && proto !== null)
        fail(at(site, ...path), "VALUE", "Expected a plain JSON object")
      result = Object.fromEntries(Object.entries(v).map(([k, value]) => {
        path.push(k)
        const child = copy(value)
        path.pop()
        return [k, child]
      }))
    }
    ancestors.delete(v)
    Object.freeze(result)
    return result
  }
  return copy(x)
}

function origins(value: Json, site: Site, fields: Fields): Map<string, Origin> {
  const index = new Map<string, Origin>()
  for (const [i, raw] of list(value, site).entries()) {
    const loc = at(site, i)
    const info = shape(raw, loc, ["path", "objectId", "spans", "locator", "derived"])
    const path = list(info.path, at(loc, "path"))
    let target: Json = fields
    for (const key of path) {
      if (Array.isArray(target) && isIndex(key) && key < target.length) target = target[key]
      else if (object(target) && typeof key === "string" && Object.hasOwn(target, key)) target = target[key]
      else fail(loc, "ORIGIN", "Origin does not address an input field")
    }
    if ("objectId" in info) name(info.objectId, loc)
    if ("derived" in info && typeof info.derived !== "boolean") fail(loc, "ORIGIN", "Invalid derived flag")
    if ("spans" in info) for (const span of list(info.spans, loc)) {
      if (!Array.isArray(span) || span.length !== 2 || !isIndex(span[0]) || !isIndex(span[1]) || span[1] < span[0])
        fail(loc, "ORIGIN", "Invalid half-open byte span")
    }
    const k = JSON.stringify(path)
    if (index.has(k)) fail(loc, "ORIGIN", "Duplicate origin path")
    index.set(k, info as Origin)
  }
  return index
}

export function snapshots(sources: Fields, selected: Set<string>, locations: Locations): Map<string, Input[]> {
  const root = { path: ["sources"] }
  const result = new Map<string, Input[]>()
  for (const source of selected) {
    const value = sources[source]
    const site = at(root, source)
    name(source, site)
    const data = shape(value, site, ["adapter", "key", "revision", "records"])
    const adapter = name(data.adapter, at(site, "adapter"))
    const key = name(data.key, at(site, "key"))
    const revision = name(data.revision, at(site, "revision"))
    const ids = new Set<string | number>()
    const records: Input[] = []
    for (const [i, entry] of list(data.records, at(site, "records")).entries()) {
      const loc = at(site, "records", i)
      const item = shape(entry, loc, ["id", "fields", "origins"])
      const id = item.id
      if (!(typeof id === "string" && id || typeof id === "number" && Number.isSafeInteger(id)))
        fail(loc, "ID", "Expected record ID")
      if (ids.has(id)) fail(loc, "DUPLICATE_RECORD", "Duplicate local ID")
      ids.add(id)
      const fields = shape(own(item.fields, at(loc, "fields"), locations), loc)
      const refs = origins(item.origins === undefined ? [] : own(item.origins, loc), loc, fields)
      records.push({
        source, revision, fields, record: [adapter, key, id], origins: refs,
        meta: Object.freeze({ adapter, source, id })
      })
    }
    result.set(source, records)
  }
  return result
}
