import { spawn } from "node:child_process"
import { createHash, randomUUID } from "node:crypto"
import { constants } from "node:fs"
import { mkdtemp, open, realpath, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { parseDocument, ProjectionError } from "../index.js"
import type { Fields, Json } from "../index.js"

export type Span = [number, number]
export type Issue = { code: string, message: string, key?: string, span?: Span }
export class OrgError extends Error {
  readonly diagnostic: Issue
  constructor(diagnostic: Issue) {
    super(diagnostic.message)
    this.diagnostic = diagnostic
  }
}
export function fail(code: string, message: string, key?: string, span?: Span): never {
  throw new OrgError({ code, message, key, span })
}
export function check(ok: unknown, message: string): asserts ok {
  if (!ok) fail("PROTOCOL", message)
}
export function map(value: unknown): Fields {
  check(value !== null && typeof value === "object" && !Array.isArray(value), "Expected object")
  return value as Fields
}
export function list(value: unknown): Json[] {
  check(Array.isArray(value), "Expected array")
  return value
}
export function str(value: unknown): string {
  check(typeof value === "string", "Expected string")
  return value
}
export function digest(data: string | Buffer) {
  return createHash("sha256").update(data).digest("hex")
}
export type Settings = {
  todoSequences?: { open: string[], done: string[] }[]
  priorities?: [string, string, string]
  inheritTags?: boolean | string[]
  excludeTags?: string[]
  inheritProperties?: true | string[]
  logDrawer?: string | false
}
export type Source = string | { file: string, key?: string, settings?: Settings }
export type Options = {
  emacs?: string
  signal?: AbortSignal
  timeoutMs?: number
  maxInputBytes?: number
  maxReplyBytes?: number
  maxSlots?: number
}

function names(x: unknown): x is string[] {
  return Array.isArray(x) && x.every(s => typeof s === "string" && /^[\p{L}\p{N}_@#%.-]+$/u.test(s))
}
function settings(input: Settings) {
  const valid = (v: unknown) => { if (!v) fail("SETTINGS", "Invalid Org settings") }
  valid(input && typeof input === "object" && !Array.isArray(input) &&
    Object.keys(input).every(k => ["todoSequences","priorities","inheritTags","excludeTags","inheritProperties","logDrawer"].includes(k)))
  const { todoSequences = [{open:["TODO"], done:["DONE"]}], priorities = ["A","C","B"],
    inheritTags = true, excludeTags = [], inheritProperties = [], logDrawer = "LOGBOOK" } = input
  valid(Array.isArray(todoSequences) && todoSequences.length)
  const states = new Map<string, string>()
  for (const seq of todoSequences) {
    valid(seq && Object.keys(seq).length === 2 && names(seq.open) && names(seq.done) && seq.open.length && seq.done.length)
    for (const side of ["open","done"] as const) for (const state of seq[side]) {
      valid(!states.has(state) || (side === "done" && states.get(state) === side))
      states.set(state, side)
    }
  }
  valid(names(priorities) && priorities.length === 3 && /^([A-Z]{3}|[0-9]{3})$/.test(priorities.join("")) &&
    priorities[0] <= priorities[2] && priorities[2] <= priorities[1])
  valid((typeof inheritTags === "boolean" || names(inheritTags)) && names(excludeTags))
  valid(inheritProperties === true || names(inheritProperties))
  valid(logDrawer === false || names([logDrawer]))
  return { todoSequences: todoSequences.map(({open,done}) => ({open,done})), priorities, inheritTags,
    excludeTags, inheritProperties: inheritProperties === true ? true : inheritProperties.map(k => k.toUpperCase()), logDrawer }
}

// The character table indexes Unicode scalar boundaries, including EOF.
// TextDecoder is fatal here so replacement characters cannot obscure bad input.
export function decode(bytes: Buffer, key: string) {
  let decoded: string
  try { decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes) }
  catch { fail("ENCODING", "Invalid UTF-8", key) }
  if (/\r(?!\n)/.test(decoded)) fail("ENCODING", "Unsupported lone CR", key)
  const text = decoded.replaceAll("\r\n", "\n")
  const offsets = new Uint32Array(text.length + 1)
  let offset = bytes.subarray(0, 3).equals(Buffer.from([239,187,191])) ? 3 : 0
  let i = 0
  for (const c of text) {
    offsets[i++] = offset
    offset += c === "\n" && bytes[offset] === 13 ? 2 : Buffer.byteLength(c)
  }
  offsets[i] = offset
  check(offset === bytes.length, "Invalid byte map")
  function span(range: Json): Span {
    const [a,b] = list(range)
    check(Array.isArray(range) && range.length === 2 && typeof a === "number" && typeof b === "number" &&
      Number.isSafeInteger(a) && Number.isSafeInteger(b) && a >= 0 && b >= a && b <= i, "Invalid character range")
    return [offsets[a], offsets[b]]
  }
  const slice = ([a,b]: Span) => bytes.toString("utf8", a, b).replaceAll("\r\n","\n")
  return { text, span, slice, bytes, start: offsets[0] }
}

export type Input = ReturnType<typeof decode> & {
  key: string, settings: ReturnType<typeof settings>, hash: string
}

export async function acquire(request: Record<string, Source>, maxBytes: number) {
  const aliases = new Map<string, string>()
  const paths = new Map<string, string>()
  const inputs = new Map<string, Input>()
  for (const [alias, spec] of Object.entries(request)) {
    const s = typeof spec === "string" ? {file:spec} : spec
    if (!alias || !s || typeof s.file !== "string" || !s.file) fail("SOURCE", "Expected named local file")
    const path = await realpath(s.file)
    const key = s.key ?? paths.get(path) ?? digest(path)
    if (!key || typeof key !== "string") fail("SOURCE", "Invalid source key")
    const profile = structuredClone(settings(s.settings === undefined ? {} : s.settings))
    const old = inputs.get(key)
    if (paths.has(path) || old) {
      if (paths.get(path) !== key || JSON.stringify(old?.settings) !== JSON.stringify(profile))
        fail("SNAPSHOT_CONFLICT", "Conflicting file or settings for a source", key)
    } else {
      const handle = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW)
      try {
        const before = await handle.stat({ bigint: true })
        if (!before.isFile()) fail("SOURCE", "Expected a regular file", key)
        if (before.size > maxBytes) fail("INPUT_LIMIT", "Input byte limit exceeded", key)
        const bytes = Buffer.alloc(Number(before.size))
        for (let pos = 0; pos < bytes.length;) {
          const { bytesRead } = await handle.read(bytes, pos, bytes.length - pos)
          if (!bytesRead) fail("STALE", "File shortened while reading", key)
          pos += bytesRead
        }
        const after = await handle.stat({ bigint: true })
        if (before.size !== after.size || before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs)
          fail("STALE", "File changed while reading", key)
        maxBytes -= bytes.length
        inputs.set(key, { ...decode(bytes, key), key, settings: profile, hash: digest(bytes) })
        paths.set(path, key)
      } finally { await handle.close() }
    }
    aliases.set(alias, key)
  }
  return { inputs, aliases }
}

const reader = fileURLToPath(new URL("../../src/org/reader.el", import.meta.url))

async function batch(frame: string, options: Options, home: string, localTime=false): Promise<Buffer> {
  const { signal, emacs = "emacs", timeoutMs = 30_000, maxReplyBytes = 128 * 1024 * 1024 } = options
  return new Promise((resolve, reject) => {
    const child = spawn(emacs, ["-Q", "--batch", "-l", reader], {
      cwd: home, env: { HOME: home, TMPDIR: home, LANG: "C.UTF-8", TZ: localTime ? new Intl.DateTimeFormat().resolvedOptions().timeZone : "UTC", PATH: "/usr/local/bin:/usr/bin:/bin" },
      stdio: ["pipe","pipe","ignore"]
    })
    const chunks: Buffer[] = []
    let size = 0, error: Issue | undefined
    function stop(code: string, message: string) {
      error ??= { code, message }
      child.kill("SIGKILL")
    }
    const cancel = () => stop("CANCELLED", "Read cancelled")
    const timer = setTimeout(() => stop("TIMEOUT", "Emacs timed out"), timeoutMs)
    signal?.addEventListener("abort", cancel)
    child.on("error", () => { error ??= { code:"BACKEND", message:"Cannot launch Emacs" } })
    child.stdin.on("error", () => stop("BACKEND", "Emacs input pipe closed"))
    child.stdout.on("error", () => stop("BACKEND", "Emacs output pipe closed"))
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.length
      if (size > maxReplyBytes) stop("REPLY_LIMIT", "Reply byte limit exceeded")
      else chunks.push(chunk)
    })
    child.on("close", status => {
      clearTimeout(timer)
      signal?.removeEventListener("abort", cancel)
      if (status !== 0) error ??= {code:"BACKEND", message:"Emacs exited unsuccessfully"}
      if (error) reject(new OrgError(error))
      else resolve(Buffer.concat(chunks))
    })
    if (signal?.aborted) cancel()
    else child.stdin.end(frame)
  })
}

export async function exchange(inputs: Map<string, Input>, options: Options, task?:{line:number,action:string,value:string,offset?:number,delta?:number}) {
  const id = randomUUID()
  const sources = Array.from(inputs.values(), ({key, text, settings}) => ({key,text,settings,task}))
  const home = await mkdtemp(join(tmpdir(), "reorg-org-"))
  let bytes: Buffer
  try { bytes = await batch(JSON.stringify({v:1, id, op:"parse", sources}) + "\n", options, home, !!task) }
  finally { await rm(home, {recursive:true, force:true}) }
  const received = performance.now()
  let reply: Fields
  try {
    const raw = new TextDecoder("utf-8", {fatal:true}).decode(bytes)
    check(raw.length > 1 && raw.indexOf("\n") === raw.length - 1, "Expected one reply frame")
    reply = map(parseDocument(raw))
  } catch (e) {
    if (e instanceof ProjectionError || e instanceof TypeError) fail("PROTOCOL", "Malformed JSON reply")
    throw e
  }
  check(reply.v === 1 && reply.id === id && typeof reply.ok === "boolean", "Invalid response header")
  function diagnostic(raw: Json): Issue {
    const d = map(raw)
    const key = d.key === undefined ? undefined : str(d.key)
    const file = key && inputs.get(key)
    check(key === undefined || file, "Unknown diagnostic source")
    check(d.range === undefined || file, "Missing diagnostic source")
    return { code:str(d.code), message:str(d.message), key, span: file && d.range !== undefined ? file.span(d.range) : undefined }
  }
  if (!reply.ok) throw new OrgError(diagnostic(reply.error))
  const backend = map(reply.backend)
  check(str(backend.emacs) && str(backend.org) && backend.reader === "org-v1.2", "Unsupported reader")
  const results = list(reply.sources).map(map)
  check(results.length === sources.length && results.every((r,i) => r.key === sources[i].key), "Unexpected source order")
  const parseMs = reply.parseMs, readerMs = reply.readerMs
  check(typeof parseMs === "number" && typeof readerMs === "number" && parseMs >= 0 && readerMs >= parseMs, "Missing reader timings")
  return { backend, results, warnings:list(reply.warnings).map(diagnostic), parseMs, readerMs, received, replyBytes:bytes.length }
}
