import type { Origin, RecordKey, Snapshot } from "../index.js"
import { acquire, check, exchange, fail, OrgError } from "./wire.js"
import type { Options, Source } from "./wire.js"
import { normalize } from "./normalize.js"

export { OrgError }
export type { Options, Settings, Source, Issue, Span } from "./wire.js"

function freeze<T>(value: T, depth = 0): T {
  if (typeof value === "number") check(Number.isFinite(value) && (!Number.isInteger(value) || Number.isSafeInteger(value)), "Invalid numeric value")
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    check(depth <= 512, "Nesting exceeds JSON depth limit")
    for (const v of Object.values(value)) freeze(v, depth+1)
    Object.freeze(value)
  }
  return value
}

export const describe = freeze({
  adapter:"org", version:1, capabilities:["snapshot","lookup"],
  fields:{
    order:"number", level:"number", parentId:"string|null", outlinePath:"string[]",
    headingLine:"string", title:"string", orgId:"string?", commented:"boolean", archived:"boolean",
    todo:"string?", todoType:"string?", priority:"string?", effectivePriority:"string",
    localTags:"string[]", tags:"string[]", propertyEntries:"object[]", properties:"object",
    localProperties:"object", inheritedProperties:"object", file:"object",
    sectionText:"string", body:"string", drawers:"object[]", events:"object[]"
  }
})

export async function readOrg(request: Record<string, Source>, options: Options = {}) {
  const start = performance.now()
  const {maxInputBytes = 16 * 1024 * 1024, maxSlots = 100_000, signal} = options
  for (const n of [maxInputBytes,maxSlots,options.maxReplyBytes ?? 0,options.timeoutMs ?? 0])
    if (!Number.isSafeInteger(n) || n < 0 || n > 2_147_483_647) fail("LIMIT","Invalid adapter limit")
  if (signal?.aborted) fail("CANCELLED","Read cancelled")
  const {inputs,aliases} = await acquire(request,maxInputBytes).catch(e => {
    if (e instanceof OrgError) throw e
    return fail("SOURCE","Cannot open or read the requested local file")
  })
  const acquired = performance.now()
  const {backend, results, warnings, parseMs, readerMs, received, replyBytes} = await exchange(inputs,options)
  const decoded = performance.now()
  const files = new Map<string, ReturnType<typeof normalize>>()
  const budget = {remaining:maxSlots}
  const seen = new Set<string | number>()
  for (const result of results) {
    const input = inputs.get(String(result.key))!
    const data = normalize(input,result,backend,budget,warnings)
    for (const row of data.snapshot.records) if (row.fields.orgId) {
      if (seen.has(row.id)) warnings.push({code:"AMBIGUOUS_ID",key:input.key,
        message:"Unqualified Org ID occurs in multiple sources",span:row.origins?.find(o => o.path[0] === "orgId")?.spans?.[0]})
      seen.add(row.id)
    }
    files.set(input.key,freeze(data))
  }
  const snapshots: Record<string,Snapshot> = Object.fromEntries(
    Array.from(aliases,([alias,key]) => [alias,files.get(key)!.snapshot]))
  const metadata = Object.fromEntries(Array.from(inputs,([key,input]) => [key,{
    settings:input.settings, hash:input.hash, preamble:files.get(key)!.preamble
  }]))
  function lookup(record: RecordKey, revision: string, target: Origin["path"] | string = []) {
    const [adapter,key,id] = record
    const source = files.get(key)?.snapshot
    if (adapter !== "org" || !source) return {status:"unavailable" as const}
    if (source.revision !== revision) return {status:"stale" as const}
    const row = source.records.find(r => r.id === id)
    const matches = row?.origins?.filter(o => typeof target === "string" ?
      target === o.objectId : JSON.stringify(o.path) === JSON.stringify(target)) ?? []
    if (matches.length !== 1 || !matches[0].spans?.length)
      return {status:matches.length > 1 ? "ambiguous" as const : "unavailable" as const}
    const origin = matches[0]
    const bytes = inputs.get(key)!.bytes
    return {status:"ok" as const, origin, slices:origin.spans!.map(([a,b]) => Buffer.from(bytes.subarray(a,b)))}
  }
  freeze(snapshots)
  freeze(metadata)
  const timings = { inputMs:acquired-start, parseMs, extractMs:readerMs-parseMs,
    processAndTransportMs:received-acquired-readerMs, jsonMs:decoded-received,
    normalizeMs:performance.now()-decoded, replyBytes }
  return {snapshots, metadata, backend:freeze(backend), warnings:freeze(warnings), timings, lookup}
}
