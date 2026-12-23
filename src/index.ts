import { at, diagnostic, fail, Missing } from "./model.js"
import type {
  Binding, Bucket, Context, Diagnostic, Origin, Json, Leaf, Options,
  Projection, Row, Scalar, Site, Value
} from "./model.js"
import type { Locations } from "./data.js"
import { isIndex, own, shape, snapshots } from "./data.js"
import { compiler, creation, standard, truth } from "./expressions.js"
import { plan } from "./plan.js"
import type { Drill, Plan } from "./plan.js"
import { key, ordered, summarize, text } from "./buckets.js"

export { parseDocument } from "./data.js"
export { ProjectionError, Missing } from "./model.js"
export type {
  Binding, Bucket, Diagnostic, Fields, Json, Leaf, Options, Origin,
  Projection, PureFunction, RecordKey, Snapshot, Template, TemplateNode, Expression, Value
} from "./model.js"

function collection(value: Value, site: Site, row: Row): Json[] {
  if (value === null || value === Missing) return []
  if (!Array.isArray(value)) fail(site, "COLLECTION", "Expected an array", row)
  return value
}

// Compilation precedes ingestion. No mutable state escapes from one run to another.
export function project(rawSources: unknown, template: unknown, options: Options = {}): Projection {
  const maxDepth = options.maxDepth ?? 64
  const maxRows = options.maxRows ?? 100_000
  if (!isIndex(maxRows) || !isIndex(maxDepth)) fail({ path: [] }, "LIMIT", "Invalid limits")
  const locations: Locations = new WeakMap()
  const catalog = new Map(Object.entries({ ...standard, ...options.functions }))
  const inputs = shape(rawSources, { path: ["sources"] })
  const doc = plan(own(template, { path: [] }), inputs, compiler(catalog, locations), maxDepth)
  check(doc.root.site, 1)
  const sources = snapshots(inputs, doc.selected, locations)
  const param = shape(own(options.params ?? {}, { path: ["param"] }, locations, "parameters"), { path: ["param"] })
  const warnings: Diagnostic[] = []
  let generated = 0
  let emitted = 0

  function check(site: Site, level: number) {
    if (level > maxDepth) fail(site, "DEPTH_LIMIT", "Combined depth exceeded")
    if (options.cancelled?.()) fail(site, "CANCELLED", "Projection cancelled")
  }
  function charge(site: Site, row: Row) {
    if (generated >= maxRows) fail(site, "ROW_LIMIT", "Generated row budget exceeded", row)
    generated++
  }

  function select(row: Row, ctx: Context, site: Site, alias: string, values: Json[], index: number,
    ordinals?: Map<string, number>, prefix?: Json[]): Row {
    const value = values[index]
    const base = locations.get(values) ?? { path: [], derived: creation({ ...ctx, row }, site) }
    const path = [...base.path, index]
    const origin: Origin | undefined = base.derived === undefined ?
      row.input.origins.get(JSON.stringify(path)) ?? { path } : undefined
    const token = origin?.objectId !== undefined ? ["id", origin.objectId] :
      base.derived === undefined ? ["path", path] : ["derived", base.derived, path]
    const objectKey = JSON.stringify([row.input.record, token])
    const ordinal = ordinals?.get(objectKey) ?? 0
    if (origin?.objectId !== undefined) ordinals?.set(objectKey, ordinal + 1)
    if (origin) {
      Object.freeze(origin.path)
      Object.freeze(origin)
    }
    const entry: Binding = Object.freeze({
      node: site.node!, step: site.step ?? site.node!, alias, value, index, ordinal, objectKey,
      ...(origin && { origin }), ...(prefix && { drillDepth: prefix.length })
    })
    const history = [...row.history, entry]
    Object.freeze(history)
    if (prefix) {
      locations.set(prefix, base)
      Object.freeze(prefix)
    }
    return { ...row, history, b: { ...row.b, [alias]: prefix ?? value } }
  }

  function transform(node: Plan, ctx: Context, inherited: Row[], level: number): Row[] {
    let rows = inherited
    if (node.sources.length) {
      rows = inherited.slice()
      for (const source of node.sources) for (const input of sources.get(source)!) {
        const seed: Row = { input, introducedAt: node.id, b: {}, c: {}, history: [] }
        Object.freeze(seed.history)
        charge(node.site, seed)
        rows.push(seed)
      }
    }
    for (const step of node.steps) {
      check(step.site, level)
      if ("where" in step) {
        rows = rows.filter(row => {
          const env = { ...ctx, row }
          return truth(step.where.read(env), step.where.site, env)
        })
      } else if ("compute" in step) {
        rows = rows.map(row => {
          const next = { ...row, c: { ...row.c } }
          for (const [field, expr] of step.compute) {
            const value = expr.read({ ...ctx, row: next })
            if (value !== Missing) Object.defineProperty(next.c, field, { value, enumerable: true })
          }
          return next
        })
      } else {
        const expanded: Row[] = []
        for (const row of rows) {
          const values = collection(step.expand.read({ ...ctx, row }), step.expand.site, row)
          const ordinals = new Map<string, number>()
          for (let i = 0; i < values.length; i++) {
            charge(step.site, row)
            expanded.push(select(row, ctx, step.site, step.as, values, i, ordinals))
          }
        }
        rows = expanded
      }
    }
    return rows
  }

  function finish(node: Plan, ctx: Context, rows: Row[], level: number, depth: number): (Bucket | Leaf)[] {
    if (node.children.length) return node.children.flatMap(child => visit(child, ctx, rows, level + 1, depth))
    const sorted = ordered(rows, node.sort, row => ({ ...ctx, row }))
    const paths = Object.values(ctx.g).map(g => g.path)
    return sorted.map((row): Leaf => {
      const input = row.input
      Object.freeze(row.c)
      Object.freeze(row.b)
      Object.freeze(input.record)
      const tokens = row.history.map(h => [h.step, h.objectKey, h.ordinal, h.drillDepth])
      const id = JSON.stringify([doc.id, ctx.route, row.introducedAt, input.record, tokens, paths])
      emitted++
      return {
        kind: "leaf", id, depth, record: input.record, revision: input.revision, source: input.source,
        introducedAt: row.introducedAt, route: ctx.route, groups: ctx.g, history: row.history,
        computed: row.c, bindings: row.b,
        text: node.format ? text(node.format, { ...ctx, row }) : String(input.record[2])
      }
    })
  }

  // Summaries and group sort keys see the entire bucket before any child runs.
  function partition(node: Plan, ctx: Context, buckets: Map<Scalar | undefined, Row[]>,
    level: number, depth: number, paths?: Map<Row, Json[]>, prefix: Scalar[] = []): Bucket[] {
    const rule = node.group ?? node.drill
    const scopes = Array.from(buckets, ([raw, rows]) => {
      const path = raw === undefined ? [] : [...prefix, raw]
      const group = { ...(raw !== undefined && { key: raw }), path, summary: {} }
      const env = summarize(ctx, node.id, group, node.measures, rows)
      return { rows, env, raw, path }
    })
    const peers = ordered(scopes, rule && !buckets.has(undefined) ? rule.sort : [], s => s.env)
    return peers.map(({ rows, env, raw, path }): Bucket => {
      const show = raw !== undefined && !!rule?.show
      const label = raw === undefined ? "" : rule?.label ? text(rule.label, env) : raw === null ? "(null)" : String(raw)
      const start = emitted
      const childDepth = depth + Number(show)
      const children = node.drill && paths ?
        descend(node, node.drill, env, rows, level, childDepth, paths, path) :
        finish(node, env, rows, level, childDepth)
      const id = JSON.stringify([doc.id, env.route, Object.values(env.g).map(g => g.path)])
      return {
        ...env.g[node.id], kind: raw === undefined ? "scope" : "group",
        node: node.id, id, depth, show: show && emitted > start, label, children
      }
    })
  }

  function descend(node: Plan, drill: Drill, ctx: Context, rows: Row[], level: number, depth: number,
    paths: Map<Row, Json[]>, prefix: Scalar[]): (Bucket | Leaf)[] {
    const buckets = new Map<Scalar, Row[]>()
    const terminal: Row[] = []
    const nextPaths = new Map<Row, Json[]>()
    const i = prefix.length
    const site = at(node.site, "drill")
    for (const row of rows) {
      const values = paths.get(row)!
      const segment = values[i]
      const env = { ...ctx, row, segment }
      const raw = segment === undefined || segment === null ? Missing :
        key(drill.by ? drill.by.read(env) : segment, drill.by?.site ?? site, row)
      if (raw === Missing || raw === null) {
        if (i + 1 < values.length) warnings.push(diagnostic(site, "UNREACHABLE", "Unused drill suffix", row))
        terminal.push(row)
        continue
      }
      if (level >= maxDepth) fail(site, "DEPTH_LIMIT", "Drill exceeds depth limit", row)
      const next = select(row, ctx, site, drill.as, values, i, undefined, values.slice(0, i + 1))
      nextPaths.set(next, values)
      append(buckets, raw, next)
    }
    check(site, level)
    const deeper = partition(node, ctx, buckets, level + 1, depth, nextPaths, prefix)
    return [...deeper, ...(terminal.length ? finish(node, ctx, terminal, level, depth) : [])]
  }

  function visit(node: Plan, parent: Context, incoming: Row[], level: number, depth: number): Bucket[] {
    check(node.site, level)
    const route = [...parent.route, node.id]
    Object.freeze(route)
    const ctx = { ...parent, route }
    let rows = transform(node, ctx, incoming, level)
    if (node.group) {
      const buckets = new Map<Scalar, Row[]>()
      for (const row of rows) {
        const expr = node.group.by
        const raw = key(expr.read({ ...ctx, row }), expr.site, row)
        if (raw !== Missing) append(buckets, raw, row)
      }
      return partition(node, ctx, buckets, level, depth)
    }
    const drill = node.drill
    const paths = new Map<Row, Json[]>()
    if (drill) {
      rows = rows.map(row => {
        const path = collection(drill.path.read({ ...ctx, row }), drill.path.site, row)
        const empty: Json[] = []
        Object.freeze(empty)
        const start = { ...row, b: { ...row.b, [drill.as]: empty } }
        paths.set(start, path)
        return start
      })
    }
    return partition(node, ctx, new Map([[undefined, rows]]), level, depth, paths)
  }

  const tree = visit(doc.root, { g: {}, route: [], param }, [], 1, 1)
  check(doc.root.site, 1)
  return { tree, warnings }
}

function append(buckets: Map<Scalar, Row[]>, key: Scalar, row: Row) {
  const members = buckets.get(key)
  if (members) members.push(row)
  else buckets.set(key, [row])
}
