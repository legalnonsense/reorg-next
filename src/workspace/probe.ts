import { bucketId } from "../index.js"
import type { RetainedInputs } from "../data.js"
import { Missing, type Bucket, type Leaf, type Snapshot, type Context, type Site } from "../model.js"
import { evaluate, type Compilation, type RunOptions } from "../language/index.js"
import type { Code } from "../language/resolve.js"
import { Problem, requireInput } from "./problem.js"
import type { Interaction } from "./protocol.js"

// Limit the value while walking it. A tiny expression can refer to a very
// large object graph, so truncating a serialized value afterwards is unsafe.
export function sample(value:unknown) {
  let left=20
  function visit(v:unknown,depth:number):unknown {
    if (--left<0 || depth>6) return "…"
    if (typeof v==="string") return v.length>512?v.slice(0,512)+"…":v
    if (Array.isArray(v)) return v.slice(0,Math.max(0,left)).map(x=>visit(x,depth+1))
    if (v && typeof v==="object") {
      const entries:[string,unknown][]=[]
      for(const key in v) {
        if (left<=0) {entries.push(["…","more"]);break}
        if(Object.hasOwn(v,key)) entries.push([key.slice(0,128),visit((v as Record<string,unknown>)[key],depth+1)])
      }
      return Object.fromEntries(entries)
    }
    return v
  }
  return JSON.stringify(visit(value,0),null,2)
}

export function probe(program:Compilation,batch:RetainedInputs,opts:RunOptions,
  selected:Bucket|Leaf|undefined,request:Extract<Interaction,{cursor:number}>) {
  const sources=batch.sources as Record<string,Snapshot>
  let {cursor,end}=request
  const text=program.document.text
  requireInput(end<=text.length,"Selection expired")
  while(cursor<end && /\s/.test(text[cursor])) cursor++
  while(cursor<end && /\s/.test(text[end-1])) end--
  const {blocks,definitions}=program.resolver
  let code:Code|undefined
  function inspect(c:Code) {
    const {from,to}=c.at.span
    if (c.at.module || cursor<from || end>to) return
    if (!code || to-from<code.at.span.to-code.at.span.from) code=c
    c.args.forEach((arg,i)=>{if (i || c.op!=="call" || arg.op==="fn") inspect(arg)})
  }
  blocks.forEach(b=>{inspect(b.code); if(b.comparator) inspect(b.comparator)})
  for (const d of definitions) if (d.code) inspect(d.code)
  requireInput(code,"Place the cursor inside an expression or select the whole expression.")
  const source=request.sample
  const record=source && Object.hasOwn(sources,source.alias)?sources[source.alias].records[source.index]:undefined
  if (source) requireInput(record,"Unavailable source sample")
  const {from,to}=code.at.span
  const lines=[program.document.text.slice(from,to).slice(0,1024)]
  let matches=0,work=0,elapsed=0
  function applies(ctx?:Context) {
    if (!ctx) return true
    if (source) return ctx.row?.input.source===source.alias && ctx.row.input.record[2]===record!.id
    if (!selected) return false
    if (selected.kind!=="leaf") return !ctx.row && bucketId(program.template.id,ctx)===selected.id
    if (!ctx.route.every((node,i)=>node===selected.route[i])) return false
    if (ctx.row && (ctx.row.input.source!==selected.source || ctx.row.input.record[2]!==selected.record[2] ||
        !ctx.row.history.every((b,i)=>b.objectKey===selected.history[i]?.objectKey && b.ordinal===selected.history[i]?.ordinal))) return false
    return Object.entries(ctx.g).every(([key,g])=>g.path.every((x,i)=>x===selected.groups[key]?.path[i]))
  }
  function report(value:unknown,ctx?:Context,site?:Site,skipped?:string) {
    if (!applies(ctx)) return
    if (skipped) {
      lines.push("#"+ ++matches+" · Skipped · "+skipped)
      return
    }
    const type=value===Missing?"Missing":value===null?"Null":Array.isArray(value)?"Vector":typeof value
    const trace=ctx?.row?.history.map(b=>b.alias+"["+b.index+"] "+(b.origin?.path.join(".")??"derived")).join(" · ")
    const route=ctx?.route.join(" / ")
    const recordLabel=ctx?.row && ctx.row.input.source+" · record "+JSON.stringify(ctx.row.input.record[2])
    const groups=ctx && Object.entries(ctx.g).filter(([,g])=>g.path.length)
      .map(([key,g])=>key+" "+sample(g.path)).join(" · ")
    lines.push(["#"+ ++matches+" · "+(site?.path.join(".")||"definition")+" · "+type,
      route,recordLabel,groups,trace,value===Missing?"Missing":sample(value)].filter(Boolean).join("\n"))
    if (Buffer.byteLength(lines.join("\n\n"))>30*1024) throw new Problem("Probe output exceeds 32 KiB. Select a smaller expression.")
  }
  evaluate(batch,program,opts,{code,report(...args){
    if (matches>=20) return
    if (++work>100000) throw new Problem("Probe work limit exceeded")
    const before=performance.now()
    report(...args)
    elapsed+=performance.now()-before
    if (elapsed>1000) throw new Problem("Probe inspection took over one second")
  }})
  if (!matches) lines.push("No evaluation here. Check the selected route, filters or a skipped conditional arm.")
  return lines.join("\n\n")
}
