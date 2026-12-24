import { createHash } from "node:crypto"
import type { Projection, PureFunction, Leaf, Bucket, Value, Fields } from "../index.js"
import type { Row, Table } from "./protocol.js"
import { Problem } from "./config.js"

const component = (index:number): PureFunction => ({
  description:"ISO date component",args:["string"],returns:"number",
  run:value=>Number(String(value).split("-")[index])
})
const dateLabel = new Intl.DateTimeFormat("en-GB",{weekday:"long",day:"numeric",month:"long",year:"numeric",timeZone:"UTC"})
const monthName = new Intl.DateTimeFormat("en-GB",{month:"long",timeZone:"UTC"})
export const functions: Record<string,PureFunction> = {
  "dateLabel@1": {description:"ISO date with weekday",args:["string"],returns:"string",
    run:value=>dateLabel.format(new Date(String(value)+"T00:00:00Z"))},
  "monthName@1": {description:"English month",args:["number"],returns:"string",
    run:value=>monthName.format(Date.UTC(2000,Number(value)-1,1))},
  "include@1": {description:"Active or planned",args:["string"],returns:"boolean",
    run:value=>["active","range","scheduled","deadline"].includes(String(value))},
  "year@1":component(0), "month@1":component(1), "day@1":component(2),
  "duration@1": {description:"Minutes as hours and minutes",args:["number"],returns:"string",
    run:(value:Value) => Math.floor(Number(value)/60)+"h "+String(Number(value)%60).padStart(2,"0")+"m"}
}

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("base64url")
}

export const maxTableBytes = 16 << 20

export function flatten(projection: Projection, durable: Set<string>, template: string, maxRows=150_000, params?:Fields): Table {
  const rows: Row[] = []
  const ids = new Set<string>()
  const context = digest([template,params])
  let occurrences = 0
  let labelBytes = 0
  // Unheaded buckets don't add an outline level. Close each visible interval
  // only after all descendants (including promoted grandchildren) are known.
  function visit(item: Bucket | Leaf, parent: number) {
    const leaf = item.kind === "leaf"
    let index = parent
    if (leaf || item.show) {
      if (rows.length >= maxRows) throw new Problem("Output row limit exceeded")
      let key: string
      if (leaf) {
        occurrences++
        const stable = !item.history.length && durable.has(JSON.stringify(item.record))
        key = digest(["leaf",item.id,item.source,stable ? null : item.revision,
          item.history.some(b=>!b.origin) ? context : null])
      } else key = digest(["group",item.id])
      if (ids.has(key)) throw new Problem("Ambiguous row identity")
      ids.add(key)
      // A long repeated label is cheap in memory until JSON serialization.
      // Bound it here as well as checking the exact encoded frame below.
      const label = leaf ? item.text : item.label
      labelBytes += Buffer.byteLength(label)
      if (labelBytes > maxTableBytes) throw new Problem("Outline exceeds 16 MiB")
      index = rows.push([key,parent,0,label])-1
    }
    if (!leaf) for (const child of item.children) visit(child,index)
    if (index !== parent) rows[index][2] = rows.length
  }
  for (const root of projection.tree) visit(root,-1)
  return {rows, occurrences, warnings: projection.warnings.map(d=>d.code+" · "+d.message),
    diagnostics:projection.warnings}
}
