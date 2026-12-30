import type { Expression } from "acorn"
import {inferredType,inputType} from "./script-inputs.js"
import { styles } from "./display.js"
import { displayExpression,readFormat } from "./script-format.js"
import { JS, parseJS, problem, skipTrivia, word } from "./javascript.js"
import { readPlan, issue, type Document, type FileSelector, type Form, type Span } from "./reader.js"

export type ScriptClause=Span & {kind:string,value:number,end:number,bare?:boolean,children?:ScriptClause[]}
const quote=(s:string)=>JSON.stringify(s)
const symbol=(s:string)=>"v-"+s.replace(/[^a-zA-Z0-9_]+/g,"-").slice(0,80)
type Chunk={at:ScriptClause,code:string}

// The structural reader consumes one expression at a time. Only the
// author-written ranges are exposed to the editor and visual controls.
export function scriptDocument(doc:Document) {
  const {text}=doc
  let i=0,serial=0,clauses=0,generated=0
  const skip=()=>{i=skipTrivia(text,i)}
  const namedStyles=new Set(styles.keys())
  function take(s:string){
    const before=i
    skip()
    if(!text.startsWith(s,i) || /^\w/.test(s)&&/\w/.test(text[i+s.length]??"")){i=before;return false}
    i+=s.length
    return true
  }
  function need(s:string){if(!take(s))problem(i,"Expected "+s)}
  function name(){
    skip()
    const re=/[a-zA-Z_]\w*/y
    re.lastIndex=i
    const s=re.exec(text)?.[0]??problem(i,"Expected a name")
    i+=s.length
    return word(s,i-s.length)
  }
  function parse(){
    skip()
    const {ast,end}=parseJS(text,i)
    i=end
    return ast
  }
  function title(){
    skip()
    if(text[i]!=='"' && text[i]!=="'")return name()
    const n=parse()
    if(n.type!=="Literal" || typeof n.value!=="string")problem(n.start,"Expected a title")
    return n.value
  }
  const fresh=()=> "__re"+ ++serial
  const imports=new Set<string>()
  const types=new Map<string,string>()
  const inputs=new Map<string,string>()
  const functions=new Set<string>()
  // Preserve ranges of nested expressions for diagnostics and the inspector.
  // Keep each clause separate, including repeated expressions on different rows.
  const positions=new Map<ScriptClause,Map<string,Span[]>>()
  const defs:Chunk[]=[]
  const exports:string[]=[]
  let library=false
  function externalName(){
    const value=title()
    if(!/^[A-Za-z_][A-Za-z0-9_-]*[?!]?$/.test(value))problem(i,"Invalid name")
    return value
  }
  function reference(){
    const id=name()
    if(!imports.has(id))return id
    if(take("."))return id+"/"+name()
    need("[")
    const key=externalName()
    need("]")
    return id+"/"+key
  }
  function emit(at:ScriptClause,code:string){
    generated+=code.length
    if(generated>1<<20)problem(at.from,"Compiled template too large")
    return {at,code}
  }
  // Only literal selectors cross the host boundary. Expressions still
  // evaluate to source aliases and never supply filesystem paths.
  function files(){
    const group:FileSelector[]=[]
    do {
      const adapter=name()
      if(adapter!=="org" && adapter!=="json" && adapter!=="files" && adapter!=="collection")problem(i,"Expected org(...), json(...), files(...) or collection(...)")
      need("(")
      do {
        const value=parse()
        if(value.type!=="Literal" || typeof value.value!=="string" || !value.value || value.value.includes("\0"))
          problem(value.start,"Expected a nonempty literal file path")
        group.push({adapter,pattern:value.value})
      }while(take(","))
      need(")")
    }while(take(","))
    const index=(doc.fileGroups??=[]).push(group)-1
    return "(source-files "+index+")"
  }
  function collection(at:ScriptClause){
    const id=name()
    if(id==="org" || id==="all")problem(at.from,"Choose a collection name other than org or all")
    need("=")
    defs.push(emit(at,"(param "+id+" Sources "+files()+")"))
    types.set(id,"Sources")
  }
  const root:ScriptClause={from:0,to:text.length,kind:"view",value:0,end:0,children:[]}
  let source:Chunk|undefined
  type Group={at:ScriptClause,key:Expression,alias?:string}
  function block(depth:number,outer:Map<string,string>,nodes:ScriptClause[],section=false,header?:Group):Chunk[]{
    if(depth>64)problem(i,"Too many nested groups")
    const body:Chunk[]=[],children:Chunk[]=[],axes=new Map(outer)
    let partition=false
    const totals=new Map<string,string>()
    const translator=(at:ScriptClause,aggregate=false):JS=>new JS({
      locate:(code,n)=>{
        if(!positions.has(at))positions.set(at,new Map())
        const entries=positions.get(at)!
        if(!entries.has(code))entries.set(code,[])
        entries.get(code)!.push({from:n.start,to:n.end})
      },
      aggregate:!aggregate?undefined:(op,args,start)=>{
        if(functions.has(op)){
          const js=translator(at)
          return "("+[op,...args.map(n=>js.expr(n))].join(" ")+")"
        }
        const amount=op==="sum"?args.at(-1):undefined
        const explicit=args.length-(op==="sum"?1:0)
        if(explicit<0 || explicit>1)problem(start,"Use count(), count(records), sum(value) or sum(rows, value)")
        const js=translator(at)
        const unit=explicit?js.expr(args[0]):"records"
        const code="("+op+" "+unit+(amount?" "+js.expr(amount):"")+")"
        if(!totals.has(code)){
          const id=fresh()
          body.push(emit(at,"(measure "+id+" "+code+")"))
          totals.set(code,id)
        }
        return "total."+totals.get(code)
      },
      imports,
      axis:(k)=>{
        if(!axes.has(k)){
          const id=fresh()
          body.push(emit(at,"(expand "+id+" (js-axis ."+k+" "+quote(k)+"))"))
          axes.set(k,id)
        }
        return axes.get(k)!
      },
      style:pairs=>{
        const id=fresh()
        defs.push(emit(at,"(style "+id+" "+pairs+")"))
        return id
      }
    })
    function group({at,key:n,alias}:Group){
      partition=true
      if(n.type==="MemberExpression" && n.object.type==="Identifier" && n.object.name==="__reRecord.!" &&
         !n.computed && n.property.type==="Identifier"){
        const key=word(n.property.name,n.start)
        body.push(emit(at,"(drill "+fresh()+" "+(alias??fresh())+" ."+key+")"))
      }else{
        const value=translator(at).expr(n)
        body.push(emit(at,"(group "+(alias??fresh())+" "+value+")"))
      }
    }
    // A block key belongs to the child. Its implicit expansions must stay
    // local, and a replacement source starts with fresh bindings.
    if(header){
      const start=i
      if(take("from"))axes.clear()
      i=start
      group(header)
    }
    const prefix=body.length
    while(!header?.at.bare && !take("}")){
      skip()
      if(++clauses>4096)problem(i,"Too many clauses")
      const from=i
      const exported=library && take("export")
      if(exported && take("{")){
        do {
          const local=name()
          exports.push(take("as")?"(as "+local+" "+externalName()+")":local)
        }while(take(","))
        need("}")
        take(";")
        continue
      }
      skip()
      const keyword=i,kind=name()
      if(library && !["function","const","use","style"].includes(kind))problem(from,"Expected a library declaration")
      if(exported){
        if(kind==="use")problem(from,"Only local declarations can be exported")
        const pos=i
        exports.push(name())
        i=pos
      }
      skip()
      const at:ScriptClause={from,kind,value:i,end:i,to:i}
      nodes.push(at)
      const add=(code:string)=>body.push(emit(at,code))
      const define=(code:string)=>{
        if(depth!==1)problem(from,"Declare "+kind+" at view level")
        defs.push(emit(at,code))
      }
      const groupSort=kind==="sort" && !types.has("groups") && !functions.has("groups") && take("groups")
      if(groupSort){skip();at.kind="order";at.value=i}
      const js=translator(at,kind==="heading" || kind==="order" || groupSort)
      const expr=()=>js.expr(parse())
      function selection(){
        skip()
        const start=i
        if(take("org") || take("json") || take("files") || take("collection")){
          skip()
          const call=text[i]==="("
          i=start
          if(call)return files()
        }
        return take("org")?'(sources "org")':take("all")?"(sources)":expr()
      }
      switch(kind){
        case "section":case "branch":{
          const label=kind==="section"?displayExpression(parse(),js):""
          const id=kind==="section" && take("as")?externalName():fresh()
          at.end=i
          need("{")
          const nested=block(depth+1,axes,at.children=[],kind==="section")
          children.push(emit(at,kind==="branch"?"(branch":"(section "+id+" "+label),...nested,emit(at,")"))
          break
        }
        case "from":
          if(depth===1){
            if(source)problem(from,"Use one from clause at the view root")
            source=emit(at,"(from "+selection()+")")
          }else{
            if(body.length!==prefix || children.length)problem(from,"Put from first in this group")
            if(!header)axes.clear()
            add("(from "+selection()+")")
          }
          break
        case "sources":
          if(depth!==1)problem(from,"Declare sources at view level")
          collection(at)
          break
        case "use":{
          const module=title()
          if(!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(module))problem(from,"Expected a library name")
          need("as")
          const alias=name()
          imports.add(alias)
          define("(use "+module+" as "+alias+")")
          break
        }
        case "style":{
          const id=name()
          namedStyles.add(id)
          need("=")
          const obj=parse()
          if(obj.type!=="ObjectExpression")problem(obj.start,"Expected style options")
          const pairs=obj.properties.map(p=>{
            if(p.type!=="Property" || p.computed || p.key.type!=="Identifier" || p.value.type!=="Literal")
              problem(p.start,"Expected a style name and a literal value")
            const value=String(p.value.value)
            if(!/^[a-zA-Z0-9_.-]+$/.test(value))problem(p.start,"Invalid style value")
            return ":"+word(p.key.name,p.key.start)+" "+value
          })
          define("(style "+id+" "+pairs.join(" ")+")")
          break
        }
        case "function":{
          i=keyword
          const f=parse()
          if(f.type!=="FunctionExpression")problem(from,"Expected a function")
          if(f.id)functions.add(f.id.name)
          if(!f.id)problem(from,"Name the function")
          const docstring=take("description")?title():undefined
          define(js.fn(f,true,docstring))
          break
        }
        case "field":{
          const key=name()
          let type="Any",expression=""
          if(take(":")) type=name()+(take("[]")?"[]":"")
          if(take("{")){
            need("from")
            const input=parse(),raw=text.slice(input.start,input.end)
            need("match")
            const re=parse()
            let group=0
            if(take("capture")){
              const v=parse()
              if(v.type!=="Literal" || typeof v.value!=="number")problem(v.start,"Expected a group number")
              group=v.value
            }
            if(take("type"))type=name()+(take("[]")?"[]":"")
            need("}")
            expression="capture("+raw+", "+text.slice(re.start,re.end)+", "+group+")"
          }else{
            need("=")
            skip()
            const start=i
            parse()
            expression=text.slice(start,i)
          }
          const description=take("description")?title():""
          const label=take("label")?title():""
          const display=take("display")?name():""
          define("(field "+key+" "+quote(expression)+" "+quote(type)+" "+quote(description)+" "+quote(label)+" "+quote(display)+")")
          break
        }
        case "param":case "state":{
          const key=name(),declared=take(":")?name():undefined
          const nullable=declared && take("?")
          if(kind==="param" && declared && !take("=")){
            types.set(key,declared)
            inputs.set(key,declared)
            define("(param "+key+" "+(nullable?"(Nullable "+declared+")":declared)+")")
            break
          }
          if(kind!=="param" || !declared)need("=")
          const n=parse(),type=declared??inputType(n,types)
          types.set(key,type)
          inputs.set(key,type)
          define("("+kind+" "+key+" "+(nullable?"(Nullable "+type+")":type)+" "+js.expr(n)+")")
          break
        }
        case "navigate":{
          const target=name()
          need("by");need("day")
          if(!inputs.has(target)){
            define("(state "+target+" Date (today))")
            inputs.set(target,"Date")
            types.set(target,"Date")
          }
          if(inputs.get(target)!=="Date")problem(from,"Day navigation requires a Date input")
          const keys=new Map([["previous","p"],["next","n"],["today","0"]])
          if(take("{")){
            const seen=new Set<string>()
            while(!take("}")){
              const action=name()
              if(!keys.has(action) || seen.has(action))problem(i,"Specify previous, next and today at most once")
              seen.add(action)
              keys.set(action,title())
              take(";")
            }
          }
          function bind(action:string,id:string,label:string,value:string){
            define("(command "+id+" "+quote(label)+" (set "+target+" "+value+"))")
            add("(bind "+quote(keys.get(action)!)+" "+id+")")
          }
          bind("previous","previous","Previous day","(add-days "+target+" -1)")
          bind("next","following","Next day","(add-days "+target+" 1)")
          bind("today","reset","Return to today","(today)")
          break
        }
        case "command":{
          const id=name(),label=title(),shortcut=take("key")?title():""
          const guard=take("when")?"(when "+expr()+") ":""
          need("{")
          const changes:string[]=[]
          while(!take("}")){
            const key=name();need("=")
            changes.push("(set "+key+" "+expr()+")")
            take(";")
          }
          define("(command "+id+" "+quote(label)+" "+guard+changes.join(" ")+")")
          if(shortcut)add("(bind "+quote(shortcut)+" "+id+")")
          break
        }
        case "let":case "const":{
          if(kind==="let" && take("{")){
            const pairs:string[]=[]
            do {
              const key=name()
              need(":")
              pairs.push(key,expr())
            }while(take(","))
            need("}")
            add("(compute ["+pairs.join(" ")+"])")
            break
          }
          const key=name();need("=")
          const n=parse(),value=js.expr(n)
          if(kind==="const"){
            const type=inferredType(n,types)
            if(type)types.set(key,type)
            define("(def "+key+" "+value+")")
          }else add("(compute ["+key+" "+value+"])")
          break
        }
        case "bind":case "bindHeading":{
          const key=title(),cmd=name()
          add("("+(kind==="bind"?"bind":"bind-heading")+" "+quote(key)+" "+cmd+")")
          break
        }
        case "resetSort":add("(reset-sort)");break
        case "scope":add("(scope "+externalName()+")");break
        case "prefer":case "observe":define("("+kind+" "+name()+")");break
        case "drill":{
          const id=name(),prefix=name()
          need("=")
          const path=expr(),key=take("by")?" "+expr():""
          add("(drill "+id+" "+prefix+" "+path+key+")")
          break
        }
        case "expand":{
          const key=name();need("=")
          add("(expand "+key+" "+expr()+")")
          break
        }
        case "group":{
          const key=text[i]==="{"?undefined:parse()
          at.end=i
          // A migrated heading can have a stable route name such as "tasks-today".
          const alias=key && take("as")?externalName():undefined
          const spec=key?{at,key,alias}:undefined
          const braces=take("{")
          // A final group is an empty child block. Keep the older flat
          // partition when other clauses use it at the current level.
          if(!braces && spec){
            const next=skipTrivia(text,i)
            const last=text[next]==="}" || text[next]===";" && text[skipTrivia(text,next+1)]==="}"
            if(last && (header || !nodes.some(c=>["order","heading","hide","measure","keepEmpty"].includes(c.kind))))
              at.bare=true
          }
          if(braces || at.bare){
            const nested=block(depth+1,axes,at.children=[],false,spec)
            children.push(emit(at,"(branch"),...nested,emit(at,")"))
          }else if(spec)group(spec)
          else problem(i,"Expected a group expression or block")
          break
        }
        case "measure":{
          const key=name();need("=")
          const op=name()
          if(!["count","sum"].includes(op))problem(i,"Use count or sum")
          need("(")
          const unit=name()
          let basis=unit
          if(unit==="objects"){
            const parens=take("(")
            basis="(objects "+name()+")"
            if(parens)need(")")
          }
          const amount=take(",")?" "+expr():""
          need(")")
          add("(measure "+key+" ("+op+" "+basis+amount+"))")
          break
        }
        case "where":add("(where (js-truth "+expr()+"))");break
        case "append":add("(append "+selection()+")");break
        case "sort":case "order":{
          const list:string[]=[]
          do {
            skip()
            const implicit=groupSort && /^(?:asc|ascending|desc|descending|using|by)\b/.test(text.slice(i))
            let value=implicit?"key":expr()
            if(take("by"))value="(rank "+expr()+" "+value+")"
            if(take("using"))value="(using "+reference()+" "+value+")"
            if(take("descending")||take("desc")){
              if(value.startsWith("(using "))problem(i,"Choose the direction inside the comparison function")
              value="(desc "+value+")"
            }else {take("ascending")||take("asc")}
            list.push(value)
          }while(take(","))
          add("("+at.kind+" "+list.join(" ")+")")
          break
        }
        case "format":case "heading":{
          const {code,end}=readFormat(text,i,js,namedStyles)
          i=end
          add("("+kind+" "+code+")")
          break
        }
        case "keepEmpty":add("(keep-empty)");break
        case "hide":add("(hide)");break
        default:problem(from,"Unknown clause "+kind)
      }
      if(!at.children)at.end=i
      at.to=i
      if(take(";") && !text.slice(at.to,i).includes("/"))at.to=i
      skip()
    }
    if(!library && depth===1 && !nodes.some(n=>n.kind==="format"))
      body.push(emit(root,"(format (js-label record meta.id))"))
    const parts=[...body,...children]
    return section && partition?[emit(nodes[0],"(branch"),...parts,emit(nodes[0],")")]:parts
  }
  try {
    skip()
    root.from=i
    library=take("library")
    if(library)root.kind="library"
    if(!library && (text[i]==="(" || text[i]===";"))
      problem(i,"Lisp templates have been retired. Use node convert-template.mjs old.reorg new.reorg to make a JavaScript-style copy.")
    while(!library && take("sources")){
      const from=i-7
      skip()
      const at:ScriptClause={kind:"sources",from,value:i,end:i,to:i}
      collection(at)
      at.end=at.to=i
      root.children!.push(at)
      take(";")
    }
    if(!library)need("view")
    skip()
    root.value=i
    const view=library?externalName():title()
    root.end=i
    need("{")
    const body=block(1,new Map(),root.children!)
    root.to=i
    skip()
    if(i!==text.length)problem(i,"Unexpected text after view")
    if(!library && !source)problem(root.end,'Add from org, from all or from ["alias"]')
    if(library && !exports.length)problem(root.end,"Export at least one library member")
    const chunks=library
      ?[emit(root,"(library "+view+" (export "+exports.join(" ")+")"),...defs,emit(root,")")]
      :[emit(root,"(view "+symbol(view)),...defs,source!,...body,emit(root,")")]
    const offsets:number[]=[]
    let generatedText=""
    for(const chunk of chunks){
      offsets.push(generatedText.length)
      generatedText+=chunk.code+"\n"
    }
    const parsed=readPlan(generatedText)
    const locate=(p:number)=>{
      let lo=0,hi=offsets.length
      while(hi-lo>1){const mid=(lo+hi)>>1;if(offsets[mid]<=p)lo=mid;else hi=mid}
      return chunks[lo].at
    }
    if(parsed.diagnostics.length)problem(locate(parsed.diagnostics[0].from).from,parsed.diagnostics[0].message)
    for(const entries of positions.values())for(const spans of entries.values())spans.reverse()
    function map(f:Form){
      const at=locate(f.from)
      const range=positions.get(at)?.get(generatedText.slice(f.from,f.to))?.pop()??at
      if("items" in f)f.items.forEach(map)
      f.from=range.from;f.to=range.to
    }
    parsed.forms.forEach(map)
    doc.forms=parsed.forms
    doc.script=root
    doc.tokens=[{kind:"space",from:0,to:text.length}]
  }catch(e){
    const pos=e instanceof Error && "pos" in e?Number(e.pos):i
    doc.diagnostics.push(issue(doc,{from:Math.min(pos,text.length),to:Math.min(pos+1,text.length)},"SCRIPT",
      e instanceof Error?e.message:"Invalid expression","Check the highlighted clause."))
    doc.tokens=[{kind:"error",from:0,to:text.length}]
  }
  return doc
}
