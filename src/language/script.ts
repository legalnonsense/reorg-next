import type { Expression } from "acorn"
import { JS, parseJS, problem, word } from "./javascript.js"
import { readReorg, issue, type Document, type Form, type Span } from "./reader.js"

export type ScriptClause=Span & {kind:string,value:number,end:number,children?:ScriptClause[]}
export function isScript(text:string) {
  const start=/^(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/.exec(text)![0].length
  return /^view\b/.test(text.slice(start))
}
const quote=(s:string)=>JSON.stringify(s)
const symbol=(s:string)=>"v-"+s.replace(/[^a-zA-Z0-9_]+/g,"-").slice(0,80)
type Chunk={at:ScriptClause,code:string}

// The structural reader consumes one expression at a time. Only the
// author-written ranges are exposed to the editor and visual controls.
export function scriptDocument(doc:Document) {
  const {text}=doc
  let i=0,serial=0,clauses=0,generated=0
  const skip=()=>{
    const whitespace=/(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*/y
    whitespace.lastIndex=i
    i+=whitespace.exec(text)![0].length
  }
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
  const defs:Chunk[]=[]
  function emit(at:ScriptClause,code:string){
    generated+=code.length
    if(generated>1<<20)problem(at.from,"Compiled template too large")
    return {at,code}
  }
  let source:Chunk|undefined
  function block(depth:number,outer:Map<string,string>,nodes:ScriptClause[],section=false):Chunk[]{
    if(depth>64)problem(i,"Too many nested sections")
    const body:Chunk[]=[],children:Chunk[]=[],axes=new Map(outer)
    let partition=false
    while(!take("}")){
      skip()
      if(++clauses>4096)problem(i,"Too many clauses")
      const from=i,kind=name()
      skip()
      const at:ScriptClause={from,kind,value:i,end:i,to:i}
      nodes.push(at)
      const add=(code:string)=>body.push(emit(at,code))
      const define=(code:string)=>{
        if(depth!==1)problem(from,"Declare "+kind+" at view level")
        defs.push(emit(at,code))
      }
      const js=new JS({
        imports,
        axis:(k)=>{
          if(!axes.has(k)){
            const id=fresh()
            add("(expand "+id+" (js-axis ."+k+" "+quote(k)+"))")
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
      const expr=()=>js.expr(parse())
      function formatted(n:Expression) {
        if(n.type==="ArrayExpression"){
          const cells=n.elements.map(v=>{
            if(!v || v.type==="SpreadElement")problem(n.start,"Expected columns")
            const x=js.expr(v)
            return x.startsWith("(cell ")?x:"(cell (flex 1 1) left wrap (js-string "+x+"))"
          })
          return "(row "+cells.join(" ")+")"
        }
        const s=js.expr(n)
        return /^\((line|lines|span|row|action)\b/.test(s) || s.startsWith("(if ") && /\((line|lines|span|row|action)\b/.test(s)?s:"(js-string "+s+")"
      }
      switch(kind){
        case "section":case "branch":{
          const label=kind==="section"?formatted(parse()):""
          at.end=i
          need("{")
          const nested=block(depth+1,axes,at.children=[],kind==="section")
          children.push(emit(at,kind==="branch"?"(branch":"(section "+fresh()+" "+label),...nested,emit(at,")"))
          break
        }
        case "from":
          if(source || depth!==1)problem(from,"Use one from clause at the view root")
          source=emit(at,"(from "+(take("org")?'(sources "org")':take("all")?"(sources)":expr())+")")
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
          i=from
          const f=parse()
          if(f.type!=="FunctionExpression")problem(from,"Expected a function")
          define(js.fn(f,true))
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
          define("(field "+key+" "+quote(expression)+" "+quote(type)+" "+quote(description)+")")
          break
        }
        case "param":case "state":{
          const key=name();need(":")
          const type=name();need("=")
          define("("+kind+" "+key+" "+type+" "+expr()+")");break
        }
        case "command":{
          const id=name(),label=title(),shortcut=take("key")?title():""
          need("{")
          const changes:string[]=[]
          while(!take("}")){
            const key=name();need("=")
            changes.push("(set "+key+" "+expr()+")")
            take(";")
          }
          define("(command "+id+" "+quote(label)+" "+changes.join(" ")+")")
          if(shortcut)add("(bind "+quote(shortcut)+" "+id+")")
          break
        }
        case "let":case "const":{
          const key=name();need("=")
          const value=expr()
          if(kind==="const")define("(def "+key+" "+value+")")
          else add("(compute ["+key+" "+value+"])")
          break
        }
        case "expand":{
          const key=name();need("=")
          add("(expand "+key+" "+expr()+")")
          break
        }
        case "group":{
          partition=true
          const n=parse()
          if(n.type==="MemberExpression" && n.object.type==="Identifier" && n.object.name==="__reRecord.!" &&
             !n.computed && n.property.type==="Identifier"){
            const key=word(n.property.name,n.start)
            add("(drill "+fresh()+" "+(take("as")?name():fresh())+" ."+key+")")
          }else{
            const value=js.expr(n)
            add("(group "+(take("as")?name():fresh())+" "+value+")")
          }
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
        case "append":add("(append "+expr()+")");break
        case "sort":case "order":{
          const list:string[]=[]
          do {
            const value=expr()
            if(take("descending")||take("desc"))list.push("(desc "+value+")")
            else {take("ascending")||take("asc");list.push(value)}
          }while(take(","))
          add("("+kind+" "+list.join(" ")+")")
          break
        }
        case "format":case "heading":add("("+kind+" "+formatted(parse())+")");break
        case "keepEmpty":add("(keep-empty)");break
        case "hide":add("(hide)");break
        default:problem(from,"Unknown clause "+kind)
      }
      if(!at.children)at.end=i
      at.to=i
      if(take(";") && !text.slice(at.to,i).includes("/"))at.to=i
      skip()
    }
    const parts=[...body,...children]
    return section && partition?[emit(nodes[0],"(branch"),...parts,emit(nodes[0],")")]:parts
  }
  try {
    skip()
    const root:ScriptClause={from:i,to:text.length,kind:"view",value:0,end:0,children:[]}
    need("view");skip()
    root.value=i
    const view=title()
    root.end=i
    need("{")
    const body=block(1,new Map(),root.children!)
    root.to=i
    skip()
    if(i!==text.length)problem(i,"Unexpected text after view")
    if(!source)problem(root.end,"Add from org, from all or from [\"alias\"]")
    const chunks=[emit(root,"(view "+symbol(view)),...defs,source,...body,emit(root,")")]
    const offsets:number[]=[]
    let generatedText=""
    for(const chunk of chunks){
      offsets.push(generatedText.length)
      generatedText+=chunk.code+"\n"
    }
    const parsed=readReorg(generatedText)
    const locate=(p:number)=>{
      let lo=0,hi=offsets.length
      while(hi-lo>1){const mid=(lo+hi)>>1;if(offsets[mid]<=p)lo=mid;else hi=mid}
      return chunks[lo].at
    }
    if(parsed.diagnostics.length)problem(locate(parsed.diagnostics[0].from).from,parsed.diagnostics[0].message)
    function map(f:Form){
      const range=locate(f.from)
      f.from=range.from;f.to=range.to
      if("items" in f)f.items.forEach(map)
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
