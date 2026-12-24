import { Missing, type Value } from "../model.js"
import { tones, plainText, type Style, type Inline, type Cell, type Presentation, type Flex, type Display } from "../presentation.js"
import type { Form } from "./reader.js"
import { blame, utf8, type At, type Budget } from "./runtime.js"

export const styles = new Map<string,Style>([
  ["normal",Object.freeze({})],["muted",Object.freeze({tone:"subdued"})],
  ["emphasis",Object.freeze({weight:"bold"})],["warning",Object.freeze({tone:"warning"})]
])
export function parseStyle(at:At, pairs:Form[]):Style {
  const entries=new Map<string,unknown>()
  for (let i=0;i<pairs.length;i+=2) {
    const k=pairs[i], v=pairs[i+1]
    if (k.kind!=="symbol" || !k.value.startsWith(":") || !v) blame({...at,span:k},"STYLE","Expected attribute and literal")
    const key=k.value.slice(1)
    if (entries.has(key)) blame({...at,span:k},"DUPLICATE","Repeated attribute "+key)
    const literal=v.kind==="literal" ? v.value : undefined
    const token=v.kind==="symbol" ? v.value : undefined
    const valid=key==="tone" || key==="background" ? tones.some(t=>t===token) :
      key==="weight" ? token==="bold" || token==="normal" :
      key==="scale" ? typeof literal==="number" && literal>=0.75 && literal<=2 :
      ["italic","underline","strike","border"].includes(key) && typeof literal==="boolean"
    if (!valid) blame({...at,span:v},"STYLE","Invalid style attribute or value for "+key)
    entries.set(key,token??literal)
  }
  return Object.freeze(Object.fromEntries(entries))
}

export type VisualKind = "style" | "inline" | "block" | "cell" | "flex"
export const constructors=new Map<string,[VisualKind,number,number]>([
  ["line",["block",0,Infinity]],["span",["inline",1,Infinity]],["action",["inline",2,2]],
  ["row",["block",1,Infinity]],["cell",["cell",3,Infinity]],["flex",["flex",2,2]],["lines",["block",1,Infinity]]
])
// Unforgeable in the language. Charge logical size including shared children
// before flattening a graph or sending its serializable representation out.
export class Visual {
  constructor(readonly type:VisualKind, readonly value:Style|Presentation|Cell|Flex,
    readonly size=1, readonly bytes=0, readonly depth=1, readonly interactive=false) {}
}
type Operand=Value|Visual
function dimension(b:Budget,x:Operand,min:number) {
  if (typeof x!=="number" || !Number.isSafeInteger(x) || x<min || x>262144)
    blame(b.at,"WIDTH","Expected an integer between "+min+" and 262144")
  return x
}

export function construct(b:Budget,op:string,args:Operand[]) {
  const [a,c,d]=args
  const type=constructors.get(op)![0]
  let depth=1, size=1, bytes=0, interactive=op==="action"
  const child=(item:Operand,expected:VisualKind)=>{
    if (!(item instanceof Visual) || item.type!==expected) blame(b.at,"TYPE","Expected "+expected)
    depth=Math.max(depth,item.depth+1)
    size+=item.size
    interactive ||= item.interactive
    return item.value
  }
  const content=(v:Operand,block=false)=>{
    if (v===Missing || v===null) v=""
    if (typeof v==="string") {
      b.scan(v)
      if (v.length>b.limits.item) b.charge("item",v.length,true)
      bytes+=utf8(JSON.stringify(v))
      size++
      return v
    }
    const kind=block && v instanceof Visual && v.type==="block" ? "block" : "inline"
    const result=child(v,kind)
    bytes+=(v as Visual).bytes
    return result as Presentation
  }
  const inlines=(i:number)=>args.slice(i).map(v=>content(v) as Inline)
  let value:Presentation|Cell|Flex
  switch(op) {
    case "action": value={kind:"action",command:a as string,label:c as string}; break
    case "span": value={kind:"span",style:child(a,"style") as Style,children:inlines(1)}; break
    case "line": value={kind:"line",children:inlines(0)}; break
    case "lines": value={kind:"lines",children:args.map(v=>content(v,true))}; break
    case "flex": value={kind:"flex",weight:dimension(b,a,1),minimum:dimension(b,c,0)}; break
    case "cell": value={kind:"cell",width:a instanceof Visual ? child(a,"flex") as Flex : dimension(b,a,1),
      align:c as Cell["align"],overflow:d as Cell["overflow"],children:inlines(3)}; break
    case "row": value={kind:"row",children:args.map(v=>{
      const cell=child(v,"cell") as Cell
      bytes+=(v as Visual).bytes
      return cell
    })}; break
    default: return blame(b.at,"TYPE","Unknown presentation")
  }
  if ("children" in value) {
    bytes+=Math.max(0,value.children.length-1)
    bytes+=utf8(JSON.stringify({...value,children:[]}))
    Object.freeze(value.children)
  } else bytes+=utf8(JSON.stringify(value))
  b.allocate(size)
  b.charge("item",bytes,true)
  if (depth>256) blame(b.at,"LIMIT","Presentation nesting exceeds 256 levels")
  return new Visual(type,Object.freeze(value),size,bytes,depth,interactive)
}
export function render(b:Budget,v:Operand,hidden:boolean):Display {
  if (v===Missing || v===null) return {text:""}
  if (typeof v==="string") return {text:v}
  if (!(v instanceof Visual) || v.type!=="inline" && v.type!=="block") blame(b.at,"FORMAT","Expected text or presentation")
  if (hidden && v.interactive) blame(b.at,"BINDING","Hidden heading cannot have actions")
  b.work(v.size)
  b.allocate(v.size)
  b.charge("bytes",v.bytes)
  const presentation=v.value as Presentation
  const text=plainText(presentation)
  b.string(text)
  return {text,presentation}
}
