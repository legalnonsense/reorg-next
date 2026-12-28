import { own, shape } from "../data.js"
import { Missing, type Bucket, type Leaf, type Fields, type Snapshot, type Value } from "../model.js"
import { runs } from "../presentation.js"
import { compileReorg, evaluate, type Compilation } from "./index.js"
import { Machine } from "./interpreter.js"
import { Budget, blame, LanguageError, type RunOptions } from "./runtime.js"
import type { Command } from "./resolve.js"

type Row=Bucket|Leaf
export type View=Readonly<{
  entry:string, text:string, revision:number, tree:Bucket[], warnings:ReturnType<typeof evaluate>["result"]["warnings"],
  state:Fields, params:Fields
}>
export type Action=Readonly<{
  command:string, label:string, enabled:boolean, scope:"route"|"heading"|"inline",
  key?:string, conflict?:"reserved"|"shadowed", node?:string
}>
export type Candidate=Readonly<{view:View}>
type Entry={program:Compilation, sources:Fields, inputs:Fields, options:RunOptions, view:View}
type Selection={row:Row, route:string[]}

function freeze<T>(v:T):T {
  if (v && typeof v==="object" && !Object.isFrozen(v)) {
    Object.freeze(v)
    for (const x of Object.values(v)) freeze(x)
  }
  return v
}
function config(options:RunOptions) {
  const {cancelled,...values}=options
  return {...own(Object.fromEntries(Object.entries(values).filter(([,v])=>v!==undefined)),
    {path:["options"]}) as RunOptions,cancelled}
}
function retain(sources:unknown,program:Compilation,options:RunOptions) {
  const site={path:["sources"]}
  const budget=new Budget(options,root(program))
  return shape(own(sources,site,undefined,undefined,"copy",budget),site)
}
function root(program:Compilation) {
  const doc=program.document
  return {doc,span:doc.forms[0]}
}
export function schema(p:Compilation) {
  return JSON.stringify(p.resolver.definitions.filter(d=>d.state).map(d=>[d.slot.name,d.param]))
}
// Parameter and state values are scalars or vectors of strings.
export function unchanged(previous:Fields,patch:Fields) {
  return Object.entries(patch).every(([k,v])=>{
    const old=previous[k]
    return Object.hasOwn(previous,k) && (v===old || Array.isArray(v) && Array.isArray(old) &&
      v.length===old.length && v.every((x,i)=>x===old[i]))
  })
}
function preview(entry:string,revision:number,program:Compilation,sources:Fields,options:RunOptions):Entry {
  const {result,params,state,inputs}=evaluate(sources,program,options)
  const view=freeze({entry,revision,text:program.document.text,...result,params:{...params},state:{...state}})
  return {program,sources,inputs,options:{...options,state:view.state},view}
}

/** One window. Row references, menu descriptors and proposals are capabilities
 * for a single successful result and focus. No caller-provided record or target. */
export class ReorgSession {
  private entries=new Map<string,Entry>()
  private active?:Entry
  private invalid=new Set<string>()
  private rows=new WeakMap<Row,Selection>()
  private selection?:Selection
  private actionsForFocus=new WeakMap<Action,Command>()
  private pending=new WeakMap<Candidate,Entry>()
  private revision=0
  private reserved:Set<string>
  constructor(reserved:Iterable<string>=[]) { this.reserved=new Set(["Enter","i",...reserved]) }

  get current() { return this.entry().view }
  private entry() {
    if (!this.active) throw new Error("No open template")
    return this.active
  }
  private invalidate() {
    this.actionsForFocus=new WeakMap()
    this.pending=new WeakMap()
    this.selection=undefined
  }
  private publish(entry:Entry) {
    this.invalidate()
    this.active=entry
    this.entries.set(entry.view.entry,entry)
    this.invalid.delete(entry.view.entry)
    this.rows=new WeakMap()
    const index=(rows:Row[],route:string[])=>{
      for (const row of rows) {
        if (row.kind==="leaf") this.rows.set(row,{row,route:row.route})
        else {
          const path=route.at(-1)===row.node ? route : [...route,row.node]
          if (row.show) this.rows.set(row,{row,route:path})
          index(row.children,path)
        }
      }
    }
    index(entry.view.tree,[])
    return entry.view
  }
  /** New entry or explicit replacement. switchTo restores an existing entry. */
  open(entry:string,text:string,sources:unknown,options:RunOptions={}) {
    this.invalidate()
    this.invalid.add(entry)
    const opts=config(options), program=compileReorg(text,opts)
    return this.publish(preview(entry,++this.revision,program,retain(sources,program,opts),opts))
  }
  switchTo(name:string) {
    const entry=this.entries.get(name)
    if (!entry || this.invalid.has(name)) throw new Error("No current result for "+name)
    return this.publish(entry)
  }
  reload(sources:unknown,changes:RunOptions={}) {
    return this.replace(this.current.text,changes,sources)
  }
  edit(text:string,changes:RunOptions={}) { return this.replace(text,changes) }
  reset() { return this.replace(this.current.text,{state:{}}) }
  private replace(text:string,changes:RunOptions,sources?:unknown) {
    const old=this.entry()
    this.invalidate()
    this.invalid.add(old.view.entry)
    const opts=config({...old.options,...changes,state:changes.state})
    const program=compileReorg(text,opts)
    const inputs=sources===undefined?old.sources:retain(sources,program,opts)
    if (!opts.state && schema(program)===schema(old.program)) {
      const machine=new Machine(new Budget(opts,root(program)),new WeakMap())
      machine.initialize(program.resolver,inputs,true)
      if (Object.keys(machine.params).length===Object.keys(old.view.params).length && unchanged(old.view.params,machine.params))
        opts.state=old.view.state
    }
    return this.publish(preview(old.view.entry,++this.revision,program,inputs,opts))
  }

  focus(row?:Row) {
    const selected=row && this.rows.get(row)
    if (row && !selected) blame(root(this.entry().program),"STALE","Unknown or hidden row")
    if (this.selection!==selected) {
      this.invalidate()
      this.selection=selected
    }
  }
  private context():{machine:Machine,target:Value} {
    const {program,sources,inputs,options,view}=this.entry()
    const b=new Budget(options,root(program))
    if (this.invalid.has(view.entry)) blame(b.at,"STALE","Draft or generation has changed")
    const machine=new Machine(b,new WeakMap())
    machine.initialize(program.resolver,sources)
    const row=this.selection?.row
    let target:Value=Missing
    if (row) {
      let values:Fields
      if (row.kind==="leaf") {
        const snapshot=inputs[row.source] as Snapshot
        const record=snapshot.records.find(r=>{ b.work(); return r.id===row.record[2] })!
        values={kind:"leaf",record:record.fields,bindings:row.bindings,computed:row.computed}
      } else values={kind:"heading",path:row.path,key:row.key!,total:row.summary}
      target=own(values,{path:["target"]},machine.locations,"target","copy",b)
    }
    return {machine,target}
  }
  actions():Action[] {
    const {program}=this.entry()
    const {machine,target}=this.context()
    const route=this.selection?.route??[program.template.root.id]
    const row=this.selection?.row
    const actions=menuFor(program,machine.b,route,row,this.reserved,cmd=>machine.enabled(cmd,target))
    for(const action of actions) this.actionsForFocus.set(action,program.resolver.commands.get(action.command)!)
    return actions
  }
  /** Evaluate all writes against one old frame. Nothing is published here. */
  prepare(action:Action):Candidate {
    const old=this.entry(), cmd=this.actionsForFocus.get(action)
    if (!cmd) blame(root(old.program),"STALE","Expired action")
    this.actionsForFocus.delete(action)
    const pending=this.pending
    const {machine,target}=this.context()
    try {
      const options=transition(machine,cmd,target,old.options)
      const next=options===old.options ? old :
        preview(old.view.entry,++this.revision,old.program,old.sources,options)
      machine.b.poll()
      const candidate=Object.freeze({view:next.view})
      pending.set(candidate,next)
      return candidate
    } catch(e) {
      if (e instanceof LanguageError) e.diagnostic.related={from:cmd.at.span.from,to:cmd.at.span.to}
      return machine.b.enrich(e)
    }
  }
  commit(candidate:Candidate) {
    const pending=this.pending,entry=pending.get(candidate)
    if (!entry) blame(root(this.entry().program),"STALE","Expired command result")
    pending.delete(candidate)
    if (entry.options.cancelled?.()) blame(root(entry.program),"CANCELLED","Command cancelled")
    if (pending!==this.pending) blame(root(entry.program),"STALE","Expired command result")
    return this.publish(entry)
  }
  dispatch(action:Action) { return this.commit(this.prepare(action)) }
  press(key:string) {
    const action=this.actions().find(a=>a.key===key && !a.conflict)
    if (!action) blame(root(this.entry().program),"BINDING","No active shortcut "+key)
    return this.dispatch(action)
  }
}

/** Resolve the logical route identically for headless and compact worker results. */
export function menuFor(program:Compilation,budget:Budget,route:string[],row:Row|undefined,
  reserved:Set<string>,available:(cmd:Command)=>boolean):Action[] {
  const result:Action[]=[],seen=new Set<string>()
  const enabled=new Map<Command,boolean>()
  const add=(id:string,info:Pick<Action,"scope"|"key"|"conflict"|"node">,label?:string)=>{
    budget.work()
    const cmd=program.resolver.commands.get(id)!
    if (!enabled.has(cmd)) enabled.set(cmd,available(cmd))
    const action=Object.freeze({command:id,label:label??cmd.label,enabled:enabled.get(cmd)!,...info})
    result.push(action)
  }
  for (let i=route.length-1;i>=0;i--) {
    const node=route[i]
    for (const {key,headingOnly,command} of program.bindings.get(node)??[]) {
      if (headingOnly && (!row || row.kind==="leaf" || node!==row.node)) continue
      const conflict=seen.has(key)?"shadowed":reserved.has(key)?"reserved":undefined
      seen.add(key)
      add(command,{key,scope:headingOnly?"heading":"route",node,...(conflict && {conflict})})
    }
  }
  if (row?.presentation) for (const r of runs(row.presentation)) {
    if (r.command) add(r.command,{scope:"inline"},r.text)
  }
  return result
}

export function transition(machine:Machine,cmd:Command,target:Value,options:RunOptions):RunOptions {
  const {state,params}=machine.propose(cmd,target)
  const sameParams=unchanged(machine.params,params)
  if (sameParams && unchanged(machine.state,state)) return options
  return {...options,params:{...options.params,...params},state:sameParams?{...machine.state,...state}:state}
}
