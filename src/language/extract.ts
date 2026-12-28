import { RE2JS } from "re2js"
import { blame, type Budget } from "./runtime.js"
import type { Value } from "../model.js"

// No JS RegExp execution on data. Cache compiled patterns only within one run.
const cache=new WeakMap<Budget,Map<string,RE2JS>>()
export function pattern(source:string, flags:string) {
  if(source.length>512 || /[^gimsu]/.test(flags) || new Set(flags).size!==flags.length)
    throw Error("Use at most 512 pattern characters and g, i, m, s or u flags")
  const re=RE2JS.compile(source,(flags.includes("i")?RE2JS.CASE_INSENSITIVE:0) |
    (flags.includes("s")?RE2JS.DOTALL:0) | (flags.includes("m")?RE2JS.MULTILINE:0))
  if(re.groupCount()>32 || re.programSize()>4096) throw Error("Regular expression is too complex")
  return re
}
export function extract(b:Budget,args:Value[]) {
  const [input,source,flags,group]=args as [string,string,string,number]
  let compiled=cache.get(b)
  if(!compiled)cache.set(b,compiled=new Map())
  const id=JSON.stringify([source,flags])
  let re=compiled.get(id)
  if(!re) {
    if(compiled.size>=64) blame(b.at,"LIMIT","Too many patterns")
    try {re=pattern(source,flags)}catch(e){blame(b.at,"PATTERN",String(e))}
    compiled.set(id,re)
  }
  if(!Number.isSafeInteger(group)||group<0||group>re.groupCount()) blame(b.at,"PATTERN","Invalid capture group")
  b.charge("item",input.length,true)
  b.work(Math.ceil((input.length+1)*re.programSize()/16))
  const matcher=re.matcher(input), result:string[]=[]
  while(matcher.find()){
    b.work()
    const part=matcher.group(group)
    if(part!==null){b.allocate(1);b.string(part);result.push(part)}
    if(!flags.includes("g")) break
  }
  return result
}
