import { Worker, MessageChannel } from "node:worker_threads"
import { randomUUID } from "node:crypto"
import type { Library, Inputs } from "./config.js"
import { Problem, requireInput } from "./config.js"
import type { DraftInput, Mutation, Operation, State, Status, Interaction, Configuration, Language } from "./protocol.js"
import { standard } from "../expressions.js"
import { functions } from "./table.js"

function worker(url: string, data: unknown, transferList: MessageChannel["port1"][] = []) {
  const thread = new Worker(new URL(url,import.meta.url), {
    workerData:data,transferList,resourceLimits:{maxOldGenerationSizeMb:768}
  })
  thread.on("error",()=>{}) // exit is handled by each pending exchange
  return thread
}

function receive<T>(thread: Worker, timeout: number): Promise<T> {
  return new Promise((resolve,reject)=>{
    const cleanup = () => {
      clearTimeout(timer)
      thread.off("exit",failed)
      thread.off("message",done)
    }
    const failed = () => { cleanup(); reject(new Problem("Worker stopped unexpectedly")) }
    const done = (value:T & {error?:string,diagnostic?:Status["diagnostic"],issue?:Status["issue"]}) => {
      cleanup()
      if (value.error) reject(Object.assign(new Problem(value.error),{diagnostic:value.diagnostic,issue:value.issue}))
      else resolve(value)
    }
    const timer = setTimeout(()=>{
      cleanup()
      reject(new Problem("Worker timed out"))
    },timeout)
    thread.once("exit",failed)
    thread.once("message",done)
    if (thread.threadId === -1) failed()
  })
}

type Info = {info: State["sources"], warnings:string[], timings?: Record<string,number>}
type Packed={bytes:Uint8Array,config?:Configuration}
type Result = Packed & { projectionMs:number, tableMs:number, encodeMs:number}

class Generation {
  readonly source:Worker
  private projection?:Worker
  private reading=true
  private retired=false
  cloneMs=0
  constructor(inputs:Inputs) {
    this.source=worker("./source.js",inputs)
  }

  async load() {
    try {
      const info = await receive<Info>(this.source,90_000)
      this.reading=false
      await this.connect()
      return info
    } finally {
      this.reading=false
      if (this.retired) void this.source.terminate()
    }
  }
  private async connect() {
    requireInput(!this.retired && this.source.threadId !== -1,"Source batch lost. Reload sources.")
    const {port1,port2} = new MessageChannel()
    const target = this.projection = worker("./project.js",port1,[port1])
    this.source.postMessage(port2,[port2])
    try {
      this.cloneMs=(await receive<{cloneMs:number}>(target,30_000)).cloneMs
    } catch (e) {
      void target.terminate()
      this.projection=undefined
      throw e
    }
  }
  async evaluate(draft:DraftInput, flag:Int32Array, timeout:number, env:Pick<Language,"libraries"|"today">,interaction?:Interaction) {
    if (!this.projection || this.projection.threadId === -1) await this.connect()
    const thread=this.projection!
    requireInput(!this.retired && !Atomics.load(flag,0),"Cancelled")
    thread.postMessage({draft,flag,env,interaction})
    try { return await receive<Result>(thread,timeout) }
    catch (e) {
      if (e instanceof Problem && e.message === "Worker timed out") {
        this.projection=undefined
        void thread.terminate()
      }
      throw e
    }
  }
  dispose() {
    this.retired=true
    if (this.reading) this.source.postMessage("cancel")
    else void this.source.terminate()
    void this.projection?.terminate()
  }
}

class Job {
  readonly id=randomUUID()
  readonly flag=new Int32Array(new SharedArrayBuffer(4))
  readonly done=Promise.withResolvers<void>()
  status:Status
  bytes?:Uint8Array
  constructor(readonly serial:number, generation:number,readonly draft?:DraftInput,readonly interaction?:Interaction) {
    this.status={state:"pending",generation}
  }
  finish(state:Status["state"],message?:string) {
    if (this.status.state!=="pending") return
    if (state==="cancelled") Atomics.store(this.flag,0,1)
    this.status={state,generation:this.status.generation,message}
    this.done.resolve()
  }
  fail(e:unknown) {
    if(this.status.state!=="pending") return
    this.finish("error",e instanceof Problem ? e.message : "Workspace operation failed")
    if(e instanceof Problem && "issue" in e) this.status.issue=e.issue as Status["issue"]
    if(e instanceof Problem && "diagnostic" in e) this.status.diagnostic=e.diagnostic as Status["diagnostic"]
  }
}

export class Coordinator {
  private active?:Generation
  private staged?:Generation
  private jobs: Partial<Record<Operation,Job>>={}
  private latest={reload:0,view:0}
  private running=false
  // Generation commits clear this LRU. Capture exact text before queueing.
  private cache = new Map<string,Packed>()
  private published?:{job:string,draft:DraftInput}
  readonly state:State
  readonly metrics = {loads:0,projections:0,hits:0,cloneMs:0,projectionMs:0,tableMs:0,encodeMs:0,
    source:undefined as Info["timings"]}
  constructor(private library: Library, private timeout=15_000) {
    this.state={libraries:library.libraries,today:library.today,generation:0,sources:[],warnings:[],templates:library.templates,name:library.name,
      functions:Object.entries({...standard,...functions}).map(([name,f])=>({name,description:f.description,
        signature:name+"("+[...f.args,...(f.rest?["..."+f.rest]:[])].join(", ")+") → "+f.returns}))}
  }
  start(kind:Operation,serial:number,generation:number,entry=-1,draft?:DraftInput,interaction?:Interaction) {
    requireInput(serial>this.latest[kind],"Superseded request")
    requireInput(generation===this.state.generation,"Source generation changed")
    if (kind==="view") {
      if (interaction) {
        requireInput(this.published && this.published.job===interaction.base && this.published.draft.format==="reorg" &&
          this.jobs.view?.status.state!=="pending" && !this.staged,"Expired or busy view")
        draft=this.published.draft
      }
      const saved=this.library.templates[entry]
      requireInput(this.active && (draft || saved),"Unavailable view")
      draft ??= {id:saved.id,text:saved.text,version:0,format:saved.format}
      requireInput(Buffer.byteLength(draft.text)<=1<<20,"Template exceeds 1 MiB")
    }
    else requireInput(!this.staged,"Reload already running")
    if (kind==="view" && !interaction) this.published=undefined
    this.latest[kind]=serial
    this.jobs[kind]?.finish("cancelled")
    const job=this.jobs[kind]=new Job(serial,generation,draft,interaction)
    if (kind==="reload") void this.reload(job)
    else void this.pump()
    return {job:job.id}
  }
  private async reload(job:Job) {
    const next=this.staged=new Generation(this.library.inputs)
    this.metrics.loads++
    try {
      const data=await next.load()
      if (this.staged!==next || job.status.state!=="pending") return
      this.jobs.view?.finish("cancelled")
      delete this.jobs.view
      this.active?.dispose()
      this.active=next
      this.published=undefined
      this.cache.clear()
      this.metrics.cloneMs=next.cloneMs
      this.metrics.source=data.timings
      this.state.sources=data.info
      this.state.warnings=data.warnings
      job.status.generation=++this.state.generation
      job.finish("ready")
    } catch(e) { job.fail(e) }
    finally {
      if (this.staged===next) this.staged=undefined
      if (this.active!==next) next.dispose()
    }
  }
  private async pump() {
    if (this.running) return
    this.running=true
    try {
      while (this.jobs.view?.status.state==="pending" && this.active) {
        const job=this.jobs.view
        const draft=job.draft!
        const key=(config?:Configuration)=>JSON.stringify([draft.id,draft.format,draft.text,config])
        const entry=key(draft.config)
        try {
          let packed=!job.interaction?this.cache.get(entry):undefined
          if (packed) {
            this.metrics.hits++
            this.cache.delete(entry)
          } else {
            this.metrics.projections++
            const {libraries,today}=this.state
            const result=await this.active.evaluate(draft,job.flag,this.timeout,
              draft.format==="reorg"?{libraries,today}:{},job.interaction)
            if (job.status.state!=="pending" || this.jobs.view!==job) continue
            const {bytes,config,...timings}=result
            Object.assign(this.metrics,timings)
            packed={bytes,config}
          }
          // A stateful view comes back with its effective configuration.
          // A command's input key must never cache its new state.
          if (!job.interaction || packed.config) {
            const config=packed.config
            const stateful=config && (config.schema!=="[]" || Object.keys(config.defaults??{}).length)
            this.cache.set(stateful?key(config):entry,packed)
            if (this.cache.size>2) this.cache.delete(this.cache.keys().next().value!)
          }
          if (packed.config) this.published={job:job.id,draft:{...draft,config:packed.config}}
          job.bytes=packed.bytes
          job.finish("ready")
        } catch(e) { job.fail(e) }
      }
    } finally { this.running=false }
  }
  cancel(kind:Operation,serial:number) {
    this.latest[kind]=Math.max(serial,this.latest[kind])
    const job=this.jobs[kind]
    // A selection can change after the worker finishes, while Firefox is
    // still receiving the result. Keep the last acknowledged target usable.
    if (job?.serial===serial && job.interaction && "command" in job.interaction &&
        this.published?.job===job.id && job.draft) {
      this.published={job:job.interaction.base,draft:job.draft}
      job.bytes=undefined
    }
    if (job && job.serial<=serial && job.status.state==="pending") {
      job.finish("cancelled")
      if (kind==="reload") {
        this.staged?.dispose()
        this.staged=undefined
      }
    }
    return {generation:this.state.generation}
  }
  async wait(id:string) {
    const job=Object.values(this.jobs).find(j=>j.id===id)
    if (!job) return {generation:this.state.generation,state:"cancelled"}
    if (job.status.state==="pending") {
      let timer:NodeJS.Timeout | undefined
      await Promise.race([job.done.promise,new Promise(resolve=>{timer=setTimeout(resolve,3000)})])
      clearTimeout(timer)
    }
    return job.status
  }
  result(id:string) {
    const job=this.jobs.view
    requireInput(job?.id===id && job.bytes,"Expired view")
    return job.bytes
  }
  mutate(request:Mutation) {
    let text:string|undefined
    if(request.action==="save"){
      const job=this.jobs.view
      requireInput(job && !job.interaction && job.id===request.job && job.status.state==="ready" &&
        job.draft && job.draft.id===request.id && job.draft.version===request.version,
        "This draft needs a successful current preview before saving")
      text=job.draft.text
    }
    return this.library.store.mutate(request,text,request.action==="save"?this.jobs.view?.draft?.format:undefined)
  }
  disconnect() {
    for (const kind of ["view","reload"] as const) this.cancel(kind,this.latest[kind])
    this.jobs={}
    this.published=undefined
    this.latest={reload:0,view:0}
  }
  close() { this.disconnect(); this.active?.dispose() }
}
