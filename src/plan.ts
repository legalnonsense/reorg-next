import { at, diagnostic, fail, object, ProjectionError, scalarOrder } from "./model.js"
import type { Fields, Json, Site } from "./model.js"
import { list, name, shape } from "./data.js"
import type { Compile, Expr, Scope } from "./expressions.js"

type Step = { site: Site } & (
  { where: Expr } | { expand: Expr, as: string } | { compute: [string, Expr][] }
)
export type Sort = { expr: Expr, desc: boolean }[]
export type Measure = { name: string, basis: "record" | "occurrence" | { alias: string }, value?: Expr }
type Partition = { show: boolean, label?: Expr, sort: Sort, by?: Expr }
export type Drill = Partition & { path: Expr, as: string }
export type Plan = {
  id: string
  section?: string
  fixedGroup?: boolean
  keepEmpty?: boolean
  site: Site
  replaceSources?: boolean
  sources: string[]
  steps: Step[]
  group?: Partition & { by: Expr }
  drill?: Drill
  measures: Measure[]
  sort: Sort
  format?: Expr
  children: Plan[]
}

function dependencies(expr: Json, result: Set<string>) {
  if (!Array.isArray(expr) || expr[0] === "lit") return
  if (expr[0] === "get" && expr[1] === "c" && typeof expr[2] === "string") result.add(expr[2])
  for (const arg of expr.slice(1)) dependencies(arg, result)
}

function computations(fields: Fields, scope: Scope, site: Site, compile: Compile): [string, Expr][] {
  const pending = new Map<string, Set<string>>()
  for (const key of Object.keys(fields).sort(scalarOrder)) {
    name(key, site)
    if (scope.computed.has(key)) fail(site, "SCOPE", "Duplicate computed field " + key)
    const refs = new Set<string>()
    dependencies(fields[key], refs)
    pending.set(key, new Set([...refs].filter(k => Object.hasOwn(fields, k))))
  }
  // A min-heap of ready keys preserves the scalar tie break without
  // rescanning a potentially document-sized graph after every field.
  const dependents = new Map<string,string[]>()
  const ready:string[]=[]
  function push(key:string) {
    let i=ready.length
    while (i>0) {
      const parent=(i-1)>>1
      if (scalarOrder(ready[parent],key)<=0) break
      ready[i]=ready[parent]
      i=parent
    }
    ready[i]=key
  }
  function pop() {
    const key=ready[0], last=ready.pop()!
    if (ready.length) {
      let i=0
      while (2*i+1<ready.length) {
        let next=2*i+1
        if (next+1<ready.length && scalarOrder(ready[next+1],ready[next])<0) next++
        if (scalarOrder(last,ready[next])<=0) break
        ready[i]=ready[next]
        i=next
      }
      ready[i]=last
    }
    return key
  }
  for (const [key,deps] of pending) {
    if (!deps.size) push(key)
    for (const dep of deps) {
      if (!dependents.has(dep)) dependents.set(dep,[])
      dependents.get(dep)!.push(key)
    }
  }
  const result: [string, Expr][] = []
  while (ready.length) {
    const key=pop()
    const expr = compile(fields[key], scope, at(site, "compute", key))
    scope.computed.set(key, expr)
    result.push([key, expr])
    pending.delete(key)
    for (const child of dependents.get(key)??[]) {
      const deps=pending.get(child)!
      deps.delete(key)
      if (!deps.size) push(child)
    }
  }
  if (pending.size) fail(site, "CYCLE", "Cyclic dependencies among " + [...pending.keys()].join(", "))
  return result
}

export function plan(raw: Json, sources: Fields, compile: Compile, maxDepth: number,
  select?: (site: Site) => string[] | undefined) {
  const ids = new Set<string>()
  const selected = new Set<string>()
  function identify(id: Json, site: Site) {
    const key = name(id, at(site, "id"))
    if (ids.has(key)) fail(at(site, "id"), "DUPLICATE_ID", "Duplicate ID " + key)
    ids.add(key)
    return key
  }
  function resolve(value: Json, site: Site) {
    const seen = new Set<string>()
    return (select?.(site) ?? list(value, site)).map((s, i) => {
      const key = name(s, at(site, i))
      if (!Object.hasOwn(sources, key))
        throw new ProjectionError(diagnostic(site, "SOURCE", "Unknown source " + key), [...site.path, i])
      const data = shape(sources[key], site)
      const identity = JSON.stringify([name(data.adapter, site), name(data.key, site)])
      selected.add(key)
      if (seen.has(identity))
        throw new ProjectionError(diagnostic(site, "SOURCE", "Duplicate source " + key), [...site.path, i])
      seen.add(identity)
      return key
    })
  }
  function sort(raw: Json = [], scope: Scope, site: Site): Sort {
    return list(raw, site).map((x, i) => {
      const loc = at(site, i)
      if (!Array.isArray(x) || x.length !== 2 || (x[1] !== "asc" && x[1] !== "desc"))
        fail(loc, "SORT", "Expected [key, asc or desc]")
      return { expr: compile(x[0], scope, at(loc, 0), "scalar"), desc: x[1] === "desc" }
    })
  }
  function node(value: Json, loc: Site, parent: Scope, depth: number, inherited: Sort, format?: Expr): Plan {
    const site = { ...loc, node: object(value) && typeof value.id === "string" ? value.id : undefined }
    if (depth > maxDepth) fail(site, "DEPTH_LIMIT", "Template exceeds depth limit")
    const data = shape(value, site, ["id", "note", "steps", "sort", "resetSort", "format", "children", "aggregate", "group", "drill",
      ...(depth > 1 ? ["append"] : [])])
    const id = identify(data.id, site)
    if ("note" in data && typeof data.note !== "string") fail(site, "TYPE", "Expected note text")
    const scope: Scope = {
      bindings: new Set(parent.bindings), computed: new Map(parent.computed),
      groups: new Map(parent.groups)
    }
    function bind(alias: Json, loc: Site) {
      const key = name(alias, loc)
      if (scope.bindings.has(key)) fail(loc, "SCOPE", "Duplicate binding " + key)
      scope.bindings.add(key)
      return key
    }
    const steps: Step[] = []
    for (const [i, item] of list(data.steps === undefined ? [] : data.steps, at(site, "steps")).entries()) {
      const pos = at(site, "steps", i)
      const step = shape(item, pos, ["id", "note", "expand", "as", "where", "compute"])
      const here = { ...pos, step: identify(step.id, pos) }
      if ("note" in step && typeof step.note !== "string") fail(here, "TYPE", "Expected note text")
      if (["expand", "where", "compute"].filter(k => k in step).length !== 1 || ("expand" in step) !== ("as" in step))
        fail(here, "STEP", "Expected one operation and an alias only for expansion")
      if ("expand" in step) {
        if (Array.isArray(step.expand) && Array.isArray(step.expand[0]))
          fail(here, "AXES", "Expand one collection per step")
        const expand = compile(step.expand, scope, at(here, "expand"), "array")
        steps.push({ site: here, expand, as: bind(step.as, here) })
      } else if ("where" in step) {
        steps.push({ site: here, where: compile(step.where, scope, at(here, "where"), "boolean") })
      } else {
        steps.push({ site: here, compute: computations(shape(step.compute, here), scope, here, compile) })
      }
    }
    if ("drill" in data && "group" in data) fail(site, "PARTITION", "Choose group or drill")
    const result: Plan = {
      id, site, steps, sort: [], children: [], measures: [],
      sources: depth === 1 ? resolve(doc.from, { node: id, path: ["from"] }) :
        "append" in data ? resolve(data.append, at(site, "append")) : []
    }
    const isDrill = "drill" in data
    const partSite = at(site, isDrill ? "drill" : "group")
    const part = isDrill || "group" in data ?
      shape(isDrill ? data.drill : data.group, partSite, ["by", "show", "label", "sort", ...(isDrill ? ["path", "as"] : [])]) : undefined
    if (part) {
      if ("show" in part && typeof part.show !== "boolean") fail(partSite, "TYPE", "Expected boolean show")
      const base = { sort: [], show: part.show !== false }
      if (isDrill) {
        const path = compile(part.path, scope, at(partSite, "path"), "array")
        const as = bind(part.as, partSite)
        result.drill = { ...base, path, as }
      } else {
        result.group = { ...base, by: compile(part.by, scope, at(partSite, "by"), "scalar") }
      }
    }

    // Current key exists while measures run. Publish their names together only
    // after validation so a measure cannot depend on itself or a peer.
    const names = new Set<string>()
    scope.groups.set(id, names)
    const aggregate = shape(data.aggregate === undefined ? {} : data.aggregate, at(site, "aggregate"))
    for (const [key, rawMeasure] of Object.entries(aggregate)) {
      const here = at(site, "aggregate", key)
      const m = list(rawMeasure, here)
      if (!(m[0] === "count" && m.length === 2 || m[0] === "sum" && m.length === 3))
        fail(here, "MEASURE", "Expected count or sum")
      const basis = m[1]
      let unit: Measure["basis"]
      if (basis === "record" || basis === "occurrence") unit = basis
      else if (Array.isArray(basis) && basis.length === 2 && basis[0] === "object" &&
        typeof basis[1] === "string" && scope.bindings.has(basis[1])) unit = { alias: basis[1] }
      else fail(here, "BASIS", "Unknown aggregate basis or alias")
      const value = m.length === 3 ? compile(m[2], scope, at(here, 2), "number") : undefined
      if (unit === "record" && value?.selected) fail(here, "BASIS", "Record sum depends on selection")
      result.measures.push({ name: name(key, here), basis: unit, value })
    }
    for (const m of result.measures) names.add(m.name)
    // At descent time the prior prefix and its summary are already available.
    if (result.drill && part && "by" in part) {
      result.drill.by = compile(part.by, { ...scope, segment: true }, at(partSite, "by"), "scalar")
    }
    const partition = result.group ?? result.drill
    if (part && partition) {
      const header = { ...scope, heading: true }
      partition.sort = sort(part.sort, header, at(partSite, "sort"))
      if ("label" in part) partition.label = compile(part.label, header, at(partSite, "label"), "string")
    }
    if ("resetSort" in data && typeof data.resetSort !== "boolean") fail(site, "TYPE", "Expected boolean resetSort")
    result.sort = [...(data.resetSort ? [] : inherited), ...sort(data.sort, scope, at(site, "sort"))]
    result.format = "format" in data ? compile(data.format, scope, at(site, "format"), "string") : format
    if ("children" in data) result.children = list(data.children, at(site, "children")).map((child, i) =>
      node(child, at(site, "children", i), scope, depth + 1, result.sort, result.format))
    return result
  }
  const doc = shape(raw, { path: [] }, ["id", "version", "from", "root", "note"])
  if (doc.version !== 1) fail({ path: ["version"] }, "VERSION", "Expected version 1")
  if ("note" in doc && typeof doc.note !== "string") fail({ path: ["note"] }, "TYPE", "Expected note text")
  const id = name(doc.id, { path: ["id"] })
  const root = node(doc.root, { path: ["root"] }, { bindings: new Set(), computed: new Map(), groups: new Map() }, 1, [])
  return { id, root, selected }
}
