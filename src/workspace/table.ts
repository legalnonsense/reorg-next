import { createHash } from "node:crypto"
import type { Projection, Leaf, Bucket, Fields } from "../index.js"
import type { Row, Table } from "./protocol.js"
import { Problem } from "./config.js"

export { functions } from "../demo-functions.js"

function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("base64url")
}

export type Capture=(item:Leaf,row:Row)=>void

export const maxTableBytes = 16 << 20

export function flatten(projection: Projection, durable: Set<string>, template: string, maxRows=150_000, params?:Fields,
  decorate?:(row:Row,item:Bucket|Leaf,route:string[],index:number)=>void, sites?:ReadonlyMap<string,string>,capture?:Capture): Table {
  const rows: Row[] = []
  const ids = new Set<string>()
  const context = digest([template,params])
  let occurrences = 0
  let labelBytes = 0
  // Unheaded buckets don't add an outline level. Close each visible interval
  // only after all descendants (including promoted grandchildren) are known.
  function visit(item: Bucket | Leaf, parent: number, ancestors:string[], ancestorKey?:string) {
    const leaf = item.kind === "leaf"
    const route=leaf ? item.route : !decorate || ancestors.at(-1)===item.node ? ancestors : [...ancestors,item.node]
    // Include the hidden logical ancestry as well as the displayed parent.
    const bucket=sites && !leaf?digest(["group",ancestorKey,sites.get(item.node),item.path]):undefined
    let index = parent
    if (leaf || item.show) {
      if (rows.length >= maxRows) throw new Problem("Output row limit exceeded")
      let key: string
      if (leaf) {
        occurrences++
        const stable = !item.history.length && durable.has(JSON.stringify(item.record))
        const identity=sites?[ancestorKey,sites.get(item.introducedAt),item.record,
          item.history.map(b=>[sites.get(b.node),b.alias,b.objectKey,b.ordinal,b.drillDepth])]:item.id
        key = digest(["leaf",identity,item.source,stable ? null : item.revision,
          item.history.some(b=>!b.origin) ? context : null])
      } else key = bucket??digest(["group",item.id])
      if (ids.has(key)) throw new Problem("Ambiguous row identity")
      ids.add(key)
      // A long repeated label is cheap in memory until JSON serialization.
      // Bound it here as well as checking the exact encoded frame below.
      const label = leaf ? item.text : item.label
      labelBytes += Buffer.byteLength(label)
      if (labelBytes > maxTableBytes) throw new Problem("Outline exceeds 16 MiB")
      index = rows.push([key,parent,0,label])-1
      decorate?.(rows[index],item,route,index)
      if(leaf) capture?.(item,rows[index])
    }
    if (!leaf) for (const child of item.children) visit(child,index,route,bucket)
    if (index !== parent) rows[index][2] = rows.length
  }
  for (const root of projection.tree) visit(root,-1,[])
  return {rows, occurrences, warnings: projection.warnings.map(d=>d.code+" · "+d.message),
    diagnostics:projection.warnings}
}
