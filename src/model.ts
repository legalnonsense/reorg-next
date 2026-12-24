export type Scalar = string | number | boolean | null
export type Json = Scalar | Json[] | Fields
export type Fields = { [name: string]: Json }
export type Path = (string | number)[]
export const Missing = Symbol("Missing")
export type Value = Json | typeof Missing
export type RecordKey = [adapter: string, source: string, id: string | number]

export type Origin = {
  path: Path
  objectId?: string
  spans?: [number, number][]
  locator?: Json
  derived?: boolean
}

export type Snapshot = {
  adapter: string
  key: string
  revision: string
  records: { id: string | number, fields: Fields, origins?: Origin[] }[]
}

export type Binding = {
  node: string
  step: string
  alias: string
  value: Json
  index: number
  ordinal: number
  objectKey: string
  origin?: Origin
  contributor?: Origin
  drillDepth?: number
}

export type GroupContext = {
  key?: Scalar
  path: Scalar[]
  summary: Record<string, number>
}
export type Groups = Record<string, GroupContext>
export type Leaf = {
  kind: "leaf"
  id: string
  depth: number
  text: string
  presentation?: import("./presentation.js").Presentation
  record: RecordKey
  revision: string
  source: string
  introducedAt: string
  route: string[]
  groups: Groups
  history: Binding[]
  bindings: Fields
  computed: Fields
}
export type Bucket = GroupContext & {
  kind: "group" | "scope" | "section"
  node: string
  id: string
  depth: number
  show: boolean
  label: string
  presentation?: import("./presentation.js").Presentation
  children: (Bucket | Leaf)[]
}
export type Diagnostic = {
  code: string
  path: Path
  message: string
  node?: string
  step?: string
  record?: RecordKey
  positions?: number[]
}
export class ProjectionError extends Error {
  // Optional operand location for source maps. Keep the v1 diagnostic path intact.
  constructor(readonly diagnostic: Diagnostic, readonly operandPath?: Path) {
    super(diagnostic.message)
    this.name = "ProjectionError"
  }
}
export type Site = Pick<Diagnostic, "node" | "step" | "path">
export type Input = {
  record: RecordKey
  revision: string
  fields: Fields
  meta: Fields
  source: string
  origins: Map<string, Origin>
}
export type Row = {
  input: Input
  introducedAt: string
  b: Fields
  c: Fields
  history: Binding[]
}
export type Context = {
  g: Groups
  route: string[]
  param: Fields
  row?: Row
  segment?: Json
}
export function diagnostic(site: Site, code: string, message: string, row?: Row): Diagnostic {
  return {
    ...site, code, message, ...(row && {
      record: row.input.record, positions: row.history.map(entry => entry.index)
    })
  }
}
export function fail(site: Site, code: string, message: string, row?: Row): never {
  throw new ProjectionError(diagnostic(site, code, message, row))
}
export function at(site: Site, ...path: Path): Site {
  return { ...site, path: [...site.path, ...path] }
}
export function object(x: unknown): x is Fields {
  return typeof x === "object" && x !== null && !Array.isArray(x)
}
export function finite(n: number): boolean {
  return Number.isFinite(n) && (!Number.isInteger(n) || Number.isSafeInteger(n))
}
export function scalarOrder(a: string, b: string): number {
  let i = 0
  while (i < a.length && i < b.length) {
    const x = a.codePointAt(i)!, y = b.codePointAt(i)!
    if (x !== y) return x - y
    i += x > 0xffff ? 2 : 1
  }
  return a.length - b.length
}
export type Type = "any" | "array" | "object" | "string" | "number" | "boolean" | "scalar"
export type PureFunction = {
  description: string
  args: readonly Type[]
  rest?: Type
  returns: Type
  inspectNullish?: boolean
  run: (...args: Value[]) => Value
}
export type Options = {
  functions?: Record<string, PureFunction>
  params?: Fields
  maxDepth?: number
  maxRows?: number
  cancelled?: () => boolean
}
export type Projection = { tree: Bucket[], warnings: Diagnostic[] }

// Authoring types for callers constructing v1 documents directly. External
// JSON still goes through the same shape, scope and type checks.
type Namespace = "r" | "b" | "c" | "g" | "meta" | "param" | "segment" | "history" | "route"
export type Expression = Scalar
  | ["lit", Json]
  | ["get", Namespace, ...Path]
  | ["call", string, ...Expression[]]
  | ["if", Expression, Expression, Expression]

type StepSpec<E> = { id: string, note?: string } & (
  { where: E } | { compute: Record<string, E> } | { expand: E, as: string }
)
type Ordering<E> = [E, "asc" | "desc"][]
type Heading<E> = { sort?: Ordering<E>, show?: boolean, label?: E }
type Basis = "record" | "occurrence" | ["object", string]
export type TemplateNode<E = Expression> = {
  id: string
  note?: string
  steps?: StepSpec<E>[]
  aggregate?: Record<string, ["count", Basis] | ["sum", Basis, E]>
  sort?: Ordering<E>
  resetSort?: boolean
  format?: E
  children?: (TemplateNode<E> & { append?: string[] })[]
} & (
    { group?: Heading<E> & { by: E }, drill?: never } |
    { group?: never, drill: Heading<E> & { path: E, as: string, by?: E } }
  )
export type Template<E = Expression> = { version: 1, id: string, from: string[], root: TemplateNode<E>, note?: string }
