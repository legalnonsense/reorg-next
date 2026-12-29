import {localFields,prepareFields} from "./fields.js"
import { traverse, ProjectionError } from "../index.js"
import { compiler, type Compile } from "../expressions.js"
import { own, shape, isIndex, RetainedInputs } from "../data.js"
import { plan, type Plan } from "../plan.js"
import { Machine, type Watch } from "./interpreter.js"
import { Resolver, later, reserved, type Native, validate, displayType, shortcut, type Shortcut } from "./resolve.js"
import { Budget, LanguageError, blame, type Libraries, type RunOptions } from "./runtime.js"
import { styles, constructors } from "./display.js"
import { catalog, compatible } from "./catalog.js"
export { ReorgSession } from "./session.js"
export type { Action, Candidate, View } from "./session.js"
export { layout, runs, plainText } from "../presentation.js"
export type { Style, Presentation, Cell, Inline, Flex, Run } from "../presentation.js"
export { LanguageError, ceilings } from "./runtime.js"
export type { Libraries, RunOptions, Library } from "./runtime.js"
import type { Diagnostic, Expression, Fields, Path, Template, TemplateNode, Type } from "../model.js"
import { identifier, issue, readReorg, type Document, type Form, type Issue, type Sequence, type Span } from "./reader.js"
export { readReorg, printReorg } from "./reader.js"
export type { Document, Form, Issue, Span, Token, Sequence } from "./reader.js"

type Node = TemplateNode<Native> & { append?: string[] }
type Aggregate = NonNullable<Node["aggregate"]>[string]
type Binding = { kind: "b" | "c", span: Span } | { kind: "g", span: Span, id: string }
type Scope = { names: Map<string,Binding>, current?: string }
type Clause = { op: string, args: Form[], form: Sequence }
const arities = new Map(Object.entries({
  from:1, append:1, scope:1, where:1, expand:2, compute:1, group:2, measure:2, heading:1, hide:0,
  section:-1, "keep-empty":0, bind:2, "bind-heading":2,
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
  else if (op === "view" || op === "branch" || op === "section") {
    const earlier = parent.items.slice(0,parent.items.indexOf(form))
    const afterChild = earlier.some(f => f.kind === "list" && f.items[0]?.kind === "symbol" &&
      ["branch","section"].includes(f.items[0].value))
    names = afterChild ? ["branch","section"] : [...arities.keys()].filter(k =>
      op !== "view" || (k !== "from" && k !== "append"))
  } else if (op === "measure") names = ["count","sum"]
  else if ((op === "count" || op === "sum") && parent.items[1] === form) names = ["objects"]
  else {
    names = ["if","fn","let","and","or","coalesce",...catalog.keys(),...constructors.keys()]
    if (op === "sort" || op === "order") names.push("asc","desc")
  }
  const prefix = doc.text.slice(from,cursor)
  return { from, to, names:names.filter(n => n.startsWith(prefix)) }
}

export type Compilation = {
  document: Document
  derive?:ReturnType<typeof prepareFields>
  template: Template<Native>
  resolver: Resolver
  replacements: Set<string>
  selections: Map<string,number>
  headings: Map<string,{section?:string,fixedGroup?:boolean,keepEmpty:boolean,hidden:boolean}>
  bindings: Map<string,Shortcut[]>
  /** Generated node and step handles, independent of source offsets. */
  sites: ReadonlyMap<string, Span>
  locate(path: Path): Span
}

function lower(document: Document, options:Libraries): Compilation {
  const headings:Compilation["headings"]=new Map()
  const bindings:Compilation["bindings"]=new Map()
  const replacements=new Set<string>()
  const selections=new Map<string,number>()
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
    return fail(at,"UNSUPPORTED",feature + " is not supported in Stage 3D.3",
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
    mark(path,form)
    if (form.kind!=="vector" || form.items.some(f=>f.kind!=="literal")) {
      const key=resolver.block(form)[1]
      validate(resolver.blocks[key].code,"array")
      selections.set(JSON.stringify(path),key)
      return []
    }
    return form.items.map((f,i) => {
      if (f.kind !== "literal" || typeof f.value !== "string" || !f.value)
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
    if (resolver.has(key)) fail(f,"DUPLICATE","Conflicting declaration "+key,"Choose a unique name.")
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
      return fail(at,"SCOPE","Unavailable name "+head,"Declare it before use, or prefix a record field with a dot.")
    }
    if (ref.kind !== "g") return ["get",ref.kind,head,...path]
    if (path[0] === "total") path[0] = "summary"
    else if (path[0] !== "key" && path[0] !== "path")
      fail(at,"SCOPE","Invalid group reference","Use "+head+".key, .path or .total.name.")
    return ["get","g",ref.id,...path]
  }

  function expr(f:Form,path:Path,scope:Scope,comparator?:Form):Native {
    mark(path,f)
    const value=resolver.block(f,(word,token)=>
      (catalog.has(word) || styles.has(word)) && !scope.names.has(word) ? undefined : reference(word,token,scope),comparator)
    resolver.blocks[value[1]].refs.forEach(({code},i)=>mark([...path,i+2],code.at.span))
    return value
  }
  function sort(c: Clause, path: Path, scope: Scope): NonNullable<Node["sort"]> {
    arity(c,1,Infinity)
    mark(path,c.form)
    return c.args.map((item,i) => {
      const order = item.kind === "list" && item.items[0]?.kind === "symbol" ? list(item) : undefined
      const loc = [...path,i,0]
      if (order?.op==="using") {
        arity(order,2)
        return [expr(order.args[1],loc,scope,order.args[0]),"asc"]
      }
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
  function node(form: Sequence, body: Form[], path: Path, parent: Scope, depth: number, section?: Clause): Node {
    if (depth > 64 || nodeCount++ >= 4096)
      fail(form,"LIMIT","Structural limit exceeded","Use at most 64 levels and 4096 nodes.")
    const scope: Scope = {names:new Map(parent.names),current:parent.current}
    const controls = new Map<string, Clause>()
    const shortcuts=new Map<string,Shortcut>()
    if (section) {
      const [key,title]=section.args
      const value:Form={kind:"literal",value:name(key),from:key.from,to:key.to}
      controls.set("partition",{op:"group",args:[key,value],form})
      controls.set("heading",{op:"heading",args:[title],form})
    }
    const steps: Clause[] = [], measures: Clause[] = [], children: Clause[] = []
    for (const item of body) {
      const c = list(item)
      const n = arities.get(c.op) ?? unknown(c.op,c.form.items[0])
      if (n >= 0) arity(c,n)
      if (c.op === "drill") arity(c,3,4)
      if (c.op === "section") arity(c,2,Infinity)
      if (section && ["group","drill","scope","heading","order"].includes(c.op))
        fail(item,"PARTITION","Section already supplies a partition and heading","Use a child branch.")
      if (c.op === "branch" || c.op === "section") children.push(c)
      else if (children.length) fail(item,"ORDER","Clause follows a child","Move clauses above child branches.")
      else if (c.op==="bind" || c.op==="bind-heading") {
        const at={doc:document,span:item}
        const key=shortcut(at,c.args[0]),command=name(c.args[1])
        if (!resolver.commands.has(command)) fail(c.args[1],"COMMAND","Unknown command "+command,"Declare a command first.")
        if (shortcuts.has(key)) fail(c.args[0],"DUPLICATE","Duplicate shortcut "+key,"Use a distinct key.")
        shortcuts.set(key,{at,key,command,headingOnly:c.op==="bind-heading"})
      }
      else if (c.op === "measure") measures.push(c)
      else if (["compute","expand","where"].includes(c.op)) steps.push(c)
      else {
        if (depth === 1 && (c.op === "from" || c.op === "append"))
          fail(item,"SOURCE","Misplaced "+c.op,"Use one root from. Children may select with from or append.")
        const key = ["scope","group","drill"].includes(c.op) ? "partition" : c.op==="from" ? "append" : c.op
        const prior = controls.get(key)
        if (prior) fail(item,"DUPLICATE","Conflicting "+c.op,"Keep just one "+key+" per node.",prior.form)
        controls.set(key,c)
      }
    }
    const part = controls.get("partition")
    const id = handle(part ? name(part.args[0]) : "$scope",form,path)
    if (part) mark([...path,"id"],part.args[0])
    const hidden=controls.has("hide"),keep=controls.get("keep-empty")
    if (keep && (hidden || part?.op!=="group"))
      fail(keep.form,"PARTITION","Cannot retain this heading","Use a visible section or group.")
    for (const binding of shortcuts.values()) if (binding.headingOnly && (hidden || !part || part.op==="scope"))
      fail(binding.at.span,"BINDING","Missing visible heading","Use bind for descendants.")
    if (shortcuts.size) bindings.set(id,[...shortcuts.values()])
    if (part) headings.set(id,{section:section?name(section.args[0]):undefined,keepEmpty:!!keep,hidden})
    const base: Omit<Node,"group"|"drill"> = {id}
    const append = controls.get("append")
    if (append) {
      base.append = sources(append,[...path,"append"])
      if (append.op==="from") replacements.add(id)
    }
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
      const compute: Record<string,Native> = Object.create(null)
      const names = pairs.items.filter((_,i) => i%2 === 0).map(k => declare(scope,k,"c"))
      names.forEach((key,j) => compute[key] = expr(pairs.items[j*2+1],[...p,key],scope))
      mark(p,pairs)
      mark(loc,pairs)
      return {id:step,compute}
    })

    // Partition keys see incoming scopes. Drill keys additionally see their
    // current prefix. Measures and final rules see the new logical bucket.
    let out: Node
    if (part?.op === "group") {
      const by=expr(part.args[1],[...path,"group","by"],scope)
      out={...base,group:{by}}
      // The generated branch and its group key share the block's source span.
      // Only globals and references to enclosing groups are independent of a row.
      if (document.script && !section && form.from===part.form.from &&
          by.slice(2).every(ref=>Array.isArray(ref) && ref[1]==="g"))
        headings.get(id)!.fixedGroup=true
    }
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
      child.op==="section" ? node(child.form,child.args.slice(2),[...path,"children",i],scope,depth+1,child) :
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
  const resolver=new Resolver(document,{libraries:options.libraries,pins:options.pins})
  if (!resolver.body.length) fail(root.form,"SOURCE","Missing source list","Supply a from clause.")
  const from=list(resolver.body[0])
  const template: Template<Native> = {version:1,id,from:sources(from,["from"]),
    root:node(root.form,resolver.body.slice(1),["root"],{names:new Map()},1)}
  return { document, template, sites, locate, resolver, selections, replacements, bindings, headings }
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

// Native expressions retain their references as operands for the common
// dependency planner. Only these references use the JSON lookup compiler.
function prepare(program:Compilation, inputs:Fields, machine?:Machine) {
  const locations=machine?.locations ?? new WeakMap()
  const lookup=compiler(new Map(),locations,contextType,machine?.b)
  const compile:Compile=(raw,scope,site,expected="any")=>{
    machine?.b.work(1,site)
    const [,index,...gets]=raw as Native
    const block=program.resolver.blocks[index], code=block.code
    const display=expected==="string"
    const rich=code.type==="inline" || code.type==="block"
    const hidden=display && site.path.at(-1)==="label" && !!program.headings.get(site.node!)?.hidden
    if (!machine) {
      if (display) displayType(code,"block")
      else validate(code,expected)
      if (hidden) {
        const pending=[code]
        while (pending.length) {
          const c=pending.pop()!
          if (c.op==="present" && c.name==="action") blame(c.at,"BINDING","Hidden heading cannot have actions")
          for (const arg of c.args) pending.push(arg)
        }
      }
    }
    const refs=gets.map((get,i)=>{
      const ref=lookup(get,scope,{...site,path:[...site.path,i+2]})
      const c=block.refs[i].code
      if (c.expected && !compatible(c.expected,ref.type)) blame(c.at,"TYPE","Expected "+c.expected)
      return ref
    })
    const type=code.op==="context" ? refs[code.index!].type : display && rich ? "string" : code.type
    if (type==="function" || type==="style" || type==="inline" || type==="block" || type==="cell" ||
        type==="flex" || !compatible(expected,type)) blame(code.at,"TYPE","Expected "+expected)
    const actualSite=code.op==="context" ? refs[code.index!].site : site
    return {site:actualSite,type,selected:refs.some(r=>r.selected),
      render:display ? ctx=>machine!.display(code,refs,actualSite,ctx,hidden) : undefined,
      read:ctx=>machine!.read(code,refs,actualSite,ctx),
      compare:block.comparator && machine?.comparator(block.comparator,site)}
  }
  const select=(site:{path:Path})=>{
    const i=program.selections.get(JSON.stringify(site.path))
    if (i!==undefined && machine) return machine.sources(program.resolver.blocks[i].code)
  }
  const doc=plan(own(program.template,{path:[]}),inputs,compile,machine?.b.options.maxDepth??64,select)
  function decorate(node:Plan) {
    if (program.replacements.has(node.id)) node.replaceSources=true
    const heading=program.headings.get(node.id)
    if (heading) {
      node.section=heading.section
      node.fixedGroup=heading.fixedGroup
      node.keepEmpty=heading.keepEmpty
    }
    node.children.forEach(decorate)
  }
  decorate(doc.root)
  return doc
}

export function compileReorg(input:string|Document,options:Libraries={}):Compilation {
  const doc=typeof input==="string"?readReorg(input):input
  if (doc.diagnostics.length) throw new LanguageError(doc.diagnostics[0])
  const program=lower(doc,options)
  program.derive=prepareFields(localFields(doc),doc,"local:")
  const inputs: Fields = Object.create(null)
  function collect(node: Node) {
    for (const key of node.append ?? []) inputs[key] = {adapter:"alias",key}
    node.children?.forEach(collect)
  }
  for (const key of program.template.from) inputs[key] = {adapter:"alias",key}
  collect(program.template.root)
  checked(program,()=>prepare(program,inputs))
  return program
}

export function projectReorg(sources:unknown,input:string|Compilation,options:RunOptions={}) {
  return evaluate(sources,input,options).result
}

export function evaluate(sources:unknown,input:string|Compilation,options:RunOptions,watch?:Watch) {
  if (typeof input==="string" && options.cancelled?.())
    blame({doc:{text:input,lines:[0],diagnostics:[],tokens:[],forms:[]},span:{from:0,to:0}},
      "CANCELLED","Projection cancelled","Run again when ready.")
  const program=typeof input==="string"?compileReorg(input,options):input
  const {document:doc,resolver}=program
  const budget=new Budget(options,{doc,span:doc.forms[0]})
  return checked(program,()=>{
    try {
      const {maxDepth=64,maxRows=100000}=options
      if (!isIndex(maxRows) || !isIndex(maxDepth) || maxDepth>64 || maxRows>100000)
        blame(budget.at,"LIMIT","Invalid projection limits")
      for (const [name,rev] of resolver.revisions) {
        const {pins,libraries}=options
        if (pins && (!Object.hasOwn(pins,name) || pins[name]!==rev) ||
            libraries && (!Object.hasOwn(libraries,name) || libraries[name].revision!==rev))
          blame(budget.at,"REVISION","Stale library "+name)
      }
      const {usage}=resolver
      budget.charge("documents",usage.documents)
      budget.charge("tokens",usage.tokens)
      budget.charge("sourceBytes",usage.sourceBytes)
      function count(n:Node) { budget.charge("nodes",1); n.children?.forEach(count) }
      count(program.template.root)
      const base=sources instanceof RetainedInputs?sources:undefined
      const indexed=base??(program.derive?new RetainedInputs(sources,options.cancelled):undefined)
      const inputs=indexed?.sources??shape(sources,{path:["sources"]})
      const machine=new Machine(budget,indexed?.locations??new WeakMap())
      machine.watch=watch
      machine.initialize(resolver,inputs)
      budget.poll()
      const compiled=prepare(program,inputs,machine)
      budget.poll()
      const retained=program.derive?program.derive(indexed!,budget,compiled.selected):indexed
      const result=traverse(inputs,compiled,machine.locations,{maxRows,maxDepth,cancelled:options.cancelled},budget,retained)
      const warnings=result.warnings.map(w=>diagnostic(program,w))
      for (const hint of resolver.hints) warnings.push(issue(doc,hint.span,"HINT",
        "Headless host ignores "+doc.text.slice(hint.span.from,hint.span.to),"Use explicit reload."))
      budget.poll()
      return {inputs:retained?.sources??inputs,result:{tree:result.tree,warnings},params:machine.params,state:machine.state}
    } catch(e) { return budget.enrich(e) }
  })
}
