import { fail, finite, Missing, scalarOrder } from "./model.js"
import type { Context, GroupContext, Row, Scalar, Site, Value } from "./model.js"
import type { Expr } from "./expressions.js"
import type { Measure, Sort } from "./plan.js"

export function key(value: Value, site: Site, row?: Row): Scalar | typeof Missing {
  if (value !== null && typeof value === "object") fail(site, "KEY", "Expected scalar key", row)
  return value
}

export function text(expr: Expr, ctx: Context) {
  const value = expr.read(ctx)
  if (value === Missing || value === null) return ""
  if (typeof value !== "string") fail(expr.site, "FORMAT", "Expected text", ctx.row)
  return value
}

function compare(a: Scalar | typeof Missing, b: Scalar | typeof Missing, desc: boolean) {
  if (a === b) return 0
  if (a === Missing || b === Missing) return a === Missing ? 1 : -1
  if (a === null || b === null) return a === null ? 1 : -1
  const result = typeof a === "string" ? scalarOrder(a, String(b)) : Number(a) - Number(b)
  return desc ? -result : result
}

export function ordered<T>(items: T[], sort: Sort, context: (item: T) => Context): T[] {
  if (!sort.length) return items
  const types: string[] = []
  const decorated = items.map(item => {
    const ctx = context(item)
    const keys = sort.map(({ expr }, i) => {
      const v = key(expr.read(ctx), expr.site, ctx.row)
      if (v !== Missing && v !== null) {
        types[i] ??= typeof v
        if (types[i] !== typeof v) fail(expr.site, "SORT_TYPE", "Incompatible sort keys", ctx.row)
      }
      return v
    })
    return { item, keys }
  })
  decorated.sort((a, b) => {
    for (let i = 0; i < sort.length; i++) {
      const diff = compare(a.keys[i], b.keys[i], sort[i].desc)
      if (diff) return diff
    }
    return 0
  })
  return decorated.map(d => d.item)
}

function total(measure: Measure, rows: Row[], ctx: Context): number {
  const { basis, value } = measure
  const seen = new Map<string, Value>()
  let sum = 0
  for (const row of rows) {
    let unit: string | undefined
    if (basis === "record") unit = JSON.stringify(row.input.record)
    else if (typeof basis === "object") {
      for (let i = row.history.length - 1; i >= 0; i--) {
        const entry = row.history[i]
        if (entry.alias === basis.alias) {
          unit = entry.objectKey
          break
        }
      }
      if (unit === undefined) continue
    }
    const amount = value ? value.read({ ...ctx, row }) : 1
    if (unit !== undefined) {
      if (seen.has(unit)) {
        if (seen.get(unit) !== amount) fail(value!.site, "CONFLICT", "Different amounts for one unit", row)
        continue
      }
      seen.set(unit, amount)
    }
    if (amount === null || amount === Missing) continue
    if (typeof amount !== "number" || !finite(sum + amount))
      fail(value!.site, "SUM", "Expected a finite numeric sum with safe integers", row)
    sum += amount
  }
  return sum
}

export function summarize(ctx: Context, id: string, group: GroupContext, measures: Measure[], rows: Row[]): Context {
  Object.freeze(group.path)
  const current = { ...ctx, g: { ...ctx.g, [id]: group } }
  const summary = Object.fromEntries(measures.map(m => [m.name, total(m, rows, current)]))
  Object.freeze(summary)
  current.g[id] = Object.freeze({ ...group, summary })
  Object.freeze(current.g)
  return current
}
