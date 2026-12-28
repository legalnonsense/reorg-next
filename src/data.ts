import type { Meter } from "./meter.js"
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

export type Position = { path: Path, derived?: string, contributor?: Path }
export type Collection = Position & { positions?: Position[], contributors?: (Path | undefined)[] }
export function position(base: Collection, index: number): Position {
  return base.positions?.[index] ?? { path: [...base.path, index], derived: base.derived, contributor: base.contributors?.[index] }
}
// Arrays carry a location. A null marker means an object's descendants
// have already been indexed and the whole subtree can be shared by a get.
export type Locations = WeakMap<object, Collection | null>

// Own the values we expose to extensions. The collection index follows direct
// references through bindings, conditional arms and computed fields.
export function own(x: unknown, site: Site, locations?: Locations, derived?: string,
  mode: "copy" | "reference" = "copy", meter?: Pick<Meter,"work"|"allocate">): Json {
  const ancestors = new Set<object>()
  const path: Path = []
  function copy(v: unknown): Json {
    meter?.work(1,site)
    if (typeof v === "string" || typeof v === "boolean" || v === null) return v
    if (typeof v === "number" && finite(v)) return v
    // References contain validated data plus engine wrappers such as
    // history entries. Only new inputs are subject to the input depth limit.
    if (typeof v !== "object" || !v || ancestors.has(v) || (mode === "copy" && path.length > 512))
      fail(at(site, ...path), "VALUE", "Expected finite, acyclic JSON with safe integers and depth ≤ 512")
    if (mode === "reference" && locations?.has(v)) return v as Json
    meter?.allocate(Array.isArray(v) ? v.length : Object.keys(v).length)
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
      locations?.set(result, null)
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

// Snapshot order matters for arrays and records, but not for JSON object
// properties or the order in which the adapter supplied its origin map.
function sameJson(a: Json, b: Json): boolean {
  if (a === b) return true
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => sameJson(v, b[i]))
  if (!object(a) || !object(b)) return false
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(k => Object.hasOwn(b, k) && sameJson(a[k], b[k]))
}

function sameOrigins(a: Map<string, Origin>, b: Map<string, Origin>): boolean {
  if (a.size !== b.size) return false
  for (const [path, origin] of a) {
    const other = b.get(path)
    if (!other || !sameJson(origin, other)) return false
  }
  return true
}

export function snapshots(sources: Fields, selected: Set<string>, locations: Locations, meter?:Pick<Meter,"work"|"allocate">): Map<string, Input[]> {
  const root = { path: ["sources"] }
  const result = new Map<string, Input[]>()
  const bySource = new Map<string, { source: string, revision: string, records: Input[] }>()
  for (const source of selected) {
    const value = sources[source]
    const site = at(root, source)
    name(source, site)
    const data = shape(value, site, ["adapter", "key", "revision", "records"])
    const adapter = name(data.adapter, at(site, "adapter"))
    const key = name(data.key, at(site, "key"))
    const revision = name(data.revision, at(site, "revision"))
    const identity = JSON.stringify([adapter, key])
    const prior = bySource.get(identity)
    const entries = list(data.records, at(site, "records"))
    function conflict(loc: Site): never {
      fail(loc, "SNAPSHOT_CONFLICT", `Conflicting snapshots for aliases ${prior!.source} and ${source}`)
    }
    if (prior && revision !== prior.revision) conflict(at(site, "revision"))
    if (prior && entries.length !== prior.records.length) conflict(at(site, "records"))
    const ids = new Set<string | number>()
    const records: Input[] = []
    for (const [i, entry] of entries.entries()) {
      const loc = at(site, "records", i)
      const item = shape(entry, loc, ["id", "fields", "origins"])
      const id = item.id
      if (!(typeof id === "string" && id || typeof id === "number" && Number.isSafeInteger(id)))
        fail(loc, "ID", "Expected record ID")
      if (ids.has(id)) fail(loc, "DUPLICATE_RECORD", "Duplicate local ID")
      ids.add(id)
      const original = prior?.records[i]
      const fields = shape(own(item.fields, at(loc, "fields"), original ? undefined : locations, undefined, "copy", meter), loc)
      const refs = origins(item.origins === undefined ? [] : own(item.origins, loc, undefined, undefined, "copy", meter), loc, fields)
      if (original) {
        if (id !== original.record[2]) conflict(at(loc, "id"))
        if (!sameJson(fields, original.fields)) conflict(at(loc, "fields"))
        if (!sameOrigins(refs, original.origins)) conflict(at(loc, "origins"))
      }
      records.push({
        source, revision, record: [adapter, key, id],
        fields: original?.fields ?? fields, origins: original?.origins ?? refs,
        meta: Object.freeze({ adapter, source, id })
      })
    }
    if (!prior) bySource.set(identity, { source, revision, records })
    result.set(source, records)
  }
  return result
}

// A worker owns one validated batch per generation. Index immutable input
// outside template allocation accounting, with cancellation during ingestion.
// Never reuse a machine, its bindings or the template's budget.
export class RetainedInputs {
  readonly locations: Locations = new WeakMap()
  readonly records: ReadonlyMap<string, Input[]>
  readonly sources: Fields
  constructor(raw: unknown, cancelled?: () => boolean, overlay?:{base:RetainedInputs,derive:(row:Input)=>Fields}) {
    // Preserve source vector positions when a derived field selects existing objects.
    if(overlay){
      this.locations=overlay.base.locations
      const records=new Map<string,Input[]>()
      this.sources=Object.create(null)
      for(const [alias,rows] of overlay.base.records){
        const source=overlay.base.sources[alias] as Fields
        const derived=rows.map(row=>({...row,fields:overlay.derive(row)}))
        records.set(alias,derived)
        this.sources[alias]={...source,records:(source.records as Fields[]).map((v,i)=>({...v,fields:derived[i].fields}))}
      }
      this.records=records
      return
    }
    this.sources = shape(raw, {path:["sources"]})
    let count = 0
    this.records = snapshots(this.sources, new Set(Object.keys(this.sources)), this.locations, {
      work() {
        if (!(count++ % 1024) && cancelled?.()) fail({path:["sources"]}, "CANCELLED", "Indexing cancelled")
      },
      allocate() {}
    })
  }
}
