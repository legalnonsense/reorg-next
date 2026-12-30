import { Missing, type Expression, type Value, type Path, type Type } from "../model.js"
import { catalog, compatible, kind, type Kind, type Signature } from "./catalog.js"
import { constructors, styles, parseStyle } from "./display.js"
import type { Style } from "../presentation.js"
import { identifier, readReorg, type Document, type Form, type Sequence } from "./reader.js"
import { blame, LanguageError, utf8, type At, type Source, type Libraries } from "./runtime.js"

export const reserved=new Set("record meta history route key total segment target missing if let fn and or coalesce".split(" "))
export const later=new Set("library defbranch mount each-branch when-branch".split(" "))

type Slot = { name:string, depth:number, index:number, type:Kind, signature?: Signature, at:At }
type Frame = { names: Map<string,Slot>, depth:number, next:number, parent?:Frame }
function lookup(frame:Frame,key:string): Slot|undefined {
  for (let f:Frame|undefined=frame;f;f=f.parent) {
    const slot=f.names.get(key)
    if (slot) return slot
  }
}
export type Code = {
  at:At, op:"present"|"style"|"literal"|"slot"|"builtin"|"context"|"fn"|"let"|"if"|"and"|"or"|"coalesce"|"call"|"map"|"vector",
  type:Kind, style?:Style, args:Code[], value?:Value, name?:string, depth?:number, index?:number, path?:Path,
  keys?:string[], signature?:Signature, expected?:Kind, formal?:Slot
}
type Param = { name:string, nullable:boolean, fileGroup?:number }
type Definition = { slot:Slot, code?:Code, param?:Param, state?:boolean, hoist:boolean }
export type Command = { name:string, label:string, at:At & {span:Sequence}, guard?:Code, writes:{name:string,state:boolean,code:Code}[] }
export type Shortcut = { key:string, command:string, headingOnly:boolean, at:At }
export function label(loc:At,form:Form) {
  if (form.kind!=="literal" || typeof form.value!=="string" || !form.value.trim())
    blame({...loc,span:form},"LABEL","Expected nonempty label")
  return form.value
}
export function shortcut(loc:At,form:Form) {
  const key=label(loc,form)
  if (!/^(?:Ctrl\+)?(?:Alt\+)?(?:Shift\+)?(?:Meta\+)?(?:[^\s\p{C}]|Enter|Escape|Tab|Space|Backspace|Delete|Home|End|PageUp|PageDown|Arrow(?:Up|Down|Left|Right)|F(?:[1-9]|1[0-2]))$/u.test(key))
    blame(loc,"BINDING","Expected a single normalized key chord")
  return key
}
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
// These positions accept a union of kinds. Check each return arm, without
// forcing a polymorphic formatter or width argument to one member of it.
export function displayType(c:Code,position:"inline"|"block"|"width") {
  if (c.op==="if" || c.op==="coalesce" || c.op==="let") {
    const start=c.op==="if"?1:c.op==="let"?c.args.length-1:0
    for (const branch of c.args.slice(start)) displayType(branch,position)
    return
  }
  if (c.type==="any" || c.type==="scalar") return
  const valid=position==="width" ? c.type==="number" || c.type==="flex" :
    c.type==="string" || c.type==="inline" || position==="block" && c.type==="block"
  if (!valid) blame(c.at,"TYPE","Invalid "+position+" value of type "+c.type)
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
  return blame(loc,"UNSUPPORTED",op+" is not supported in Stage 3D.3","Use static branches.")
}
const params = new Map<string,Type>([["Int","number"],["Number","number"],["Bool","boolean"],
  ["String","string"],["Date","string"],["Time","string"],["Strings","array"],["Sources","array"]])

export class Resolver {
  private modules=new Map<string,Map<string,Slot>>()
  private visiting=new Set<string>()
  private globals:Frame={names:new Map(),depth:0,next:0}
  readonly commands=new Map<string,Command>()
  readonly hints:At[]=[]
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
    this.module(this.source,root.items.slice(2,index<0 ? undefined : index).filter(f=>direct(f)!=="field"))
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
    const hints=new Set<string>()
    for (const f of declarations) {
      const op=direct(f)!
      if (op==="use") continue
      if (!source.module && (op==="prefer" || op==="observe")) {
        const expected=op==="prefer"?"side":"capture", arg=f.items[1]
        if (hints.has(op) || f.items.length!==2 || arg.kind!=="symbol" || arg.value!==expected)
          blame(at(source,f),"HINT","Expected one ("+op+" "+expected+")")
        hints.add(op)
        this.hints.push(at(source,f))
        continue
      }
      if (!["defn","def","style"].includes(op) && (source.module || !["param","state","command"].includes(op)))
        blame(at(source,f.items[0]),"SOURCE","Invalid declaration before from: "+op)
      const min=op==="style"?1:op==="param" || op==="def"?2:3
      checkArity(at(source,f),f.items.length-1,min,op==="defn"?4:op==="param"?3:
        op==="style" || op==="command"?Infinity:min)
      const n=name(source,f.items[1])
      if (aliases.has(n) || own.has(n) || !source.module && this.commands.has(n))
        blame(at(source,f.items[1]),"DUPLICATE","Duplicate name "+n)
      if (op==="command") {
        this.commands.set(n,{name:n,label:label(at(source,f),f.items[2]),at:{...source,span:f},writes:[]})
        continue
      }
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
    const exportNames=new Map<Slot,string[]>()
    for (const f of exports) {
      const alias=f.kind==="list" && direct(f)==="as" ? f.items : undefined
      const key=name(source,alias?.[1]??f)
      const out=alias?name(source,alias[2]):key
      if (!own.has(key) || exposed.has(out)) blame(at(source,f),"EXPORT","Unknown or repeated export "+out)
      const slot=own.get(key)!
      exposed.set(out,slot)
      if(!exportNames.has(slot)) exportNames.set(slot,[])
      exportNames.get(slot)!.push(out)
    }
    const defaults:Frame={...frame,names:new Map([...frame.names].filter(([k])=>k.includes("/")))}
    for (const f of declarations) {
      const op=direct(f)!
      if (["use","command","prefer","observe"].includes(op)) continue
      const [,key,spec,extra,last]=f.items
      const slot=own.get(name(source,key))!
      const def:Definition={slot,hoist:op==="defn"}
      if (op==="defn") {
        if (last && (extra.kind!=="literal" || typeof extra.value!=="string"))
          blame(at(source,extra),"FORM","Expected documentation string")
        def.code=this.lambda(source,frame,f,spec,last??extra,[])
        Object.assign(slot.signature!,def.code.signature)
        const names=exportNames.get(slot)
        for(const name of names??[slot.name]) {
          this.descriptions.push({name,module:source.module,parameters:def.code.keys!,signature:slot.signature!,
            documentation:last && extra.kind==="literal" ? String(extra.value) : "",exported:!!names})
        }
      } else if (op==="style") {
        slot.type="style"
        def.code={at:slot.at,op:"style",type:"style",args:[],style:parseStyle(slot.at,f.items.slice(2))}
      } else if (op==="param" || op==="state") {
        def.state=op==="state"
        const nullable=direct(spec)==="Nullable" && spec.kind==="list" && spec.items.length===2
        const type=nullable && spec.kind==="list" ? spec.items[1] : spec
        if (type.kind!=="symbol" || !params.has(type.value)) blame(at(source,spec),"TYPE","Invalid parameter type")
        def.param={name:type.value,nullable}
        if(type.value==="Sources" && extra?.kind==="list" && direct(extra)==="source-files"){
          const index=extra.items[1]
          if(index?.kind==="literal" && typeof index.value==="number")def.param.fileGroup=index.value
        }
        slot.type=params.get(type.value)!
        if (extra) {
          def.code=this.term(source,def.state?frame:defaults,extra,[])
          requireType(def.code,slot.type)
        }
        if (!def.state) defaults.names.set(slot.name,slot)
      } else {
        def.code=this.term(source,frame,spec,[])
        slot.type=def.code.type
        slot.signature=def.code.signature
      }
      this.definitions.push(def)
      frame.names.set(slot.name,slot)
    }
    if (!source.module) {
      const targets=new Map(this.definitions.filter(d=>d.param).map(d=>[d.slot.name,d]))
      for (const cmd of this.commands.values()) {
        const body=child(frame)
        body.names.set("target",{name:"target",type:"object",depth:1,index:0,at:cmd.at})
        const written=new Set<string>()
        for (const expr of cmd.at.span.items.slice(3)) {
          const clause=namedList(source,expr)
          const [,key,value]=clause.items
          if (direct(expr)==="when" && !cmd.guard && !written.size) {
            checkArity(at(source,expr),clause.items.length-1,1)
            cmd.guard=this.term(source,body,key,[])
            requireType(cmd.guard,"boolean")
            continue
          }
          if (direct(expr)!=="set") blame(at(source,expr),"COMMAND","Expected an assignment")
          checkArity(at(source,expr),clause.items.length-1,2)
          const id=name(source,key), target=targets.get(id)
          if (!target) blame(at(source,key),"COMMAND","Unknown assignment target "+id)
          if (written.has(id)) blame(at(source,key),"DUPLICATE","Duplicate assignment "+id)
          written.add(id)
          const code=this.term(source,body,value,[])
          requireType(code,target.slot.type)
          cmd.writes.push({name:id,state:!!target.state,code})
        }
        if (!written.size) blame(cmd.at,"COMMAND","Expected an assignment")
      }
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
      const style=styles.get(f.value)
      if (style && (!ref || !ref(f.value,f))) return {...build("style","style"),style}
      const spec=catalog.get(head)
      if (!parts.length && spec && (call || !ref)) return {...build("builtin","function"),name:head,signature:spec}
      if (call) {
        if (later.has(head)) unsupported(loc,head)
        blame(loc,"UNKNOWN","Unknown function "+f.value)
      }
      if (ref) {
        const get=ref(f.value,f)
        if (!get) return {...build("builtin","function"),name:head,signature:spec}
        const code={...build("context","any"),index:refs.length,path,
          name:(!head || head==="record") && path.length===1?parts[0]:undefined}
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
    if (op && constructors.has(op) && !lookup(frame,op)) {
      const [type,min,max]=constructors.get(op)!
      checkArity(loc,raw.length,min,max)
      const literal=(arg:Form,value:string):Code=>({...build("literal","string"),value,at:at(src,arg)})
      if (op==="action") {
        const id=name(src,raw[0])
        if (src.module || !this.commands.has(id)) blame(at(src,raw[0]),"COMMAND","Unknown command "+id)
        return {...build("present",type,[literal(raw[0],id),literal(raw[1],label(loc,raw[1]))]),name:op}
      }
      const args=raw.map((arg,i)=>{
        if (op==="cell" && (i===1 || i===2)) {
          const choices=i===1 ? ["left","center","right"] : ["clip","wrap","ellipsis"]
          if (arg.kind!=="symbol" || !choices.includes(arg.value))
            blame(at(src,arg),"CELL","Expected "+choices.join(", "))
          return literal(arg,arg.value)
        }
        const term=sub(arg)
        if (op==="span" && i===0) requireType(term,"style")
        else if (op==="row") requireType(term,"cell")
        else if (op==="flex" || op==="cell" && i===0) {
          if (op==="cell") displayType(term,"width")
          else requireType(term,"number")
          if (arg.kind==="literal" && (typeof arg.value!=="number" || !Number.isSafeInteger(arg.value) ||
              arg.value<(i===1?0:1) || arg.value>262144)) blame(term.at,"WIDTH","Invalid width")
        } else displayType(term,op==="lines"?"block":"inline")
        return term
      })
      return {...build("present",type,args),name:op}
    }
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
    if (op==="js-display") {
      const [value]=args
      if(value.type==="inline" || value.type==="block")return value
    }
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
