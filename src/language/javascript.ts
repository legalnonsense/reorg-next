// Parse expressions, never execute user JS. Lower only allowlisted AST nodes
// to the existing typed, metered interpreter. No prototype or global lookups.
import {Parser,tokTypes as tt,type Expression,type Node,type Pattern,type Property,type ObjectExpression,
  type FunctionExpression,type ArrowFunctionExpression,type Statement} from "acorn"
import {pattern} from "./extract.js"

export function problem(at:number,message:string):never { throw Object.assign(new Error(message),{pos:at}) }
export function word(name:string,at:number) {
  if(!/^[A-Za-z_]\w*$/.test(name) || name.startsWith("__re")) problem(at,"Expected a simple name")
  return name
}

// A leading dot is an implicit receiver only when an atom is expected.
// Acorn handles strings, comments, regexp literals, decimals and interpolation.
interface DotParser extends Parser {
  pos:number; lastTokEnd:number; type:typeof tt.dot; start:number
  nextToken():void
  parseMaybeAssign():Expression
  startNode():{name:string}
  finishNode(node:unknown,type:string):Expression
}
class DotParser extends Parser {
  parseExprAtom(...args:unknown[]):Expression {
    if(this.type===tt.dot) {
      const n=this.startNode(),marker=this.input[this.pos]
      n.name="__reRecord."
      if(marker==="@"||marker==="!") { n.name+=marker;this.pos++ }
      return this.finishNode(n,"Identifier")
    }
    // Acorn's plugin interface does not expose internal parser methods in its declarations.
    return (Parser.prototype as Parser & {parseExprAtom(...a:unknown[]):Expression}).parseExprAtom.apply(this,args)
  }
  static one(text:string,from=0) {
    const parser=new DotParser({ecmaVersion:2022},text,from)
    parser.nextToken()
    const ast=parser.parseMaybeAssign()
    return {ast,end:parser.lastTokEnd,next:parser.start}
  }
}
export function parseJS(text:string,from=0) {return DotParser.one(text,from)}
const q=(s:string)=>JSON.stringify(s)
const call=(name:string,...args:string[])=>"("+[name,...args].join(" ")+")"
const methods=new Map(Object.entries({
  toLowerCase:"lower",toUpperCase:"upper",trim:"trim",startsWith:"starts?",includes:"js-includes",
  slice:"js-slice",substring:"slice",toFixed:"js-fixed",split:"split",reverse:"reverse",
  addDays:"add-days",addMonths:"add-months",format:"format-date",replaceAll:"replace"
}))
const callbacks=new Map(Object.entries({map:"map",filter:"filter",find:"find",some:"any?",every:"all?",flatMap:"flat-map",sortBy:"sort-by"}))
const aliases=new Map(Object.entries({Number:"js-number",String:"js-string",Boolean:"js-truth",Date:"date",
  addDays:"add-days",formatDate:"format-date",dateLabel:"date-label",daysBetween:"days-between",formatTime:"format-time",
  missing:"missing?",sourceInfo:"source-info",joinLists:"join-lists"}))
const operators=new Map(Object.entries({"===":"=","!==":"!=","==":"=","!=":"!=","+":"js-plus","-":"-","*":"*","/":"/","%":"js-remainder",
  "<":"<",">":">","<=":"<=",">=":">="}))

function id(n:Node):string {
  if(!("name" in n) || n.type!=="Identifier" || typeof n.name!=="string") problem(n.start,"Expected a name")
  return word(n.name,n.start)
}
function key(p:Property) {
  if(p.computed || p.method || p.kind!=="init") problem(p.start,"Expected a plain property")
  return p.key.type==="Literal" && typeof p.key.value==="string"?p.key.value:id(p.key)
}
function object(n:Node) {
  if(n.type!=="ObjectExpression") problem(n.start,"Expected an object")
  const out=new Map<string,Expression>()
  for(const p of (n as ObjectExpression).properties) {
    if(p.type!=="Property" || out.has(key(p))) problem(p.start,"Expected unique properties")
    out.set(key(p),p.value as Expression)
  }
  return out
}
function regex(n:Expression) {
  if(n.type!=="Literal" || !("regex" in n)) problem(n.start,"Expected a regular expression literal")
  const {pattern:source,flags}=n.regex!
  try {return {source,flags,count:pattern(source,flags).groupCount()}}
  catch(e){return problem(n.start,String(e))}
}
type Options={
  imports?:Set<string>
  fields?:Set<string>, axis?:(name:string,at:number)=>string,
  style?:(pairs:string)=>string
}
export class JS {
  private depth=0
  private nodes=0
  constructor(readonly opts:Options={}){}
  private block(stmts:Statement[],depth=0):string {
    if(depth>64)problem(stmts[0]?.start??0,"Too many nested conditions")
    const variables:string[]=[]
    const finish=(result:string)=>variables.length?call("let","["+variables.join(" ")+"]",result):result
    const branch=(s:Statement)=>this.block(s.type==="BlockStatement"?s.body:[s],depth+1)
    for(const [i,s] of stmts.entries()){
      if(s.type==="VariableDeclaration" && s.kind!=="var") {
        for(const d of s.declarations) {
          if(!d.init) problem(d.start,"Initialize the local value")
          variables.push(id(d.id),this.expr(d.init))
        }
      } else if(s.type==="ReturnStatement" && s.argument && i===stmts.length-1) {
        return finish(this.expr(s.argument))
      } else if(s.type==="IfStatement" && (!s.alternate||i===stmts.length-1)){
        return finish(call("if",call("js-truth",this.expr(s.test)),branch(s.consequent),
          s.alternate?branch(s.alternate):this.block(stmts.slice(i+1),depth+1)))
      } else problem(s.start,"Use local constants, if and a final return expression")
    }
    return problem(stmts[0]?.start??0,"Expected return")
  }
  fn(f:FunctionExpression|ArrowFunctionExpression,declare=false){
    if(f.async || f.generator) problem(f.start,"Only synchronous pure functions are supported")
    const args="["+f.params.map((n:Pattern)=>id(n)).join(" ")+"]"
    const body=f.body.type==="BlockStatement"?this.block(f.body.body):this.expr(f.body)
    if(declare && f.type==="FunctionExpression" && f.id)return call("defn",id(f.id),args,body)
    if(f.type==="FunctionExpression" && f.id) problem(f.start,"Declare named functions at view level")
    return call("fn",args,body)
  }
  expr(n:Expression):string {
    if(++this.depth>100 || ++this.nodes>12000)problem(n.start,"Expression exceeds size or nesting limit")
    const result=this.convert(n)
    this.depth--
    if(result.length>262144)problem(n.start,"Expression is too large")
    return result
  }
  private convert(n:Expression):string {
    const e=(x:Expression)=>this.expr(x)
    switch(n.type){
      case "Identifier":
        if(n.name==="undefined")return "missing"
        if(n.name==="__reRecord.")problem(n.start,"Choose a record field")
        if(n.name==="record" && this.opts.fields)problem(n.start,"Use .field references in field definitions")
        return id(n)
      case "Literal":
        if(typeof n.value==="bigint" || "regex" in n || typeof n.value==="number" && !Number.isFinite(n.value))break
        return JSON.stringify(n.value)
      case "ChainExpression":return e(n.expression)
      case "ArrayExpression":return "["+n.elements.map(x=>x && x.type!=="SpreadElement"?e(x):problem(n.start,"Expected array values")).join(" ")+"]"
      case "ObjectExpression":return "{"+[...object(n)].map(([k,v])=>q(k)+" "+e(v)).join(" ")+"}"
      case "TemplateLiteral":{
        const parts:string[]=[]
        n.quasis.forEach((x,i)=>{
          parts.push(q(x.value.cooked!))
          if(n.expressions[i])parts.push(call("coalesce",call("js-string",e(n.expressions[i])),'""'))
        })
        return call("concat",...parts)
      }
      case "ArrowFunctionExpression":case "FunctionExpression":return this.fn(n)
      case "UnaryExpression":
        if(n.operator==="!") return call("not",call("js-truth",e(n.argument)))
        if(n.operator==="-"||n.operator==="+")return call(n.operator==="-"?"-":"js-number",e(n.argument))
        break
      case "ConditionalExpression":return call("if",call("js-truth",e(n.test)),e(n.consequent),e(n.alternate))
      case "LogicalExpression":case "BinaryExpression":{
        if(n.left.type==="PrivateIdentifier")break
        const a=e(n.left),b=e(n.right),op=n.operator
        if(op==="&&" || op==="||"){
          const v="__reLeft"+this.nodes
          return call("let","["+v+" "+a+"]",call("if",call("js-truth",v),op==="&&"?b:v,op==="&&"?v:b))
        }
        if(op==="??"){
          const v="__reValue"+this.nodes
          return call("let","["+v+" "+a+"]",call("if",call("missing?",call("coalesce",v)),b,v))
        }
        if((op==="=="||op==="!=") && (a==="null" || b==="null")){
          const nullish=call("missing?",call("coalesce",a==="null"?b:a))
          return op==="=="?nullish:call("not",nullish)
        }
        const name=operators.get(op)
        if(name)return call(name,a,b)
        break
      }
      case "MemberExpression":{
        if(n.object.type==="Super"||n.property.type==="PrivateIdentifier")break
        const k=n.computed?undefined:id(n.property)
        const receiver=n.object.type==="Identifier"?n.object.name:""
        if(receiver==="__reRecord.@" && k && this.opts.axis)return this.opts.axis(k,n.start)
        if(receiver==="__reRecord.!")problem(n.start,"Use .!path as the group key")
        if(receiver==="record" && this.opts.fields){
          const key=k??(n.property.type==="Literal" && typeof n.property.value==="string"?n.property.value:undefined)
          if(key===undefined)problem(n.start,"Use a literal record key")
          this.opts.fields.add(key)
          return call("at","__reInput",q(key))
        }
        if(receiver==="__reRecord." && k){
          this.opts.fields?.add(k)
          return (this.opts.fields?"__reInput.":".")+k
        }
        const base=e(n.object)
        if(k==="length") return call("length",base)
        if(k && /^\.?[A-Za-z_]\w*(\.\w+)*$/.test(base)) return base+"."+k
        return call("at",base,k?q(k):e(n.property))
      }
      case "CallExpression":{
        const callee=n.callee
        if(callee.type==="Super")break
        const args=n.arguments.map(a=>a.type==="SpreadElement"?problem(a.start,"No spread arguments"):a)
        const list=()=>args.map(e)
        const extract=(value:Expression,re:Expression,group?:Expression)=>{
          const {source,flags,count}=regex(re)
          const index=group?.type==="Literal"?group.value:group?null:0
          if(typeof index!=="number"||!Number.isSafeInteger(index)||index<0||index>count)problem(n.start,"Invalid capture group")
          return call("extract",e(value),q(source),q(flags),String(index))
        }
        if(callee.type==="MemberExpression" && callee.object.type==="Identifier" && this.opts.imports?.has(callee.object.name)){
          const field=callee.computed && callee.property.type==="Literal"?callee.property.value:id(callee.property)
          if(typeof field!=="string" || !/^[a-zA-Z_][a-zA-Z0-9_-]*[?!]?$/.test(field))problem(callee.start,"Expected a library export")
          return call(id(callee.object)+"/"+field,...list())
        }
        if(callee.type==="MemberExpression" && !callee.computed && callee.object.type!=="Super"){
          const method=id(callee.property),receiver=callee.object
          if(receiver.type==="Identifier" && receiver.name==="Math" && ["floor","ceil","round","abs"].includes(method))
            return call(method,...list())
          if(method==="match" && args.length===1){
            const matches=extract(receiver,args[0])
            return call("let","[__reMatches "+matches+"]",'(if (> (length __reMatches) 0) __reMatches null)')
          }
          if(method==="test" && args.length===1)return call(">",call("length",extract(args[0],receiver)),"0")
          const base=e(receiver)
          if(method==="join" && args.length<=1)return call("join",args.length?e(args[0]):'","',base)
          if(method==="reduce" && args.length===2)return call("fold",...list(),base)
          if(method==="isToday" && !args.length)return call("=",base,"(today)")
          if(callbacks.has(method)&&args.length===1)return call(callbacks.get(method)!,e(args[0]),base)
          if(methods.has(method))return call(methods.get(method)!,base,...list())
          problem(n.start,"Unsupported method "+method)
        }
        if(callee.type==="Identifier"){
          const name=id(callee)
          if(name==="using" && args.length===2)return call("using",...list())
          if(name==="capture" && (args.length===2||args.length===3))return extract(args[0],args[1],args[2])
          if(name==="lookup" && args.length===2)return call("at",e(args[1]),e(args[0]))
          if(name==="column" && args.length>=1 && args.length<=2){
            const config=args[1]?object(args[1]):new Map<string,Expression>()
            const pairs:string[]=[]
            let width="",flex="",align="left",overflow="wrap",style=""
            for(const [k,v] of config){
              if(k==="width"||k==="flex"){if(k==="width")width=e(v);else flex=e(v);continue}
              if(k==="style"){style=e(v);continue}
              if(v.type!=="Literal")problem(v.start,"Expected a literal column option")
              const value=String(v.value)
              if(!/^[A-Za-z0-9_.-]+$/.test(value))problem(v.start,"Invalid column option")
              if(k==="align")align=value
              else if(k==="overflow")overflow=value
              else if(k==="color"||k==="tone")pairs.push(":tone "+(value==="blue"?"accent":value==="gray"?"subdued":value==="red"?"danger":value))
              else pairs.push(":"+k+" "+value)
            }
            if(pairs.length){
              if(!this.opts.style||style)problem(n.start,"Use either a named style or column style options")
              style=this.opts.style(pairs.join(" "))
            }
            let content=call("js-string",e(args[0]))
            if(style)content=call("span",style,content)
            return call("cell",width||call("flex",flex||"1","1"),align,overflow,content)
          }
          return call(aliases.get(name)??name,...list())
        }
        if(callee.type==="ArrowFunctionExpression" || callee.type==="FunctionExpression") return call(e(callee),...list())
      }
    }
    return problem(n.start,"Unsupported JavaScript expression: "+n.type)
  }
}
