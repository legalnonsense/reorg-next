import { Missing, type Context, type Value, type Json, type Fields, type Path, type Site } from "../model.js"
import { isIndex, own, position, shape, type Locations, type Position } from "../data.js"
import { mergeSort } from "../buckets.js"
import { creation, type Expr } from "../expressions.js"
import { access, checked, compare, compatible, integer, kind, scalar, test } from "./catalog.js"
import { extract } from "./extract.js"
import { civil } from "./civil.js"
import { blame, type Budget, type At } from "./runtime.js"
import { construct, render, Visual } from "./display.js"
import type { Code, Command, Resolver } from "./resolve.js"

type Data = Value | Callable | Visual
type Frames = Data[][]
class Callable {
  constructor(readonly code:Code, readonly frames:Frames) {}
}
// Each yield delegates to a new instruction or invocation. Only the driver
// advances generators, so recursion never consumes the JavaScript call stack.
interface Task extends Generator<Task,Data,Data> {}
const inspected = new Set(["js-truth","missing?","null?","=","!=","not","at","in?","rank"])

export type Watch = {
  code:Code
  report:(value:unknown,ctx:Context|undefined,site:Site|undefined,skipped?:string)=>void
}
export class Machine {
  watch?:Watch
  readonly params:Fields=Object.create(null)
  readonly state:Fields=Object.create(null)
  private readonly globals:Frames=[[]]
  private readonly displays=new Map<string,Map<string,string>>()
  private readonly info=new Map<string,Fields>()
  private serial=0
  private globalSerial=0
  private readonly sizes=new WeakMap<object,number>()
  private ctx?:Context
  private refs:Expr[]=[]
  constructor(readonly b:Budget,readonly locations:Locations,private namespace="definition:") {}
  initialize(resolver:Resolver,sources:Fields,paramsOnly=false,fieldsOnly=false) {
    const {b}=this
    const {params={},state={},descriptors={}}=b.options
    for (const alias of Object.keys(sources)) {
      const {adapter}=shape(sources[alias],{path:["sources",alias]})
      const supplied=Object.hasOwn(descriptors,alias) ? descriptors[alias] : undefined
      const name=supplied?.name ?? alias
      if (typeof name!=="string" || typeof adapter!=="string") blame(b.at,"SOURCE","Invalid source descriptor")
      const info=own({name,adapter,properties:supplied?.properties??{}},{path:["sources",alias]},
        this.locations,"descriptor:"+alias,"copy",b) as Fields
      this.info.set(alias,info)
      for(const field of b.options.fieldDefinitions??[]){
        if(!field.display || field.source && field.source!==alias || field.adapter && field.adapter!==adapter)continue
        if(!this.displays.has(alias))this.displays.set(alias,new Map())
        this.displays.get(alias)!.set(field.name,field.display)
      }
    }
    for (const [isState,values] of fieldsOnly?[]:[[true,state],[false,params]] as const) {
      const known=new Set(resolver.definitions.filter(d=>d.param && d.state===isState).map(d=>d.slot.name))
      for (const k of Object.keys(values)) if (!known.has(k)) blame(b.at,isState?"STATE":"PARAM","Unknown input "+k)
    }
    const frame=this.globals[0]
    for (const {slot,code,hoist} of resolver.definitions)
      if (hoist) frame[slot.index]=new Callable(code!,this.globals)
    for (const {slot,code,param,state:isState,hoist} of resolver.definitions) {
      if (hoist || paramsOnly && !slot.at.module && (!param || isState)) continue
      b.at=slot.at
      b.work()
      const inputs=isState?state:params
      const group=isState?"state":"param"
      const supplied=param && Object.hasOwn(inputs,slot.name)
      const value=supplied ? own(inputs[slot.name],{path:[group,slot.name]},this.locations,group+":"+slot.name,"copy",b) :
        code ? this.run(this.evaluate(code,this.globals)) : Missing
      if (param && !(value===Missing && !supplied && !code) && !(param.nullable && value===null)) {
        b.at=slot.at
        const invalid=()=>blame(slot.at,isState?"STATE":"PARAM","Expected "+param.name+" for "+slot.name)
        if (value instanceof Callable || value instanceof Visual || kind(value)!==slot.type) invalid()
        if (param.name==="Int" && !Number.isSafeInteger(value)) invalid()
        if (param.name==="Date" || param.name==="Time") civil(b,param.name.toLowerCase(),[value as Value])
        // A supplied subset must never widen the selector, even when
        // another authorized collection is loaded into the same machine.
        const group=param.fileGroup===undefined?undefined:b.options.fileGroups?.[param.fileGroup]
        if(param.fileGroup!==undefined && !Array.isArray(group))blame(slot.at,"SOURCE","Unavailable file selection")
        const allowed=group && new Set(group)
        if (Array.isArray(value)) for (const item of value) {
          b.work()
          if (typeof item!=="string") invalid()
          if (param.name==="Sources" && (!this.info.has(item as string) || (allowed && !allowed.delete(item as string)))) blame(slot.at,"SOURCE","Unavailable source in parameter")
        }
      }
      if (param && value!==Missing) (isState?this.state:this.params)[slot.name]=this.item(value)
      frame[slot.index]=value
    }
  }
  enabled(cmd:Command,target:Value) {
    return !cmd.guard || test(this.b,this.data(this.run(this.evaluate(cmd.guard,[this.globals[0],[target]]))))
  }
  propose(cmd:Command,target:Value) {
    if (!this.enabled(cmd,target)) blame(cmd.at,"DISABLED","Command unavailable")
    const state:Fields=Object.create(null),params:Fields=Object.create(null)
    for (const write of cmd.writes) {
      const result=this.run(this.evaluate(write.code,[this.globals[0],[target]]))
      this.b.at=write.code.at
      const values=write.state?state:params
      values[write.name]=this.item(result)
    }
    return {state,params}
  }
  derive(index:number,record:Fields):Value {
    return this.data(this.run(this.invoke(this.globals[0][index],[record],this.b.at)))
  }
  sources(code:Code):string[] {
    const result=this.data(this.run(this.evaluate(code,this.globals)))
    if (!Array.isArray(result) || !result.every(x=>typeof x==="string" && x.length))
      blame(code.at,"SOURCE","Expected a vector of source names")
    return result as string[]
  }
  read(code:Code,refs:Expr[],site:Site,ctx:Context):Value {
    return this.data(this.result(code,refs,site,ctx))
  }
  display(code:Code,refs:Expr[],site:Site,ctx:Context,hidden:boolean) {
    const v=this.result(code,refs,site,ctx)
    return render(this.b,v instanceof Visual ? v : this.data(v),hidden)
  }
  private result(code:Code,refs:Expr[],site:Site,ctx:Context) {
    this.serial=0
    this.ctx=ctx
    this.refs=refs
    this.b.site=site
    this.b.row=ctx.row
    return this.run(this.evaluate(code,this.globals,[]))
  }
  comparator(code:Code,site:Site) {
    let fn:Data|undefined
    return (a:Value,c:Value) => {
      this.b.site=site
      this.b.row=undefined
      this.ctx=undefined
      fn??=this.run(this.evaluate(code,this.globals))
      const sign=(x:Value,y:Value)=>{
        const n=this.run(this.invoke(fn!,[x,y],code.at))
        if (typeof n!=="number" || !Number.isFinite(n)) blame(code.at,"COMPARATOR","Expected a finite comparator result")
        return Math.sign(n)
      }
      const result=sign(a,c)
      if (a===c ? result!==0 : result!==-sign(c,a))
        blame(code.at,"COMPARATOR","Contradictory comparator for "+JSON.stringify([a,c]))
      return result
    }
  }
  private run(task:Task):Data {
    const stack=[task]
    let value:Data=Missing
    while (stack.length) {
      const r=stack[stack.length-1].next(value)
      if (r.done) { stack.pop(); value=r.value }
      else stack.push(r.value)
    }
    return value
  }
  private data(v:Data):Value {
    if (v instanceof Visual) blame(this.b.at,"TYPE","Cannot use presentation as data")
    if (v instanceof Callable) blame(this.b.at,"TYPE","A function cannot be used as data")
    return v
  }
  private item(v:Data):Json {
    const value=this.data(v)
    if (value===Missing) blame(this.b.at,"MISSING","Missing collection entry","Supply a value with coalesce.")
    return value
  }
  private account(result:object,values:Json[]) {
    // Charge logical entries as well as allocations. A tiny graph such as
    // [previous previous] can otherwise have exponential serialized size.
    let size=values.length
    for (const v of values) {
      this.b.work()
      if (v && typeof v==="object") size+=this.sizes.get(v)??0
      if (typeof v==="string") this.b.string(v)
    }
    this.b.allocate(size-values.length)
    this.sizes.set(result,size)
  }
  private vector(items:Json[],positions?:Position[],literal?:number[],contributors?:(Path|undefined)[]) {
    this.account(items,items)
    const site=this.b.site
    // Keep v1 literal sites. Within other expressions number constructors
    // in invocation order, local to the producer and incoming occurrence.
    let derived:string|undefined
    if (!positions) {
      derived=site && this.ctx ?
        creation(this.ctx,{...site,path:[...site.path,...(literal??["native",++this.serial])]}) :
        this.namespace+ ++this.globalSerial
      this.b.string(derived)
    }
    this.locations.set(items,{path:[],derived,positions,contributors})
    Object.freeze(items)
    return items
  }
  private evaluate(c:Code,frames:Frames,literal?:number[]):Task {
    const task=this.instruction(c,frames,literal)
    return this.watch?.code===c ? this.watched(task,this.watch) : task
  }
  private *watched(task:Task,watch:Watch):Task {
    const value=yield task
    watch.report(value instanceof Visual?value.value:value instanceof Callable?"<function>":value,this.ctx,this.b.site)
    return value
  }
  private skipped(c:Code,arg:Code,reason:string) {
    const watch=this.watch!
    const at=watch.code.at
    if(at.doc===c.at.doc && at.span.from>=arg.at.span.from && at.span.to<=c.at.span.to)
      watch.report(undefined,this.ctx,this.b.site,reason)
  }
  private *instruction(c:Code,frames:Frames,literal?:number[]):Task {
    const {b}=this
    b.at=c.at
    b.work()
    const args=c.args
    switch(c.op) {
      case "literal": return c.value!
      case "style": return new Visual("style",c.style!)
      case "present": {
        const values:(Visual|Value)[]=[]
        for (const arg of args) {
          const v=yield this.evaluate(arg,frames)
          values.push(v instanceof Visual?v:this.data(v))
        }
        b.at=c.at
        return construct(b,c.name!,values)
      }
      case "context":
        b.work(c.path!.length)
        return this.refs[c.index!].read(this.ctx!)
      case "slot": {
        let value=frames[c.depth!][c.index!]
        if (value===undefined) blame(c.at,"CYCLE","Value used before initialization")
        for (const part of c.path!) {
          b.work()
          value=access(b,this.data(value),part)
        }
        return value
      }
      case "fn": case "builtin": return new Callable(c,frames)
      case "let": {
        b.allocate(1+args.length)
        const local:Data[]=[], inner=[...frames,local]
        for (let i=0;i<args.length-1;i++) local.push(yield this.evaluate(args[i],inner))
        return yield this.evaluate(args[args.length-1],inner)
      }
      case "if": {
        const condition=yield this.evaluate(args[0],frames)
        const branch=test(b,this.data(condition))?1:2
        if(this.watch) {
          const unused=args[3-branch]
          this.skipped(unused,unused,"if selected the "+(branch===1?"true":"false")+" arm")
        }
        return yield this.evaluate(args[branch],frames,literal && [...literal,branch+1])
      }
      case "and": case "or": case "coalesce":
        for (const arg of args) {
          const value=yield this.evaluate(arg,frames)
          const stop=c.op==="coalesce" ? value!==Missing && value!==null :
            test(b,this.data(value))===(c.op==="or")
          if (stop) {
            if(this.watch) {
              const next=args[args.indexOf(arg)+1]
              if(next) this.skipped(c,next,c.op+" stopped at a previous argument")
            }
            return c.op==="coalesce" ? value : c.op==="or"
          }
        }
        return c.op==="coalesce" ? Missing : c.op==="and"
      case "vector": case "map": {
        b.allocate(args.length)
        const values:Json[]=[]
        for (const arg of args) values.push(this.item(yield this.evaluate(arg,frames)))
        if (!c.keys) return this.vector(values,undefined,literal)
        const obj=Object.fromEntries(c.keys.map((k,i)=>[k,values[i]]))
        this.account(obj,values)
        this.locations.set(obj,null)
        return Object.freeze(obj)
      }
      case "call": {
        const fn=yield this.evaluate(args[0],frames)
        const values:Data[]=[]
        for (let i=1;i<args.length;i++) values.push(yield this.evaluate(args[i],frames))
        // Only a direct display of a record field gets its default. Expressions,
        // aggregate inputs, group keys and explicit conversions keep raw values.
        if(args[0].op==="builtin" && args[0].name==="js-display" && args[1]?.op==="context" &&
            args[1].name && this.ctx?.row && values[0]!==null && values[0]!==Missing){
          const style=this.displays.get(this.ctx.row.input.source)?.get(args[1].name)
          if(style){
            const value=values[0]
            let formatted:string
            if(style==="yesNo" && typeof value==="boolean") formatted=value?"Yes":"No"
            else if(style==="duration" && typeof value==="number" && Number.isSafeInteger(value) && value>=0)
              formatted=Math.floor(value/60)+"h "+String(value%60).padStart(2,"0")+"m"
            else if(style==="decimal" && typeof value==="number") formatted=value.toFixed(2)
            else if(style==="percent" && typeof value==="number" && Number.isFinite(value*100)) formatted=Number((value*100).toFixed(2))+"%"
            else return blame(c.at,"TYPE","Check the display style for ."+args[1].name)
            return checked(b,formatted)
          }
        }
        return yield this.invoke(fn,values,c.at)
      }
    }
  }
  private *invoke(fn:Data,args:Data[],loc:At):Task {
    const {b}=this
    b.at=loc
    b.work()
    if (!(fn instanceof Callable)) blame(loc,"TYPE","Expected a callable function")
    const {code}=fn
    const sig=code.signature!
    if (args.length<sig.min || args.length>sig.max) blame(loc,"ARITY","Incorrect number of arguments")
    if (code.op==="fn") {
      b.calls.push(loc)
      b.charge("frames",b.calls.length,true)
      b.allocate(1+args.length)
      const result=yield this.evaluate(code.args[0],[...fn.frames,args])
      b.calls.pop()
      b.at=loc
      return result
    }
    const op=code.name!
    if(op==="js-axis" && (args[0]===Missing || args[0]===null || Array.isArray(args[0]) && !args[0].length))
      b.options.emptyExpansion?.(String(args[1]),this.ctx?.row?.input.fields.title)
    if (!inspected.has(op)) {
      if (args.includes(Missing)) return Missing
      if (args.includes(null)) return null
    }
    for (const [i,value] of args.entries()) {
      const expected=sig.inputs[i]??sig.inputs[0]
      if (value instanceof Visual) blame(loc,"TYPE","Expected ordinary data")
      if (value instanceof Callable ? expected!=="function" && !(op==="fold" && i===1) :
        !compatible(expected,kind(value))) blame(loc,"TYPE",op+" expects "+expected)
      if (typeof value==="string") b.scan(value)
    }
    if (op==="source-info") return this.info.get(args[0] as string) ?? blame(loc,"SOURCE","Unavailable source descriptor")
    if (op==="source-files") {
      const aliases=b.options.fileGroups?.[args[0] as number]
      if (!Array.isArray(aliases)) blame(loc,"SOURCE","File selectors require a workspace with authorized sources")
      b.allocate(aliases.length)
      return this.vector([...aliases])
    }
    if (op==="sources") {
      const result:string[]=[]
      for (const [key,v] of this.info) {
        b.work()
        if (!args.length || v.adapter===args[0]) { b.allocate(1); result.push(key) }
      }
      return this.vector(result)
    }
    if (op==="date-on" || op==="date-before" || op==="date-after" || op==="date-timed-on"){
      const day=civil(b,"date",[args[1] as Value]) as string
      const input=this.item(args[0])
      // A range contributes its existing calendar slots. Never generate
      // extra occurrences here or lose the identity of a returned stamp.
      for(const event of Array.isArray(input)?input:[input]){
        b.work()
        const slots=typeof event==="string"?undefined:access(b,event,"slots")
        for(const stamp of Array.isArray(slots)?slots:[event]){
          b.work()
          const date=typeof stamp==="string"?stamp:access(b,stamp,"day")
          if(typeof date!=="string")continue
          b.scan(date)
          if(op==="date-timed-on"){
            if(date===day && typeof stamp!=="string" && typeof access(b,stamp,"time")==="string")return stamp
          }else if(op==="date-on"?date===day:op==="date-before"?date<day:date>day)return true
        }
      }
      return op==="date-timed-on"?Missing:false
    }
    if(op==="js-axis"){
      // Null and Missing already propagated. Keep array positions and bind
      // singletons at the field itself, even after another axis multiplies rows.
      const value=this.item(args[0]),key=args[1] as string
      if(Array.isArray(value))return value
      const fields=this.ctx?.row?.input.fields
      const source=fields && Object.hasOwn(fields,key) && fields[key]===value
      b.allocate(1)
      return this.vector([value],source?[{path:[key]}]:undefined)
    }
    if(op==="js-slice" && Array.isArray(args[0])){
      const xs=args[0],base=this.locations.get(xs)!
      const offset=(v:Data)=>{
        const n=integer(b,v as Value)
        return n<0?Math.max(0,xs.length+n):Math.min(n,xs.length)
      }
      const start=offset(args[1]),end=args.length>2?offset(args[2]):xs.length
      b.allocate(Math.max(0,end-start))
      const items=xs.slice(start,end)
      return this.vector(items,items.map((_,i)=>position(base,start+i)))
    }
    if (op==="extract") return this.vector(extract(b,args as Value[]))
    if (op==="split") {
      const [s,t]=args as string[]
      if (!t) blame(loc,"TYPE","Empty separator")
      const parts:string[]=[]
      let i=0
      for (;;) {
        b.work()
        b.allocate(1)
        const end=s.indexOf(t,i)
        const part=s.slice(i,end<0?s.length:end)
        b.string(part)
        parts.push(part)
        if (end<0) break
        i=end+t.length
      }
      return this.vector(parts)
    }
    if (op==="first") return access(b,args[0] as Value,0)
    if (op==="in?" || op==="rank") {
      const list=args[op==="rank"?0:1],x=args[op==="rank"?1:0]
      if (list===Missing || list===null) return list
      if (!Array.isArray(list)) blame(loc,"TYPE","Expected a vector")
      for (let i=0;i<list.length;i++) {
        b.work()
        const v=list[i]
        if (v!==null && typeof v==="object") blame(loc,"TYPE","Expected scalars")
        if (typeof v==="string") b.scan(v)
        if (v===x) return op==="rank" ? i : true
      }
      return op==="rank" ? list.length : false
    }
    if (sig.inputs[0]==="function" || ["take","reverse","join-lists"].includes(op))
      return yield this.sequence(op,args,loc)
    return checked(b,scalar(b,op,args as Value[]))
  }
  private *sequence(op:string,args:Data[],loc:At):Task {
    const {b}=this
    const out:Json[]=[],positions:Position[]=[],contributors:(Path|undefined)[]=[]
    const append=(xs:Json[],i:number)=>{
      b.work()
      b.allocate(1)
      const base=this.locations.get(xs)
      if (!base) blame(loc,"COLLECTION","Missing vector provenance")
      out.push(xs[i])
      positions.push(position(base,i))
    }
    const all=(xs:Json[])=>{ for (let i=0;i<xs.length;i++) append(xs,i) }
    const xs=args[args.length-1] as Json[]
    if (op==="join-lists") for (const v of args) all(v as Json[])
    else if (op==="reverse") for (let i=xs.length-1;i>=0;i--) append(xs,i)
    else if (op==="take") {
      const count=integer(b,args[0] as Value)
      if (!isIndex(count)) blame(loc,"TYPE","Expected a nonnegative count")
      for (let i=0;i<Math.min(count,xs.length);i++) append(xs,i)
    } else {
      const fn=args[0]
      if (!(fn instanceof Callable)) blame(loc,"TYPE","Expected callback")
      const n=op==="fold"?2:1, sig=fn.code.signature!
      if (n<sig.min || n>sig.max) blame(loc,"ARITY","Wrong callback arity")
      let acc=args[1]
      const keys:{i:number,key:Value}[]=[]
      let keyType:string|undefined
      for (let i=0;i<xs.length;i++) {
        b.work()
        const x=xs[i]
        const v=yield this.invoke(fn,op==="fold"?[acc,x]:[x],loc)
        b.at=loc
        if (op==="fold") {acc=v;continue}
        const value=this.data(v)
        if (op==="map") {
          b.allocate(1)
          const base=this.locations.get(xs)!
          const p=position(base,i)
          contributors.push(p.derived===undefined?p.path:p.contributor)
          out.push(this.item(value))
        } else if (op==="flat-map") {
          if (!Array.isArray(value)) blame(loc,"TYPE","flat-map requires a vector result")
          all(value)
        } else if (op==="sort-by") {
          if (value!==null && value!==Missing) {
            keyType??=typeof value
            if (keyType!==typeof value || keyType==="object") blame(loc,"SORT_TYPE","Expected like scalar keys")
          }
          b.allocate(1)
          keys.push({i,key:value})
        } else if (test(b,value)) {
          if (op==="filter") append(xs,i)
          if (op==="find") return x
          if (op==="any?") return true
        } else if (op==="all?") return false
      }
      if (op==="fold") return acc
      if (op==="find") return Missing
      if (op==="any?" || op==="all?") return op==="all?"
      if (op==="sort-by") {
        mergeSort(keys,(a,c)=>compare(b,a.key,c.key),b)
        for (const {i} of keys) append(xs,i)
      }
    }
    return op==="map" ? this.vector(out,undefined,undefined,contributors) : this.vector(out,positions)
  }
}
