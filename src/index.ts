import { at, diagnostic, fail, Missing } from "./model.js"
import type {
  Binding, Bucket, Context, Diagnostic, Origin, Json, Leaf, Options,
  Projection, Row, Scalar, Site, Value
} from "./model.js"
import { type Locations, RetainedInputs } from "./data.js"
import type { Meter } from "./meter.js"
import { position, isIndex, own, shape, snapshots } from "./data.js"
import { compiler, standard, truth, type Expr } from "./expressions.js"
import { plan } from "./plan.js"
import type { Drill, Plan } from "./plan.js"
import { key, ordered, summarize, text } from "./buckets.js"

export { parseDocument } from "./data.js"
export { ProjectionError, Missing } from "./model.js"
export type {
  Binding, Bucket, Diagnostic, Fields, Json, Leaf, Options, Origin,
  Projection, PureFunction, RecordKey, Snapshot, Template, TemplateNode, Expression, Value
} from "./model.js"

// Use the entire logical ancestry (including hidden groups) for replay.
export function bucketId(view:string, ctx:Context) {
  return JSON.stringify([view, ctx.route, Object.values(ctx.g).map(g => g.path)])
}

function display(expr:Expr,ctx:Context) {
  return expr.render?.(ctx) ?? {text:text(expr,ctx)}
}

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
  const retained=rawSources instanceof RetainedInputs?rawSources:undefined
  const locations: Locations = retained?.locations??new WeakMap()
  const catalog = new Map(Object.entries({ ...standard, ...options.functions }))
  const inputs = retained?.sources??shape(rawSources, { path: ["sources"] })
  const doc = plan(own(template, { path: [] }), inputs, compiler(catalog, locations), maxDepth)
  return traverse(inputs, doc, locations, options, undefined, retained)
}

export function traverse(inputs: ReturnType<typeof shape>, doc: ReturnType<typeof plan>, locations: Locations,
  options: Options, meter?: Meter, retained?: RetainedInputs): Projection {
  const maxDepth = options.maxDepth ?? 64
  const maxRows = options.maxRows ?? 100_000
  check(doc.root.site, 1)
  const sources = retained?.records ?? snapshots(inputs, doc.selected, locations, meter)
  const param = shape(own(options.params ?? {}, { path: ["param"] }, locations, "parameters"), { path: ["param"] })
  const warnings: Diagnostic[] = []
  let generated = 0
  let emitted = 0

  function check(site: Site, level: number) {
    if (level > maxDepth) fail(site, "DEPTH_LIMIT", "Combined depth exceeded")
    if (options.cancelled?.()) fail(site, "CANCELLED", "Projection cancelled")
  }
  function charge(site: Site, row: Row) {
    meter?.work(1, site)
    if (generated >= maxRows) fail(site, "ROW_LIMIT", "Generated row budget exceeded", row)
    generated++
  }

  function select(row: Row, site: Site, alias: string, values: Json[], index: number,
    ordinals?: Map<string, number>, prefix?: Json[]): Row {
    const value = values[index]
    const base = locations.get(values)
    if (!base) fail(site, "COLLECTION", "Missing collection identity", row)
    const { path, derived, contributor } = position(base, index)
    const origin: Origin | undefined = derived === undefined ?
      row.input.origins.get(JSON.stringify(path)) ?? { path } : undefined
    const token = origin?.objectId !== undefined ? ["id", origin.objectId] :
      derived === undefined ? ["path", path] : ["derived", derived, path]
    const objectKey = JSON.stringify([row.input.record, token])
    meter?.string(objectKey)
    const ordinal = ordinals?.get(objectKey) ?? 0
    if (origin?.objectId !== undefined || base.positions) ordinals?.set(objectKey, ordinal + 1)
    if (origin) {
      Object.freeze(origin.path)
      Object.freeze(origin)
    }
    const entry: Binding = Object.freeze({
      node: site.node!, step: site.step ?? site.node!, alias, value, index, ordinal, objectKey,
      ...(origin && { origin }),
      ...(contributor && {contributor:row.input.origins.get(JSON.stringify(contributor)) ?? {path:contributor}}),
      ...(prefix && { drillDepth: prefix.length })
    })
    meter?.allocate(row.history.length + 1 + (prefix?.length ?? 0))
    const history = [...row.history, entry]
    Object.freeze(history)
    if (prefix) {
      locations.set(prefix, base)
      Object.freeze(prefix)
    }
    return { ...row, history, b: { ...row.b, [alias]: prefix ?? value } }
  }

  function transform(node: Plan, ctx: Context, inherited: Row[], level: number): Row[] {
    let rows = node.replaceSources ? [] : inherited
    if (node.sources.length) {
      rows = rows.slice()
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
          meter?.work(1, step.site)
          const env = { ...ctx, row }
          return truth(step.where.read(env), step.where.site, env)
        })
      } else if ("compute" in step) {
        rows = rows.map(row => {
          meter?.work(1, step.site)
          meter?.allocate(Object.keys(row.c).length + step.compute.length)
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
          meter?.work(1, step.site)
          const values = collection(step.expand.read({ ...ctx, row }), step.expand.site, row)
          const ordinals = new Map<string, number>()
          for (let i = 0; i < values.length; i++) {
            charge(step.site, row)
            expanded.push(select(row, step.site, step.as, values, i, ordinals))
          }
        }
        rows = expanded
      }
    }
    return rows
  }

  function finish(node: Plan, ctx: Context, rows: Row[], level: number, depth: number): (Bucket | Leaf)[] {
    if (node.children.length) return node.children.flatMap(child => visit(child, ctx, rows, level + 1, depth))
    const sorted = ordered(rows, node.sort, row => ({ ...ctx, row }), meter)
    const paths = Object.values(ctx.g).map(g => g.path)
    return sorted.map((row): Leaf => {
      const input = row.input
      Object.freeze(row.c)
      Object.freeze(row.b)
      Object.freeze(input.record)
      const tokens = row.history.map(h => [h.step, h.objectKey, h.ordinal, h.drillDepth])
      const id = JSON.stringify([doc.id, ctx.route, row.introducedAt, input.record, tokens, paths])
      const label = node.format ? display(node.format, { ...ctx, row }) : {text:String(input.record[2])}
      meter?.string(id)
      meter?.output(node.site, label.text, true)
      emitted++
      return {
        kind: "leaf", id, depth, record: input.record, revision: input.revision, source: input.source,
        introducedAt: row.introducedAt, route: ctx.route, groups: ctx.g, history: row.history,
        computed: row.c, bindings: row.b,
        ...label
      }
    })
  }

  // Summaries and group sort keys see the entire bucket before any child runs.
  function partition(node: Plan, ctx: Context, buckets: Map<Scalar | undefined, Row[]>,
    level: number, depth: number, paths?: Map<Row, Json[]>, prefix: Scalar[] = []): Bucket[] {
    const rule = node.group ?? node.drill
    const scopes = Array.from(buckets, ([raw, rows]) => {
      meter?.bucket(node.site)
      const path = raw === undefined ? [] : [...prefix, raw]
      const group = { ...(raw !== undefined && { key: raw }), path, summary: {} }
      const env = summarize(ctx, node.id, group, node.measures, rows, meter)
      return { rows, env, raw, path }
    })
    const peers = ordered(scopes, rule && !buckets.has(undefined) ? rule.sort : [], s => s.env, meter)
    return peers.map(({ rows, env, raw, path }): Bucket => {
      const show = raw !== undefined && !!rule?.show
      const label = raw !== undefined && rule?.label ? display(rule.label, env) :
        {text: raw === undefined ? "" : raw === null ? "(null)" : String(raw)}
      const start = emitted
      const childDepth = depth + Number(show)
      const children = node.drill && paths ?
        descend(node, node.drill, env, rows, level, childDepth, paths, path) :
        finish(node, env, rows, level, childDepth)
      const id = bucketId(doc.id, env)
      meter?.string(id)
      const visible = show && (node.keepEmpty || emitted > start)
      if (visible) {
        meter?.output(node.site, label.text, false)
        emitted++
      }
      return {
        ...env.g[node.id], kind: raw === undefined ? "scope" : node.section ? "section" : "group",
        node: node.id, id, depth, show: visible, label:label.text, children,
        ...(label.presentation && {presentation:label.presentation})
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
      meter?.work(1, site)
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
      const next = select(row, site, drill.as, values, i, undefined, values.slice(0, i + 1))
      nextPaths.set(next, values)
      append(buckets, raw, next)
    }
    check(site, level)
    const deeper = partition(node, ctx, buckets, level + 1, depth, nextPaths, prefix)
    return [...deeper, ...(terminal.length ? finish(node, ctx, terminal, level, depth) : [])]
  }

  function visit(node: Plan, parent: Context, incoming: Row[], level: number, depth: number): Bucket[] {
    check(node.site, level)
    meter?.work(incoming.length + 1, node.site)
    const route = [...parent.route, node.id]
    Object.freeze(route)
    const ctx = { ...parent, route }
    let rows = transform(node, ctx, incoming, level)
    if (node.section) return partition(node, ctx, new Map([[node.section, rows]]), level, depth)
    if (node.group) {
      const buckets = new Map<Scalar, Row[]>()
      const expr = node.group.by
      // A fixed heading can retain an empty day or supply a parent for
      // children with their own sources, even without an incoming record.
      if (node.fixedGroup) {
        const raw = key(expr.read(ctx), expr.site)
        if (raw !== Missing) buckets.set(raw, rows)
        return partition(node, ctx, buckets, level, depth)
      }
      for (const row of rows) {
        meter?.work(1, node.site)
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
