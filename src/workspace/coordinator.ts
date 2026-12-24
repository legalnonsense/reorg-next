import { Worker, MessageChannel } from "node:worker_threads"
import { randomUUID } from "node:crypto"
import type { Library, Inputs } from "./config.js"
import { Problem, requireInput } from "./config.js"
import type { Operation, State, Status } from "./protocol.js"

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
    const done = (value:T & {error?:string}) => {
      cleanup()
      if (value.error) reject(new Problem(value.error))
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
type Result = {bytes:Uint8Array, projectionMs:number, tableMs:number, encodeMs:number}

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
  async evaluate(text:string, flag:Int32Array, timeout:number) {
    if (!this.projection || this.projection.threadId === -1) await this.connect()
    const thread=this.projection!
    requireInput(!this.retired && !Atomics.load(flag,0),"Cancelled")
    thread.postMessage({text,flag})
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
  constructor(readonly serial:number, generation:number,readonly entry:number) {
    this.status={state:"pending",generation}
  }
  finish(state:Status["state"],message?:string) {
    if (this.status.state!=="pending") return
    if (state==="cancelled") Atomics.store(this.flag,0,1)
    this.status={state,generation:this.status.generation,message}
    this.done.resolve()
  }
  fail(e:unknown) { this.finish("error",e instanceof Problem ? e.message : "Workspace operation failed") }
}

export class Coordinator {
  private active?:Generation
  private staged?:Generation
  private jobs: Partial<Record<Operation,Job>>={}
  private latest={reload:0,view:0}
  private running=false
  // Templates, functions and options are immutable during launch. Reset the
  // complete LRU at generation commit, so entry index is an exact cache key.
  private cache = new Map<number,Uint8Array>()
  readonly state:State
  readonly metrics = {loads:0,projections:0,hits:0,cloneMs:0,projectionMs:0,tableMs:0,encodeMs:0,
    source:undefined as Info["timings"]}
  constructor(private library: Library, private timeout=15_000) {
    this.state={generation:0,sources:[],warnings:[],templates:library.templates.map(t=>t.name),name:library.name}
  }
  start(kind:Operation,serial:number,generation:number,entry=-1) {
    requireInput(serial>this.latest[kind],"Superseded request")
    requireInput(generation===this.state.generation,"Source generation changed")
    if (kind==="view") requireInput(this.active && this.library.templates[entry],"Unavailable view")
    else requireInput(!this.staged,"Reload already running")
    this.latest[kind]=serial
    this.jobs[kind]?.finish("cancelled")
    const job=this.jobs[kind]=new Job(serial,generation,entry)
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
        const {entry}=job
        try {
          let bytes=this.cache.get(entry)
          if (bytes) {
            this.metrics.hits++
            this.cache.delete(entry)
          } else {
            this.metrics.projections++
            const result=await this.active.evaluate(this.library.templates[entry].text,job.flag,this.timeout)
            if (job.status.state!=="pending" || this.jobs.view!==job) continue
            const {bytes:data,...timings}=result
            Object.assign(this.metrics,timings)
            bytes=data
          }
          this.cache.set(entry,bytes)
          if (this.cache.size>2) this.cache.delete(this.cache.keys().next().value!)
          job.bytes=bytes
          job.finish("ready")
        } catch(e) { job.fail(e) }
      }
    } finally { this.running=false }
  }
  cancel(kind:Operation,serial:number) {
    this.latest[kind]=Math.max(serial,this.latest[kind])
    const job=this.jobs[kind]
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
  disconnect() {
    for (const kind of ["view","reload"] as const) this.cancel(kind,this.latest[kind])
    this.jobs={}
    this.latest={reload:0,view:0}
  }
  close() { this.disconnect(); this.active?.dispose() }
}
