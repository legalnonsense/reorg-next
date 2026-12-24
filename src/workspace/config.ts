import { constants } from "node:fs"
import { open, realpath, stat } from "node:fs/promises"
import { resolve, dirname } from "node:path"
import { parseDocument } from "../index.js"
import type { Settings } from "../org/index.js"

export type Pin = { path: string, canonical: string }
export type Inputs = {
  org: { alias: string, file: Pin, settings?: Settings, key?: string }[]
  snapshots: Pin[]
}
export type Library = {
  name: string, inputs: Inputs, templates: { name: string, text: string }[]
}

export class Problem extends Error {}
export function requireInput(ok: unknown, message = "Invalid workspace configuration"): asserts ok {
  if (!ok) throw new Problem(message)
}
function object(v: unknown): v is Record<string,unknown> {
  return typeof v === "object" && !!v && !Array.isArray(v)
}
async function pin(base: string, name: unknown): Promise<Pin> {
  requireInput(typeof name === "string" && name)
  const path = resolve(base,name)
  const canonical = await realpath(path)
  requireInput((await stat(canonical)).isFile(), "Expected a regular file")
  return {path,canonical}
}

export async function checked(file: Pin) {
  requireInput(await realpath(file.path) === file.canonical &&
    await realpath(file.canonical) === file.canonical && (await stat(file.canonical)).isFile(),
    "Source path changed. Review the configuration and restart.")
  return file.canonical
}

export async function readText(file: Pin, limit: number) {
  const handle = await open(await checked(file), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const before = await handle.stat({bigint:true})
    requireInput(before.isFile() && before.size <= limit, "Expected a regular file within the size limit")
    const bytes = Buffer.alloc(Number(before.size))
    let pos = 0
    while (pos < bytes.length) {
      const {bytesRead} = await handle.read(bytes,pos,bytes.length-pos)
      requireInput(bytesRead, "File shortened while reading")
      pos += bytesRead
    }
    const after = await handle.stat({bigint:true})
    requireInput(before.ctimeNs === after.ctimeNs && before.size === after.size, "File changed while reading")
    return new TextDecoder("utf-8",{fatal:true}).decode(bytes)
  } finally { await handle.close() }
}

// Paths come exclusively from the launcher's local manifest.
export async function library(path: string): Promise<Library> {
  const file = await pin(".",path)
  const base = dirname(file.canonical)
  const config = parseDocument(await readText(file,1<<20))
  requireInput(object(config) && typeof config.name === "string" && config.name.trim())
  const {org = {}, snapshots = [], templates} = config
  requireInput(object(org) && Array.isArray(snapshots) && Array.isArray(templates) && templates.length)
  const inputs: Inputs = {org:[], snapshots:[]}
  for (const [alias,raw] of Object.entries(org)) {
    const spec = typeof raw === "string" ? {file:raw} : raw
    requireInput(alias && object(spec))
    inputs.org.push({alias, file:await pin(base,spec.file), settings:spec.settings as Settings | undefined,
      key:spec.key as string | undefined})
  }
  for (const name of snapshots) inputs.snapshots.push(await pin(base,name))
  requireInput(inputs.snapshots.length || inputs.org.length, "No sources configured")
  const entries: Library["templates"] = []
  for (const spec of templates) {
    requireInput(object(spec) && typeof spec.name === "string" && spec.name.trim())
    entries.push({name:spec.name, text:await readText(await pin(base,spec.file),1<<20)})
  }
  return {name:config.name, inputs, templates:entries}
}
