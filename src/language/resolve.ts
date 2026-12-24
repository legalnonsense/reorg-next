import { Missing, type Expression, type Value, type Path, type Type } from "../model.js"
import { catalog, compatible, kind, type Kind, type Signature } from "./catalog.js"
import { identifier, readReorg, type Document, type Form, type Sequence } from "./reader.js"
import { blame, LanguageError, utf8, type At, type Source, type Libraries } from "./runtime.js"

export const reserved=new Set("record meta history route key total segment target missing if let fn and or coalesce".split(" "))
export const later=new Set(("library state defbranch style command prefer observe section mount each-branch when-branch "+
  "bind bind-heading keep-empty line span action row cell lines flex pad-left pad-right truncate").split(" "))

type Slot = { name:string, depth:number, index:number, type:Kind, signature?: Signature, at:At }
type Frame = { names: Map<string,Slot>, depth:number, next:number, parent?:Frame }
function lookup(frame:Frame,key:string): Slot|undefined {
  for (let f:Frame|undefined=frame;f;f=f.parent) {
    const slot=f.names.get(key)
    if (slot) return slot
  }
}
export type Code = {
  at:At, op:"literal"|"slot"|"builtin"|"context"|"fn"|"let"|"if"|"and"|"or"|"coalesce"|"call"|"map"|"vector",
  type:Kind, args:Code[], value?:Value, name?:string, depth?:number, index?:number, path?:Path,
  keys?:string[], signature?:Signature, expected?:Kind, formal?:Slot
}
type Param = { name:string, nullable:boolean }
type Definition = { slot:Slot, code?:Code, param?:Param, hoist:boolean }
export type Info = { module?:string, name:string, parameters:string[], signature:Signature, documentation:string, exported:boolean }
export type Block = { code:Code, refs: {get:Expression,code:Code}[], comparator?:Code }
export type Native = ["native",number,...Expression[]]
type RowReference=(word:string,f:Form)=>Expression|undefined

function at(source:Source,span:Form): At { return {...source,span} }
function name(source:Source,f:Form) {
  if (f.kind!=="symbol" || !identifier.test(f.value) || reserved.has(f.value))
    return blame(at(source,f),"NAME","Expected a non-reserved declaration name")
  return f.value
}
function declare(frame:Frame,source:Source,f:Form,type:Kind):Slot {
  const key=name(source,f)
  if (frame.names.get(key)?.depth===frame.depth) blame(at(source,f),"DUPLICATE","Duplicate declaration "+key)
  const slot={name:key,index:frame.next++,depth:frame.depth,type,at:at(source,f)}
  frame.names.set(key,slot)
  return slot
}
function child(parent:Frame):Frame {
  return {names:new Map(),parent,depth:parent.depth+1,next:0}
}
function requireType(term:Code,expected:Kind) {
  if (!compatible(expected,term.type)) blame(term.at,"TYPE","Expected "+expected+", got "+term.type)
  // Direct uses constrain lexical formals. Keep unknown, guarded values
  // dynamic and bind the resulting signature at each call site.
  const formal=term.formal
  if (formal && expected!=="any") {
    if (!compatible(expected,formal.type)) blame(term.at,"TYPE","Incompatible uses of "+formal.name)
    if (formal.type==="any" || formal.type==="scalar") formal.type=expected
  }
  term.expected=expected
  if (term.op==="if" || term.op==="coalesce" || term.op==="let") {
    const start=term.op==="if" ? 1 : term.op==="let" ? term.args.length-1 : 0
    for (const item of term.args.slice(start)) requireType(item,expected)
  }
}
function checkArity(loc:At,n:number,min:number,max=min) {
  if (n<min || n>max) blame(loc,"ARITY","Expected "+min+(max===Infinity ? " or more" : max===min ? "" : " to "+max)+" arguments")
}
function signature(n:number):Signature {
  return {min:n,max:n,inputs:Array(n).fill("any"),result:"any"}
}
function common(args:Code[]):Kind {
  return args.every(a=>a.type===args[0].type) ? args[0].type : "any"
}
function direct(f:Form): string | undefined {
  return f.kind==="list" && f.items[0]?.kind==="symbol" ? f.items[0].value : undefined
}
function namedList(source:Source,f:Form): Sequence {
  if (f.kind!=="list" || !direct(f)) return blame(at(source,f),"FORM","Expected a declaration")
  return f
}
function unsupported(loc:At,op:string):never {
  return blame(loc,"UNSUPPORTED",op+" is not supported in Stage 3D.2","Use plain text and static branches.")
}
const params = new Map<string,Type>([["Int","number"],["Number","number"],["Bool","boolean"],
  ["String","string"],["Date","string"],["Time","string"],["Strings","array"],["Sources","array"]])

export class Resolver {
  private modules=new Map<string,Map<string,Slot>>()
  private visiting=new Set<string>()
  private globals:Frame={names:new Map(),depth:0,next:0}
  readonly definitions:Definition[]=[]
  readonly blocks:Block[]=[]
  readonly descriptions:Info[]=[]
  readonly revisions=new Map<string,string>()
  readonly source:Source
  readonly body:Form[]
  readonly usage={documents:0,sourceBytes:0,tokens:0}
  constructor(doc:Document,readonly options:Libraries) {
    this.source={doc}
    this.count(this.source)
    const root=namedList(this.source,doc.forms[0])
    const index=root.items.findIndex(f=>direct(f)==="from")
    this.body=root.items.slice(index<0 ? root.items.length : index)
    this.module(this.source,root.items.slice(2,index<0 ? undefined : index))
  }
  private count(source:Source) {
    const u=this.usage
    u.documents++
    u.sourceBytes+=utf8(source.doc.text)
    u.tokens+=source.doc.tokens.length
    if (u.documents>32 || u.sourceBytes>4*1024*1024 || u.tokens>250000)
      blame({...source,span:{from:0,to:1}},"LIMIT","Source graph too large")
  }
  private load(id:string,loc:At) {
    const found=this.modules.get(id)
    if (found) return found
    if (this.visiting.has(id)) blame(loc,"CYCLE","Cyclic import of "+id)
    const {libraries,pins}=this.options
    if (!libraries || !Object.hasOwn(libraries,id)) blame(loc,"IMPORT","Library is not allowlisted: "+id)
    const {text,revision}=libraries[id]
    if (!revision || pins && (!Object.hasOwn(pins,id) || pins[id]!==revision))
      blame(loc,"REVISION","Missing or stale library pin: "+id)
    this.visiting.add(id)
    const doc=readReorg(text)
    if (doc.diagnostics.length) throw new LanguageError({...doc.diagnostics[0],module:id})
    const source={doc,module:id}
    this.count(source)
    const root=namedList(source,doc.forms[0])
    if (direct(root)!=="library" || !root.items[1] || name(source,root.items[1])!==id ||
        !root.items[2] || direct(root.items[2])!=="export") blame(at(source,root),"IMPORT","Invalid library name or export list")
    const exports=namedList(source,root.items[2])
    checkArity(at(source,exports),exports.items.length-1,1,Infinity)
    const result=this.module(source,root.items.slice(3),exports.items.slice(1))
    this.modules.set(id,result)
    this.revisions.set(id,revision)
    this.visiting.delete(id)
    return result
  }
  private module(source:Source,forms:Form[],exports:Form[]=[]) {
    const frame:Frame=source.module ? {names:new Map(),depth:0,next:0} : this.globals
    const declarations=forms.map(f=>namedList(source,f))
    const aliases=new Set<string>()
    // Imports initialize in dependency order. Each module owns disjoint
    // global slots even when its private names coincide with the caller's.
    for (const f of declarations) {
      const op=direct(f)!
      if (later.has(op)) unsupported(at(source,f.items[0]),op)
      if (op!=="use") continue
      checkArity(at(source,f),f.items.length-1,3)
      const [,key,as,local]=f.items
      if (as.kind!=="symbol" || as.value!=="as") blame(at(source,as),"IMPORT","Expected as")
      const alias=name(source,local)
      if (aliases.has(alias)) blame(at(source,local),"DUPLICATE","Repeated import alias")
      aliases.add(alias)
      try {
        for (const [k,v] of this.load(name(source,key),at(source,key))) frame.names.set(alias+"/"+k,v)
      } catch(e) {
        if (e instanceof LanguageError) (e.diagnostic.calls??=[]).push({module:source.module,from:f.from,to:f.to})
        throw e
      }
    }
    const own=new Map<string,Slot>()
    for (const f of declarations) {
      const op=direct(f)!
      if (op==="use") continue
      if (op!=="defn" && op!=="def" && (op!=="param" || source.module))
        blame(at(source,f.items[0]),"SOURCE","Invalid declaration before from: "+op)
      checkArity(at(source,f),f.items.length-1,op==="defn"?3:2,op==="defn"?4:op==="param"?3:2)
      const n=name(source,f.items[1])
      if (aliases.has(n) || own.has(n)) blame(at(source,f.items[1]),"DUPLICATE","Duplicate name "+n)
      const slot:Slot={at:at(source,f.items[1]),name:n,index:this.globals.next++,depth:0,type:"any"}
      own.set(n,slot)
      if (op==="defn") {
        const args=f.items[2]
        if (args.kind!=="vector") blame(at(source,args),"FORM","Expected function parameters")
        slot.type="function"
        slot.signature=signature(args.items.length)
        frame.names.set(n,slot)
      }
    }
    const exposed=new Map<string,Slot>()
    for (const f of exports) {
      const key=name(source,f)
      if (!own.has(key) || exposed.has(key)) blame(at(source,f),"EXPORT","Unknown or repeated export "+key)
      exposed.set(key,own.get(key)!)
    }
    const defaults:Frame={...frame,names:new Map([...frame.names].filter(([k])=>k.includes("/")))}
    for (const f of declarations) {
      const op=direct(f)!
      if (op==="use") continue
      const [,key,spec,extra,last]=f.items
      const slot=own.get(name(source,key))!
      const def:Definition={slot,hoist:op==="defn"}
      if (op==="defn") {
        if (last && (extra.kind!=="literal" || typeof extra.value!=="string"))
          blame(at(source,extra),"FORM","Expected documentation string")
        def.code=this.lambda(source,frame,f,spec,last??extra,[])
        Object.assign(slot.signature!,def.code.signature)
        this.descriptions.push({name:slot.name,module:source.module,parameters:def.code.keys!,signature:slot.signature!,
          documentation:last && extra.kind==="literal" ? String(extra.value) : "",exported:exposed.has(slot.name)})
      } else if (op==="param") {
        const nullable=direct(spec)==="Nullable" && spec.kind==="list" && spec.items.length===2
        const type=nullable && spec.kind==="list" ? spec.items[1] : spec
        if (type.kind!=="symbol" || !params.has(type.value)) blame(at(source,spec),"TYPE","Invalid parameter type")
        def.param={name:type.value,nullable}
        slot.type=params.get(type.value)!
        if (extra) {
          def.code=this.term(source,defaults,extra,[])
          requireType(def.code,slot.type)
        }
        defaults.names.set(slot.name,slot)
      } else {
        def.code=this.term(source,frame,spec,[])
        slot.type=def.code.type
        slot.signature=def.code.signature
      }
      this.definitions.push(def)
      frame.names.set(slot.name,slot)
    }
    return exposed
  }
  has(key:string) { return this.globals.names.has(key) }
  block(form:Form,ref?:RowReference,comparator?:Form):Native {
    const refs:Block["refs"]=[]
    const code=this.term(this.source,this.globals,form,refs,ref)
    const block:Block={code,refs}
    if (comparator) {
      block.comparator=this.term(this.source,this.globals,comparator,[])
      this.callback(block.comparator,2)
    }
    return ["native",this.blocks.push(block)-1,...refs.map(r=>r.get)]
  }
  private callback(c:Code,n:number) {
    requireType(c,"function")
    if (c.signature) checkArity(c.at,n,c.signature.min,c.signature.max)
  }
  private lambda(src:Source,parent:Frame,form:Form,names:Form,body:Form,refs:Block["refs"],ref?:RowReference):Code {
    if (names.kind!=="vector") blame(at(src,names),"FORM","Expected parameter names")
    const frame=child(parent)
    const slots=names.items.map(n=>declare(frame,src,n,"any"))
    const keys=slots.map(s=>s.name)
    const code=this.term(src,frame,body,refs,ref)
    return {at:at(src,form),op:"fn",type:"function",args:[code],keys,signature:{...signature(keys.length),inputs:slots.map(s=>s.type),result:code.type}}
  }
  private term(src:Source,frame:Frame,f:Form,refs:Block["refs"],ref?:RowReference,call=false):Code {
    const loc=at(src,f)
    const build=(op:Code["op"],type:Kind,args:Code[]=[]):Code=>({at:loc,op,type,args})
    const sub=(v:Form)=>this.term(src,frame,v,refs,ref)
    if (f.kind==="literal") return {...build("literal",kind(f.value)),value:f.value}
    if (f.kind==="symbol") {
      if (f.value==="missing") return {...build("literal","any"),value:Missing}
      const [head,...parts]=f.value.split(".")
      const path=parts.map(k=>/^\d/.test(k) ? Number(k) : k)
      const slot=lookup(frame,head)
      if (slot) return {...build("slot",parts.length?"any":slot.type),index:slot.index,
        depth:slot.depth,path,signature:parts.length?undefined:slot.signature,
        formal:slot.depth && !parts.length && slot.type==="any" ? slot : undefined}
      const spec=catalog.get(head)
      if (!parts.length && spec && (call || !ref)) return {...build("builtin","function"),name:head,signature:spec}
      if (call) {
        if (later.has(head)) unsupported(loc,head)
        blame(loc,"UNKNOWN","Unknown function "+f.value)
      }
      if (ref) {
        const get=ref(f.value,f)
        if (!get) return {...build("builtin","function"),name:head,signature:spec}
        const code={...build("context","any"),index:refs.length,path}
        refs.push({get,code})
        return code
      }
      return blame(loc,"SCOPE","Unavailable name "+f.value)
    }
    if (f.kind==="vector") return build("vector","array",f.items.map(sub))
    if (f.kind==="map") {
      const keys=new Set<string>(),args:Code[]=[]
      for (let i=0;i<f.items.length;i+=2) {
        const k=f.items[i]
        if (k.kind!=="literal" || typeof k.value!=="string" || !f.items[i+1]) blame(at(src,k),"MAP","Expected key/value pairs")
        if (keys.has(k.value)) blame(at(src,k),"DUPLICATE","Repeated key")
        keys.add(k.value)
        args.push(sub(f.items[i+1]))
      }
      return {...build("map","object",args),keys:[...keys]}
    }
    const [head,...raw]=f.items, op=direct(f)
    if (!head) blame(loc,"FORM","Expected a function")
    if (op==="fn" || op==="let") {
      checkArity(loc,raw.length,2)
      const [names,body]=raw
      if (op==="fn") return this.lambda(src,frame,f,names,body,refs,ref)
      if (names.kind!=="vector" || !names.items.length || names.items.length%2) blame(loc,"FORM","Expected let pairs")
      const inner=child(frame), args:Code[]=[]
      for (let i=0;i<names.items.length;i+=2) {
        const value=this.term(src,inner,names.items[i+1],refs,ref)
        args.push(value)
        declare(inner,src,names.items[i],value.type).signature=value.signature
      }
      const result=this.term(src,inner,body,refs,ref)
      return build("let",result.type,[...args,result])
    }
    if (op==="if" || op==="and" || op==="or" || op==="coalesce") {
      checkArity(loc,raw.length,op==="if"?3:1,op==="if"?3:Infinity)
      const args=raw.map(sub)
      if (op==="if") requireType(args[0],"boolean")
      if (op==="and" || op==="or") args.forEach(c=>requireType(c,"boolean"))
      return build(op,op==="if"?common(args.slice(1)):op==="coalesce"?common(args):"boolean",args)
    }
    const fn=this.term(src,frame,head,refs,ref,true)
    requireType(fn,"function")
    const sig=fn.signature
    if (sig) checkArity(loc,raw.length,sig.min,sig.max)
    const args=raw.map(sub)
    if (sig) args.forEach((c,i)=>requireType(c,sig.inputs[i]??sig.inputs[0]??"any"))
    if (fn.op==="builtin" && sig?.inputs[0]==="function") {
      const cb=args[0], list=args[args.length-1]
      this.callback(cb,op==="fold"?2:1)
      if (cb.signature) {
        const expected=op==="flat-map" ? "array" : op==="sort-by" ? "scalar" :
          op==="map" || op==="fold" ? "any" : "boolean"
        if (!compatible(expected,cb.signature.result)) blame(cb.at,"TYPE","Expected callback returning "+expected)
        const itemType=cb.signature.inputs[op==="fold"?1:0]
        if (list.op==="vector") for (const item of list.args) requireType(item,itemType)
      }
    }
    return build("call",sig?.result??"any",[fn,...args])
  }
}
export function validate(code:Code,type:Kind) { requireType(code,type) }
