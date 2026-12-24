import { project, ProjectionError } from "../index.js"
import { compiler, standard } from "../expressions.js"
import { own } from "../data.js"
import { plan } from "../plan.js"
import { functions } from "../demo-functions.js"
import type { Diagnostic, Expression, Fields, Json, Options, Path, Template, TemplateNode, Type } from "../model.js"
import { identifier, issue, readReorg, type Document, type Form, type Issue, type Sequence, type Span } from "./reader.js"
export { readReorg, printReorg } from "./reader.js"
export type { Document, Form, Issue, Span, Token, Sequence } from "./reader.js"

type Node = TemplateNode & { append?: string[] }
type Aggregate = NonNullable<Node["aggregate"]>[string]
type Binding = { kind: "b" | "c", span: Span } | { kind: "g", span: Span, id: string }
type Scope = { names: Map<string,Binding>, current?: string }
type Clause = { op: string, args: Form[], form: Sequence }
const reserved = new Set(["record","meta","history","route","key","total","segment","target","missing","if","let","fn","and","or","coalesce"])
const later = new Set(("library use param state def defn defbranch style command prefer observe section mount "+
  "each-branch when-branch bind bind-heading keep-empty using fn let coalesce and or missing at lower trim slice "+
  "split join replace starts? contains? sans-extension length first take reverse join-lists map filter flat-map find "+
  "any? all? fold sort-by in? rank compare + - < > <= >= mod abs date time weekday add-days add-months days-between "+
  "minutes-of-day time-plus format-date format-time today sources source-info line span action row cell lines flex "+
  "pad-left pad-right truncate").split(" "))
const aliases = new Map(Object.entries({
  "=":"equal@1", "!=":"equal@1", "missing?":"missing@1", "null?":"isNull@1",
  "*":"multiply@1", "/":"divide@1", concat:"concat@1", text:"text@1", upper:"upper@1",
  include:"include@1", duration:"duration@1", year:"year@1", month:"month@1", day:"day@1",
  "month-name":"monthName@1", "date-label":"dateLabel@1"
}))
const catalog = new Map(Object.entries({ ...standard, ...functions }))
const arities = new Map(Object.entries({
  from:1, append:1, scope:1, where:1, expand:2, compute:1, group:2, measure:2, heading:1, hide:0,
  "reset-sort":0, format:1, order:-1, sort:-1, branch:-1, drill:-1
}))

/** Complete a list head without compiling or evaluating a partial document. */
export function completeHead(doc: Document, cursor: number): (Span & { names: string[] }) | undefined {
  if (!Number.isInteger(cursor) || cursor < 0 || cursor > doc.text.length ||
      doc.diagnostics[0]?.code === "LIMIT") return
  const containers: Sequence[] = []
  let items = doc.forms
  for (;;) {
    const inner = items.find(f => f.from < cursor && (cursor < f.to ||
      (cursor === f.to && "closed" in f && !f.closed)))
    if (!inner || !("items" in inner)) break
    containers.push(inner)
    items = inner.items
  }
  const form = containers.at(-1)
  if (form?.kind !== "list") return
  const head = form.items[0]
  const from = head?.from ?? cursor
  const to = head?.to ?? cursor
  if ((head && head.kind !== "symbol") || cursor < from || cursor > to) return
  for (const t of doc.tokens) {
    if (t.from >= from) break
    if (t.from <= form.from || t.kind === "space" || (t.kind === "comment" && t.to < from)) continue
    return
  }

  const parent = containers.at(-2)
  const owner = parent?.items[0]
  const op = parent?.kind === "list" && owner?.kind === "symbol" ? owner.value : undefined
  let names: string[]
  if (!parent) names = ["view"]
  else if (op === "view" && parent.items[2] === form) names = ["from"]
  else if (op === "view" || op === "branch") {
    const earlier = parent.items.slice(0,parent.items.indexOf(form))
    const afterChild = earlier.some(f => f.kind === "list" && f.items[0]?.kind === "symbol" &&
      f.items[0].value === "branch")
    names = afterChild ? ["branch"] : [...arities.keys()].filter(k =>
      k !== "from" && (k !== "append" || op === "branch"))
  } else if (op === "measure") names = ["count","sum"]
  else if ((op === "count" || op === "sum") && parent.items[1] === form) names = ["objects"]
  else {
    names = ["if","not",...aliases.keys()]
    if (op === "sort" || op === "order") names.push("asc","desc")
  }
  const prefix = doc.text.slice(from,cursor)
  return { from, to, names:names.filter(n => n.startsWith(prefix)) }
}

export class LanguageError extends Error {
  constructor(readonly diagnostic: Issue) {
    super(diagnostic.message)
    this.name = "LanguageError"
  }
}

export type Compilation = {
  document: Document
  template: Template
  /** Generated node and step handles, independent of source offsets. */
  sites: ReadonlyMap<string, Span>
  locate(path: Path): Span
}

function lower(document: Document): Compilation {
  const positions = new Map<string, Span>()
  const sites = new Map<string, Span>()
  function mark(path: Path, at: Span) {
    positions.set(JSON.stringify(path), { from:at.from, to:at.to })
  }
  function locate(path: Path): Span {
    for (let i = path.length; i >= 0; i--) {
      const span = positions.get(JSON.stringify(path.slice(0,i)))
      if (span) return span
    }
    return {from:0,to:0}
  }
  function fail(at: Span, code: string, message: string, suggestion: string, related?: Span): never {
    const diagnostic = issue(document,at,code,message,suggestion)
    if (related) diagnostic.related = {from:related.from,to:related.to}
    throw new LanguageError(diagnostic)
  }
  function unsupported(at: Span, feature: string): never {
    return fail(at,"UNSUPPORTED",feature + " is not supported in Stage 3D.1",
      "Use static branches and v1-compatible expressions or keep this for a later stage.")
  }
  function name(form: Form): string {
    if (form.kind !== "symbol" || !identifier.test(form.value) || reserved.has(form.value))
      return fail(form,"NAME","Expected a declaration name","Use an unqualified, non-reserved name.")
    return form.value
  }
  function list(form: Form): Clause {
    if (form.kind !== "list" || form.items[0]?.kind !== "symbol")
      return fail(form,"FORM","Expected a named form","Start a list with a clause or function name.")
    return { op:form.items[0].value, args:form.items.slice(1), form }
  }
  function arity(c: Clause, min: number, max = min) {
    if (c.args.length < min || c.args.length > max) {
      const expected = max === Infinity ? "at least "+min : min === max ? min : min+" to "+max
      fail(c.args[max] ?? c.form, c.op === "expand" && c.args.length > 2 ? "AXES" : "ARITY",
        c.op+" expects "+expected+" argument(s)", c.op === "expand" ?
          "Use (expand name collection) once per axis." : "Check the argument count for "+c.op+".")
    }
  }
  function unknown(op: string, at: Span): never {
    if (later.has(op) || op.includes("/") && op !== "/") unsupported(at,op)
    return fail(at,"UNKNOWN","Unknown form "+op,"Check the spelling and the supported language forms.")
  }
  function sources(c: Clause, path: Path) {
    arity(c,1)
    const form = c.args[0]
    if (form.kind !== "vector") return unsupported(form,"Dynamic source selection")
    mark(path,form)
    return form.items.map((f,i) => {
      if (f.kind !== "literal") return unsupported(f,"Dynamic source selection")
      if (typeof f.value !== "string" || !f.value)
        return fail(f,"SOURCE","Expected an alias","Supply a nonempty string.")
      mark([...path,i],f)
      // The engine ingests each selected alias at its first use, even if a
      // later branch appends that alias again.
      const source = ["sources",f.value]
      if (!positions.has(JSON.stringify(source))) mark(source,f)
      return f.value
    })
  }
  function declare(scope: Scope, f: Form, kind: "b" | "c" | {group:string}) {
    const key = name(f)
    const prior = scope.names.get(key)
    if (prior) fail(f,"DUPLICATE","Duplicate name "+key,"Choose a unique name along this branch.",prior.span)
    scope.names.set(key,typeof kind === "string" ? {kind,span:f} : {kind:"g",id:kind.group,span:f})
    return key
  }

  function reference(word: string, at: Span, scope: Scope): Expression {
    const [head,...rest] = word.split(".")
    const path = rest.map(k => /^\d/.test(k) ? Number(k) : k)
    if (!head || head === "record") return ["get","r",...path]
    if (head === "meta" || head === "route" || head === "history" || head === "segment")
      return ["get",head,...path]
    if (head === "key" || head === "total") {
      if (!scope.current) return fail(at,"SCOPE","No enclosing bucket","Use a bucket reference after grouping.")
      return ["get","g",scope.current,head === "key" ? "key" : "summary",...path]
    }
    const ref = scope.names.get(head)
    if (!ref) {
      if (head === "missing" || head.includes("/") || aliases.has(head)) unsupported(at,word)
      return fail(at,"SCOPE","Unavailable name "+head,"Declare it before use, or prefix a record field with a dot.")
    }
    if (ref.kind !== "g") return ["get",ref.kind,head,...path]
    if (path[0] === "total") path[0] = "summary"
    else if (path[0] !== "key" && path[0] !== "path")
      fail(at,"SCOPE","Invalid group reference","Use "+head+".key, .path or .total.name.")
    return ["get","g",ref.id,...path]
  }

  function literal(f: Form): Json {
    if (f.kind === "literal") return f.value
    if (f.kind === "vector") return f.items.map(literal)
    if (f.kind !== "map") return unsupported(f,"Computed collection literals")
    const fields: Fields = Object.create(null)
    for (let i=0; i<f.items.length; i+=2) {
      const key = f.items[i]
      if (key.kind !== "literal" || typeof key.value !== "string" || !f.items[i+1])
        return fail(key,"MAP","Invalid map entry","Pair each string key with a value.")
      if (Object.hasOwn(fields,key.value)) fail(key,"DUPLICATE","Duplicate map key","Remove the duplicate key.")
      fields[key.value] = literal(f.items[i+1])
    }
    return fields
  }
  function expr(f: Form, path: Path, scope: Scope): Expression {
    mark(path,f)
    if (f.kind === "literal") return f.value
    if (f.kind === "symbol") return reference(f.value,f,scope)
    if (f.kind !== "list") return ["lit",literal(f)]
    if (f.items[0]?.kind === "list") unsupported(f,"Computed calls")
    const c = list(f)
    const arg = (i: number, position: number) => expr(c.args[i],[...path,position],scope)
    if (c.op === "if") {
      arity(c,3)
      return ["if",arg(0,1),arg(1,2),arg(2,3)]
    }
    if (c.op === "not") {
      arity(c,1)
      return ["if",arg(0,1),false,true]
    }
    const fn = aliases.get(c.op) ?? unknown(c.op,f.items[0])
    const spec = catalog.get(fn)!
    arity(c,spec.rest ? 1 : spec.args.length,spec.rest ? Infinity : spec.args.length)
    const base = c.op === "!=" ? [...path,1] : path
    const args = c.args.map((x,i) => expr(x,[...base,i+2],scope))
    const call: Expression = ["call",fn,...args]
    return c.op === "!=" ? ["if",call,false,true] : call
  }
  function sort(c: Clause, path: Path, scope: Scope): NonNullable<Node["sort"]> {
    arity(c,1,Infinity)
    mark(path,c.form)
    return c.args.map((item,i) => {
      const order = item.kind === "list" && item.items[0]?.kind === "symbol" ? list(item) : undefined
      const loc = [...path,i,0]
      if (order && (order.op === "desc" || order.op === "asc")) {
        arity(order,1)
        return [expr(order.args[0],loc,scope),order.op]
      }
      return [expr(item,loc,scope),"asc"]
    })
  }
  function measure(c: Clause, path: Path, scope: Scope): Aggregate {
    const {op,args,form} = list(c.args[1])
    mark(path,form)
    if (op !== "sum" && op !== "count")
      return fail(form,"MEASURE","Unknown reduction","Use sum or count with an explicit basis.")
    arity({op,args,form},op === "sum" ? 2 : 1)
    const basis = args[0]
    let unit: Aggregate[1]
    if (basis.kind === "symbol" && basis.value === "rows") unit = "occurrence"
    else if (basis.kind === "symbol" && basis.value === "records") unit = "record"
    else if (basis.kind === "list" && basis.items.length === 2 &&
      basis.items[0].kind === "symbol" && basis.items[0].value === "objects") unit = ["object",name(basis.items[1])]
    else return fail(basis,"BASIS","Unknown unit","Use rows, records or (objects alias).")
    return op === "count" ? ["count",unit] : ["sum",unit,expr(args[1],[...path,2],scope)]
  }

  // Handle allocation depends on structure and declared names, never line
  // numbers, trivia, expression spelling or data. v1 has one global ID space.
  const counts = new Map<string,number>()
  function handle(stem: string, f: Form, p: Path) {
    const n = (counts.get(stem) ?? 0) + 1
    counts.set(stem,n)
    const id = n === 1 ? stem : stem+"$"+n
    sites.set(id,{from:f.from,to:f.to})
    mark(p,f)
    return id
  }

  let nodeCount = 0
  function node(form: Sequence, body: Form[], path: Path, parent: Scope, depth: number): Node {
    if (depth > 64 || nodeCount++ >= 4096)
      fail(form,"LIMIT","Structural limit exceeded","Use at most 64 levels and 4096 nodes.")
    const scope: Scope = {names:new Map(parent.names),current:parent.current}
    const controls = new Map<string, Clause>()
    const steps: Clause[] = [], measures: Clause[] = [], children: Clause[] = []
    for (const item of body) {
      const c = list(item)
      const n = arities.get(c.op) ?? unknown(c.op,c.form.items[0])
      if (n >= 0) arity(c,n)
      if (c.op === "drill") arity(c,3,4)
      if (c.op === "branch") children.push(c)
      else if (children.length) fail(item,"ORDER","Clause follows a child","Move clauses above child branches.")
      else if (c.op === "measure") measures.push(c)
      else if (["compute","expand","where"].includes(c.op)) steps.push(c)
      else {
        if (c.op === "from" || (depth === 1 && c.op === "append"))
          fail(item,"SOURCE","Misplaced "+c.op,"Use one root from and append only on children.")
        const key = ["scope","group","drill"].includes(c.op) ? "partition" : c.op
        const prior = controls.get(key)
        if (prior) fail(item,"DUPLICATE","Conflicting "+c.op,"Keep just one "+key+" per node.",prior.form)
        controls.set(key,c)
      }
    }
    const part = controls.get("partition")
    const id = handle(part ? name(part.args[0]) : "$scope",form,path)
    if (part) mark([...path,"id"],part.args[0])
    const base: Omit<Node,"group"|"drill"> = {id}
    const append = controls.get("append")
    if (append) base.append = sources(append,[...path,"append"])
    if (steps.length) base.steps = steps.map(({op,args,form},i) => {
      const loc = [...path,"steps",i]
      const step = handle(op === "expand" ? "$expand:"+name(args[0]) : "$"+op,form,loc)
      mark([...loc,"id"],form.items[0])
      const p = [...loc,op]
      if (op === "where") return { id:step,where:expr(args[0],p,scope) }
      if (op === "expand") {
        const expand = expr(args[1],p,scope)
        mark([...loc,"as"],args[0])
        return { id:step, expand, as:declare(scope,args[0],"b") }
      }
      const pairs = args[0]
      if (pairs.kind !== "vector" || !pairs.items.length || pairs.items.length % 2)
        return fail(pairs,"COMPUTE","Expected field/value pairs","Use (compute [field expression ...]).")
      // Hoist only this vector. The v1 planner orders dependencies and checks cycles.
      const compute: Record<string,Expression> = Object.create(null)
      const names = pairs.items.filter((_,i) => i%2 === 0).map(k => declare(scope,k,"c"))
      names.forEach((key,j) => compute[key] = expr(pairs.items[j*2+1],[...p,key],scope))
      mark(p,pairs)
      mark(loc,pairs)
      return {id:step,compute}
    })

    // Partition keys see incoming scopes. Drill keys additionally see their
    // current prefix. Measures and final rules see the new logical bucket.
    let out: Node
    if (part?.op === "group") out = {...base,group:{by:expr(part.args[1],[...path,"group","by"],scope)}}
    else if (part?.op === "drill") {
      const input = expr(part.args[2],[...path,"drill","path"],scope)
      mark([...path,"drill","as"],part.args[1])
      out = {...base,drill:{path:input,as:declare(scope,part.args[1],"b")}}
    } else out = base
    scope.current = id
    if (part) {
      declare(scope,part.args[0],{group:id})
      mark([...path,part.op],part.form)
      if (out.drill && part.args[3]) out.drill.by = expr(part.args[3],[...path,"drill","by"],scope)
    }
    if (measures.length) {
      const aggregate: NonNullable<Node["aggregate"]> = Object.create(null)
      for (const c of measures) {
        const key = name(c.args[0])
        if (Object.hasOwn(aggregate,key)) fail(c.args[0],"DUPLICATE","Duplicate measure "+key,"Use another measure name.")
        aggregate[key] = measure(c,[...path,"aggregate",key],scope)
      }
      out.aggregate = aggregate
    }
    const partition = out.group ?? out.drill
    for (const [key,c] of controls) {
      if (key === "reset-sort") {
        mark([...path,"resetSort"],c.form)
        out.resetSort = true
      }
      else if (key === "sort") out.sort = sort(c,[...path,"sort"],scope)
      else if (key === "format") out.format = expr(c.args[0],[...path,"format"],scope)
      else if (key === "heading" || key === "hide" || key === "order") {
        if (!partition || !part) return fail(c.form,"PARTITION",key+" needs a partition","Add group or drill.")
        if (key === "heading") partition.label = expr(c.args[0],[...path,part.op,"label"],scope)
        if (key === "hide") {
          mark([...path,part.op,"show"],c.form)
          partition.show = false
        }
        if (key === "order") partition.sort = sort(c,[...path,part.op,"sort"],scope)
      }
    }
    if (children.length) out.children = children.map((child,i) =>
      node(child.form,child.args,[...path,"children",i],scope,depth+1))
    return out
  }
  const root = list(document.forms[0])
  mark([],root.form)
  if (root.op === "library") unsupported(root.form.items[0],"library")
  if (root.op !== "view" || root.args.length < 2)
    fail(root.form,"DOCUMENT","Expected a view","Use (view name (from [\"alias\"]) ...).")
  const id = name(root.args[0])
  mark(["id"],root.args[0])
  const from = list(root.args[1])
  if (from.op !== "from") {
    if (later.has(from.op)) unsupported(from.form.items[0],from.op)
    fail(from.form,"SOURCE","Missing source list","Start the body with (from [\"alias\"]).")
  }
  const template: Template = {version:1,id,from:sources(from,["from"]),
    root:node(root.form,root.args.slice(2),["root"],{names:new Map()},1)}
  return { document, template, sites, locate }
}

function diagnostic(program: Compilation, d: Diagnostic, path = d.path): Issue {
  const hints = new Map([
    ["CYCLE","Break the dependency cycle in this compute vector."],
    ["SOURCE","Use each available source once per source list."],
    ["SCOPE","Check the declaration phase. Headings and group order can only read bucket values."],
    ["COLLECTION","Expand or drill a vector field."],
    ["BASIS","Use a bound object alias or a selection-independent record amount."],
    ["TYPE","Check the operand type. Expand and drill require vectors, formatting requires text."]
  ])
  return {...issue(program.document,program.locate(path),d.code,d.message,
    hints.get(d.code) ?? "Check this form and its input values."),engine:d}
}

function checked<T>(program: Compilation, run: () => T): T {
  try { return run() }
  catch (e) {
    if (e instanceof ProjectionError) throw new LanguageError(diagnostic(program,e.diagnostic,e.operandPath))
    throw e
  }
}

// Only rely on fields guaranteed by the engine. An arbitrary snapshot field
// or selection value is still unknown until the projection reaches it.
function contextType(namespace: string, path: Path): Type {
  if (namespace === "meta" && path[0] === "id") return "scalar"
  if (namespace === "history") {
    if (path.length === 1) return "object"
    if (path.length === 2) switch (path[1]) {
      case "index": case "ordinal": case "drillDepth": return "number"
      case "alias": case "node": case "step": case "objectKey": return "string"
      case "origin": return "object"
    }
  }
  return "any"
}

export function compileReorg(input: string | Document): Compilation {
  const doc = typeof input === "string" ? readReorg(input) : input
  if (doc.diagnostics.length) throw new LanguageError(doc.diagnostics[0])
  const program = lower(doc)
  // Validate scope, dependency, arity and type rules without loading any data.
  // At execution the engine resolves aliases against the real source identities.
  const inputs: Fields = Object.create(null)
  function collect(node: Node) {
    for (const key of node.append ?? []) inputs[key] = {adapter:"alias",key}
    node.children?.forEach(collect)
  }
  for (const key of program.template.from) inputs[key] = {adapter:"alias",key}
  collect(program.template.root)
  checked(program,()=>plan(own(program.template,{path:[]}),inputs,compiler(catalog,new WeakMap(),contextType),64))
  return program
}

export function projectReorg(sources: unknown, input: string | Compilation,
  options: Pick<Options,"cancelled"|"maxRows"|"maxDepth"> = {}) {
  const program = typeof input === "string" ? compileReorg(input) : input
  return checked(program,() => {
    const result = project(sources,program.template,{functions, cancelled:options.cancelled,
      maxRows:options.maxRows,maxDepth:options.maxDepth})
    return {tree:result.tree,warnings:result.warnings.map(w => diagnostic(program,w))}
  })
}
