import { finite, Missing, scalarOrder, type Value, type Type, type Json } from "../model.js"
import { graphemes } from "../presentation.js"
import type { VisualKind } from "./display.js"
import { civil } from "./civil.js"
import { blame, utf8, type Budget } from "./runtime.js"

export type Kind = Type | "function" | VisualKind
export type Signature = { inputs:Kind[], result:Kind, min:number, max:number }
export const catalog = new Map<string,Signature>()
function add(names:string, inputs:Kind[], result:Kind, min=inputs.length, max=inputs.length) {
  for (const name of names.split(" ")) catalog.set(name,{inputs,result,min,max})
}
add("extract",["string","string","string","number"],"array")
add("date-on date-before date-after",["any","string"],"boolean")
add("date-timed-on",["any","string"],"any")
add("js-label",["object","scalar"],"string")
add("js-axis",["any","string"],"array")
add("js-truth",["any"],"boolean")
add("js-plus",["scalar","scalar"],"scalar")
add("js-number",["scalar"],"number")
add("js-display js-string",["scalar"],"string")
add("js-includes",["any","scalar"],"boolean")
add("js-slice",["any","number","number"],"any",2)
add("js-remainder",["number","number"],"number")
add("js-fixed",["number","number"],"string")
add("floor ceil round",["number"],"number")
add("missing? null?",["any"],"boolean")
add("not",["boolean"],"boolean")
add("= != < <= > >=",["scalar","scalar"],"boolean")
add("compare",["scalar","scalar"],"number")
add("+ * / mod",["number","number"],"number")
add("-",["number","number"],"number",1)
add("abs",["number"],"number")
add("text",["scalar"],"string")
add("concat",["string"],"string",1,Infinity)
add("upper lower trim sans-extension",["string"],"string")
add("pad-left pad-right",["string","number","string"],"string",2)
add("truncate",["string","number","string"],"string")
add("slice",["string","number","number"],"string")
add("split",["string","string"],"array")
add("join",["string","array"],"string")
add("replace",["string","string","string"],"string")
add("starts? contains?",["string","string"],"boolean")
add("length",["any"],"number")
add("first",["array"],"any")
add("at",["any","scalar"],"any")
add("take",["number","array"],"array")
add("reverse",["array"],"array")
add("join-lists",["array"],"array",1,Infinity)
add("map filter flat-map sort-by",["function","array"],"array")
add("any? all?",["function","array"],"boolean")
add("find",["function","array"],"any")
add("fold",["function","any","array"],"any")
add("in?",["scalar","array"],"boolean")
add("rank",["array","scalar"],"number")
add("date time date-label",["string"],"string")
add("year month day weekday minutes-of-day",["string"],"number")
add("month-name duration",["number"],"string")
add("include",["string"],"boolean")
add("add-days add-months",["string","number"],"string")
add("days-between",["string","string"],"number")
add("time-plus",["string","number"],"object")
add("format-time format-date",["string","string"],"string")
add("today",[],"string")
add("source-files",["number"],"array")
add("sources",["string"],"array",0)
add("source-info",["string"],"object")

export function compatible(expected:Kind, actual:Kind) {
  return expected==="any" || actual==="any" || expected===actual ||
    (expected==="scalar" || actual==="scalar") &&
    [expected,actual].every(t=>["string","number","boolean","scalar"].includes(t))
}
export function kind(v:Value):Type {
  return v===null || v===Missing ? "any" : Array.isArray(v) ? "array" : typeof v as Type
}
export function test(b:Budget,v:Value) {
  if (v===Missing || v===null) return false
  if (typeof v!=="boolean") blame(b.at,"TYPE","Expected a boolean condition")
  return v
}
export function compare(b:Budget,a:Value,c:Value):number {
  if (typeof a==="object" && a!==null || typeof c==="object" && c!==null) blame(b.at,"KEY","Expected scalar keys")
  if (a===c) return 0
  if (a===Missing || c===Missing) return a===Missing ? 1 : -1
  if (a===null || c===null) return a===null ? 1 : -1
  if (typeof a!==typeof c) blame(b.at,"SORT_TYPE","Expected like scalar keys")
  if (typeof a==="string") {
    b.scan(a)
    return Math.sign(scalarOrder(a,String(c)))
  }
  return Number(a)<Number(c) ? -1 : 1
}
export function access(b:Budget, v:Value, k:Value):Value {
  if (v===Missing || v===null || k===Missing || k===null) return Missing
  if (Array.isArray(v) ? typeof k!=="number" || !Number.isSafeInteger(k) || k<0 :
    typeof v!=="object" || typeof k!=="string") blame(b.at,"ACCESS","Invalid field or index")
  return Object.hasOwn(v as object,k as string) ? (v as Record<string,Json>)[k as string] : Missing
}
export function integer(b:Budget,v:Value) {
  if (typeof v!=="number" || !Number.isSafeInteger(v)) blame(b.at,"TYPE","Expected an integer")
  return v
}

// Called after strict argument validation and null propagation.
export function scalar(b:Budget,op:string,args:Value[]):Value {
  const [a,c,d]=args
  const x=a as number, y=c as number, s=a as string, t=c as string
  function joined(strings:Value[],sep:string) {
    let n=Math.max(0,strings.length-1)*sep.length
    for (const item of strings) {
      b.work()
      if (typeof item!=="string") blame(b.at,"TYPE","Expected a vector of strings")
      n+=item.length
    }
    b.preflight(n)
    return strings.join(sep)
  }
  switch(op) {
    case "js-label":{
      for(const key of ["title","filename","name"]){
        const value=access(b,a,key)
        if(typeof value==="string" || typeof value==="number")return String(value)
      }
      return String(c)
    }
    case "js-truth": return a!==Missing && !!a
    case "js-plus": return typeof a==="string" || typeof c==="string" ? String(a)+String(c) : Number(a)+Number(c)
    case "js-display": case "js-string": return String(a)
    case "js-number": return Number(a)
    case "js-remainder": return x%y
    case "js-slice":
      if(typeof a!=="string")blame(b.at,"TYPE","Expected a string or array")
      return s.slice(integer(b,c),args.length>2?integer(b,d):undefined)
    case "js-fixed":
      if(integer(b,c)<0 || y>100) blame(b.at,"TYPE","Expected 0 to 100 decimal places")
      return x.toFixed(y)
    case "floor": return Math.floor(x)
    case "ceil": return Math.ceil(x)
    case "round": return Math.round(x)
    case "js-includes":
      if(typeof a==="string") return a.includes(String(c))
      if(!Array.isArray(a)) blame(b.at,"TYPE","Expected a string or array")
      b.work(a.length)
      return a.some(v=>v===c)
    case "at": return access(b,a,c)
    case "not": return !test(b,a)
    case "missing?": return a===Missing
    case "null?": return a===null
    case "=": return a===c
    case "!=": return a!==c
    case "<": return compare(b,a,c)<0
    case "<=": return compare(b,a,c)<=0
    case ">": return compare(b,a,c)>0
    case ">=": return compare(b,a,c)>=0
    case "compare": return compare(b,a,c)
    case "+": return x+y
    case "-": return args.length===1 ? -x : x-y
    case "*": return x*y
    case "/": return x/y
    case "abs": return Math.abs(x)
    case "mod": {
      if (integer(b,c)<=0) blame(b.at,"TYPE","Expected a positive divisor")
      const r=integer(b,a)%y
      return r<0 ? r+y : r||0
    }
    case "text": return String(a)
    case "concat": return joined(args,"")
    case "join": return joined(c as Json[],s)
    case "upper": return s.toUpperCase()
    case "lower": return s.toLowerCase()
    case "trim": return s.trim()
    case "starts?": return s.startsWith(t)
    case "contains?": return s.includes(t)
    case "sans-extension": {
      const i=s.lastIndexOf(".")
      return i>0 && i<s.length-1 ? s.slice(0,i) : s
    }
    case "truncate": case "pad-left": case "pad-right": {
      const width=integer(b,c)
      if (width<0) blame(b.at,"WIDTH","Expected nonnegative length")
      const fill=(d??" ") as string
      function prefix(str:string,limit:number) {
        let count=0, end=0
        for (const part of graphemes(str)) {
          b.work()
          if (count===limit) break
          count++
          end+=part.length
        }
        return {count,end}
      }
      const {count,end}=prefix(s,width)
      if (op==="truncate") {
        if (end===s.length) return s
        const suffix=prefix(fill,width)
        return s.slice(0,prefix(s,width-suffix.count).end)+fill.slice(0,suffix.end)
      }
      if (!fill || prefix(fill,1).end!==fill.length) blame(b.at,"WIDTH","Expected one grapheme for fill")
      if (count===width) return s
      b.preflight(utf8(s)+(width-count)*utf8(fill))
      const pad=fill.repeat(width-count)
      return op==="pad-left"?pad+s:s+pad
    }
    case "slice": {
      const start=Math.max(0,integer(b,c)),end=Math.max(0,integer(b,d))
      let i=0, out=""
      for (const ch of s) {
        if (i>=end) break
        if (i++>=start) out+=ch
      }
      return out
    }
    case "replace": {
      if (!t) blame(b.at,"TYPE","Empty search string")
      const sub=d as string
      let size=s.length
      for (let p=s.indexOf(t);p!==-1;p=s.indexOf(t,p+t.length)) {
        b.work()
        size+=sub.length-t.length
        if (sub.length>t.length) b.preflight(size)
      }
      return s.replaceAll(t,()=>sub)
    }
    case "length": {
      if (Array.isArray(a)) return a.length
      if (typeof a!=="string") blame(b.at,"TYPE","Expected a string or vector")
      let n=0
      for (const _ of a) n++
      return n
    }
    case "include": return ["scheduled","deadline","active","range"].includes(s)
    case "duration":
      if (integer(b,a)<0) blame(b.at,"TYPE","Expected nonnegative minutes")
      return Math.floor(x/60)+"h "+String(x%60).padStart(2,"0")+"m"
    default: return civil(b,op,args)
  }
}
export function checked(b:Budget,v:Value) {
  if (typeof v==="number" && !finite(v)) blame(b.at,"CALL","Expected a finite result with safe integers")
  if (typeof v==="string") b.string(v)
  return v
}
