import { diagnostic, type Fields, type Site, type Row, type Options } from "../model.js"
import { issue, type Document, type Issue, type Span } from "./reader.js"
import type { Meter } from "../meter.js"

export type Source = { doc: Document, module?: string }
export type At = Source & { span: Span }
export type Library = { text: string, revision: string }
export type Libraries = { libraries?: Record<string,Library>, pins?: Record<string,string> }
export type RunOptions = Libraries & Pick<Options,"cancelled"|"maxRows"|"maxDepth"> & {
  emptyExpansion?:(field:string,title:unknown)=>void
  fieldDefinitions?:import("./fields.js").FieldSpec[]
  fileGroups?:string[][]
  params?: Fields, state?: Fields, today?: string, descriptors?: Record<string,{name:string, properties?:Fields}>
  limits?: Partial<typeof ceilings>
}
export const ceilings = {
  work:20_000_000, entries:2_000_000, strings:32*1024*1024, item:256*1024,
  frames:128, logical:200_000, output:150_000, bytes:16*1024*1024,
  nodes:4096, documents:32, tokens:250_000, sourceBytes:4*1024*1024
}
export class LanguageError extends Error {
  constructor(readonly diagnostic: Issue) {
    super(diagnostic.message)
    this.name = "LanguageError"
  }
}
export function blame(at:At,code:string,message:string,suggestion="Check the arguments and their types."): never {
  const d = issue(at.doc,at.span,code,message,suggestion)
  if (at.module) d.module=at.module
  throw new LanguageError(d)
}
export function utf8(s:string) {
  let n=0
  for (const c of s) {
    const p=c.codePointAt(0)!
    n+=p<128 ? 1 : p<2048 ? 2 : p<65536 ? 3 : 4
  }
  return n
}

export class Budget implements Meter {
  readonly limits = {...ceilings}
  private used = new Map<keyof typeof ceilings,number>()
  private untilPoll=0
  readonly calls: At[]=[]
  row?: Row
  site?: Site
  constructor(readonly options: RunOptions, public at: At) {
    for (const [k,v] of Object.entries(options.limits ?? {})) {
      const name=k as keyof typeof ceilings
      if (!Object.hasOwn(ceilings,k) || !Number.isSafeInteger(v) || v<0 || v>ceilings[name])
        blame(at,"LIMIT","Invalid limit "+k)
      this.limits[name]=v
    }
    this.poll()
  }
  poll() {
    if (this.options.cancelled?.()) blame(this.at,"CANCELLED","Projection cancelled","Run again when ready.")
    this.untilPoll=1024
  }
  charge(key:keyof typeof ceilings,n:number,absolute=false) {
    const total=n+(absolute ? 0 : this.used.get(key) ?? 0)
    const limit=this.limits[key]
    if (total>limit) {
      const d=issue(this.at.doc,this.at.span,"LIMIT",key+" limit exceeded ("+total+" > "+limit+")",
        "Reduce the size or cost of this expression or view.")
      d.limit={counter:key,limit,used:total}
      d.module=this.at.module
      throw new LanguageError(d)
    }
    this.used.set(key,total)
  }
  work(n=1,site?:Site) {
    if (site) this.site=site
    this.charge("work",n)
    this.untilPoll-=n
    if (this.untilPoll<=0) this.poll()
  }
  allocate(n:number) { this.charge("entries",n) }
  scan(s:string) { this.work(Math.ceil(s.length/32)) }
  string(s:string) {
    this.scan(s)
    this.charge("strings",utf8(s))
  }
  preflight(n:number) {
    if (n+(this.used.get("strings")??0)>this.limits.strings) this.charge("strings",n)
  }
  bucket(site:Site) {
    this.work(1,site)
    this.charge("logical",1)
  }
  output(site:Site,value:string,leaf:boolean) {
    this.work(1,site)
    if (leaf) this.charge("logical",1)
    this.charge("output",1)
    this.scan(value)
    const bytes=utf8(value)
    this.charge("item",bytes,true)
    this.charge("bytes",bytes)
  }
  enrich(error:unknown):never {
    if (error instanceof LanguageError) {
      const d=error.diagnostic
      if (this.site) d.engine ??= diagnostic(this.site,d.code,d.message,this.row)
      if (this.calls.length) d.calls=this.calls.map(({module,span})=>({module,from:span.from,to:span.to}))
    }
    throw error
  }
}
