import { at, fail, object, ProjectionError, Missing } from "./model.js"
import type { Context, Json, PureFunction, Site, Type, Value, Path } from "./model.js"
import { isIndex, name, own } from "./data.js"
import type { Meter } from "./meter.js"
import type { Locations } from "./data.js"

export const standard: Record<string, PureFunction> = {
  "concat@1": { description: "Join strings", args: [], rest: "string", returns: "string", run: (...xs) => xs.join("") },
  "upper@1": { description: "Uppercase", args: ["string"], returns: "string", run: x => String(x).toUpperCase() },
  "text@1": { description: "Scalar to text", args: ["scalar"], returns: "string", run: x => String(x) },
  "equal@1": {
    description: "Typed equality", args: ["scalar", "scalar"], returns: "boolean",
    inspectNullish: true, run: (x, y) => x === y
  },
  "missing@1": {
    description: "Absent", args: ["any"], returns: "boolean",
    inspectNullish: true, run: x => x === Missing
  },
  "isNull@1": {
    description: "Explicit null", args: ["any"], returns: "boolean",
    inspectNullish: true, run: x => x === null
  },
  "multiply@1": {
    description: "Product", args: ["number", "number"], returns: "number",
    run: (x, y) => Number(x) * Number(y)
  },
  "divide@1": {
    description: "Quotient", args: ["number", "number"], returns: "number",
    run: (x, y) => {
      if (y === 0) throw new Error("Division by zero")
      return Number(x) / Number(y)
    }
  }
}

export type Scope = {
  bindings: Set<string>
  computed: Map<string, Expr>
  groups: Map<string, Set<string>>
  heading?: boolean
  segment?: boolean
}
export type Expr = {
  site: Site
  type: Type
  compare?: (a: Value, b: Value) => number
  selected: boolean
  render?: (ctx: Context) => import("./presentation.js").Display
  read: (ctx: Context) => Value
}
export type Compile = (raw: Json, scope: Scope, site: Site, expected?: Type) => Expr

function typeOf(x: Value): Type {
  if (x === null || x === Missing) return "any"
  if (Array.isArray(x)) return "array"
  return typeof x as Type
}
function accepts(expected: Type, actual: Type) {
  return expected === "any" || actual === "any" || expected === actual ||
    (actual === "scalar" && expected !== "array" && expected !== "object") ||
    (expected === "scalar" && actual !== "array" && actual !== "object")
}
export function truth(value: Value, site: Site, ctx: Context): boolean {
  if (value === null || value === Missing) return false
  if (typeof value !== "boolean") fail(site, "TYPE", "Condition requires a boolean", ctx.row)
  return value
}

function lookup(ctx: Context, ns: string, path: Path, site: Site): Value {
  const row = ctx.row
  let current: Value | undefined
  switch (ns) {
    case "r": current = row?.input.fields; break
    case "meta": current = row?.input.meta; break
    case "b": current = row?.b; break
    case "c": current = row?.c; break
    case "history": current = row?.history; break
    case "route": current = ctx.route; break
    case "segment": current = ctx.segment; break
    case "param": current = ctx.param; break
    case "g": current = ctx.g; break
  }
  for (const key of path) {
    if (current === undefined || current === null) return Missing
    if (Array.isArray(current) ? !isIndex(key) : !object(current) || typeof key !== "string")
      fail(site, "ACCESS", "Invalid field or index " + key, row)
    if (!Object.hasOwn(current as object, key)) return Missing
    current = (current as Record<string, Json>)[key]
  }
  return current === undefined ? Missing : current
}

// A derived array must keep its creation identity if later expanded under
// several bindings. Use input positions, never recursively embed object keys.
export function creation(ctx: Context, site: Site): string {
  // Diagnostic paths contain sibling and step offsets. Identity uses the
  // producer IDs and only the expression-local suffix of that path.
  let i = 1
  while (site.path[i] === "children") i += 2
  if (site.path[i] === "steps") i += 2
  return JSON.stringify([site.node, site.step, site.path.slice(i), ctx.route, ctx.row?.introducedAt, ctx.row?.input.record,
  ctx.row?.history.map(b => [b.step, b.index]), Object.values(ctx.g).map(g => g.path)])
}

function reference(ns: string, path: Path, scope: Scope, site: Site, locations: Locations, meter?: Meter): Expr {
  const [field, part, measure] = path
  const unknown = (): never => fail(site, "SCOPE", "Unavailable reference " + [ns, ...path].join("."))
  if (scope.heading && ns !== "param" && ns !== "g") unknown()
  let type: Type = "any"
  let selected = false
  switch (ns) {
    case "b":
      if (typeof field !== "string" || !scope.bindings.has(field)) unknown()
      selected = true
      break
    case "c": {
      const dep = scope.computed.get(String(field))
      if (!dep || typeof field !== "string") return unknown()
      selected = dep.selected
      if (path.length === 1) type = dep.type
      else if (dep.type === "array" ? !isIndex(part) :
        dep.type === "object" ? typeof part !== "string" : dep.type !== "any") unknown()
      break
    }
    case "g": {
      const names = scope.groups.get(String(field))
      if (!names || typeof field !== "string") return unknown()
      if (part === "summary") {
        if (typeof measure !== "string" || !names.has(measure) || path.length !== 3) unknown()
        type = "number"
      } else if (part === "key" && path.length === 2) type = "scalar"
      else if (part === "path" && path.length === 2) type = "array"
      else if (part === "path" && path.length === 3 && isIndex(measure)) type = "scalar"
      else unknown()
      selected = true
      break
    }
    case "segment":
      if (!scope.segment) unknown()
      selected = true
      break
    case "meta":
      if (!["adapter", "source", "id"].includes(String(field)) || path.length !== 1) unknown()
      if (field !== "id") type = "string"
      break
    case "route": case "history":
      selected = true
      if (!path.length) type = "array"
      else if (!isIndex(field) || ns === "route" && path.length > 1) unknown()
      else if (ns === "route") type = "string"
      break
    case "r": case "param":
      if (!path.length) type = "object"
      else if (typeof field !== "string") unknown()
      break
    default: return unknown()
  }
  return {
    site, type, selected, read(ctx) {
      const value = lookup(ctx, ns, path, site)
      if (typeof value !== "object" || value === null || locations.has(value)) return value
      // Context data (history, route, group paths) can be shared by many
      // input rows. Capture it at this evaluation, retaining indexed values
      // inside bindings, before downstream steps can multiply the row.
      return own(value, site, locations, creation(ctx, site), "reference", meter)
    }
  }
}

export function compiler(catalog: Map<string, PureFunction>, locations: Locations,
  infer?: (namespace: string, path: Path) => Type, meter?: Meter): Compile {
  function expression(raw: Json, scope: Scope, site: Site, required: Type): Expr {
    const literal = (v: Json): Expr => ({
      type: typeOf(v), selected: false, site,
      read: ctx => Array.isArray(v) || object(v) ? own(v, site, locations, creation(ctx, site)) : v
    })
    if (!Array.isArray(raw)) {
      if (object(raw) || raw === undefined) fail(site, "EXPRESSION", "Use a tagged expression or scalar")
      return literal(raw)
    }
    const [tag, arg, ...rest] = raw
    if (tag === "lit" && raw.length === 2) return literal(arg)
    if (tag === "get" && rest.every(x => typeof x === "string" || isIndex(x))) {
      const ns = name(arg, site)
      const ref = reference(ns, rest as Path, scope, site, locations, meter)
      if (infer && ref.type === "any") ref.type = infer(ns, rest as Path)
      return ref
    }
    if (tag === "if" && raw.length === 4) {
      const test = compile(arg, scope, at(site, 1), "boolean")
      const yes = compile(rest[0], scope, at(site, 2), required)
      const no = compile(rest[1], scope, at(site, 3), required)
      return {
        site, type: yes.type === no.type ? yes.type : "any",
        selected: test.selected || yes.selected || no.selected,
        read: ctx => (truth(test.read(ctx), test.site, ctx) ? yes : no).read(ctx)
      }
    }
    if (tag !== "call") fail(site, "EXPRESSION", "Invalid expression tag or length")
    const fn = catalog.get(name(arg, site))
    if (!fn) fail(site, "FUNCTION", "Unknown function " + arg)
    if (rest.length < fn.args.length || (!fn.rest && rest.length !== fn.args.length))
      fail(site, "ARITY", "Wrong argument count for " + arg)
    const expected = (i: number) => fn.args[i] ?? fn.rest!
    const args = rest.map((x, i) => compile(x, scope, at(site, i + 2), expected(i)))
    return {
      site, type: fn.returns, selected: args.some(a => a.selected), read(ctx) {
        const values = args.map(a => a.read(ctx))
        if (!fn.inspectNullish) {
          if (values.includes(Missing)) return Missing
          if (values.includes(null)) return null
        }
        values.forEach((v, i) => {
          if (!accepts(expected(i), typeOf(v))) fail(args[i].site, "TYPE", "Expected " + expected(i), ctx.row)
        })
        try {
          const value = fn.run(...values)
          if (value === Missing) return value
          if (!accepts(fn.returns, typeOf(value))) throw new Error("Invalid return type")
          return own(value, site, locations, typeof value === "object" && value ? creation(ctx, site) : undefined)
        } catch (error) {
          const detail = error instanceof ProjectionError ? error.message : String(error)
          fail(site, "CALL", arg + " failed: " + detail, ctx.row)
        }
      }
    }
  }
  function compile(raw: Json, scope: Scope, site: Site, expected: Type = "any"): Expr {
    const expr = expression(raw, scope, site, expected)
    if (!accepts(expected, expr.type)) fail(site, "TYPE", "Expected " + expected)
    return expr
  }
  return compile
}
