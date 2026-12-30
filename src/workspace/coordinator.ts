import { Worker, MessageChannel } from "node:worker_threads"
import { randomUUID } from "node:crypto"
import type { Library, Inputs } from "./config.js"
import { Problem, requireInput } from "./config.js"
import type { DraftInput, Mutation, Operation, State, Status, Interaction, Configuration, Language } from "./protocol.js"
import { standard } from "../expressions.js"
import {applies,checkedFields} from "../language/fields.js"
import type {FieldRequest,FieldReport,FieldJob,Target} from "./protocol.js"
import type {EntryRef,EntryChange,OpenEntry,EntryForm,OrgResult} from "../org/entry-model.js"
import type {Plan} from "../org/entries.js"
import type {Request} from "./entry-provider.js"
import {writeOrg,writable} from "./write-org.js"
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
type Targets=({ref:EntryRef,handle:string}|null)[]
type Picks=({handle:string,alias:string,id:string|number}|null)[]
type Packed={picks?:Picks,bytes:Uint8Array,config?:Configuration,targets?:Targets}
type Publication={picks?:Picks,job:string,draft:DraftInput,targets?:Targets}
type SavedEdit={changes:Plan["changes"],label:string}
type Result = Packed & { projectionMs:number, tableMs:number, encodeMs:number}

class Generation {
  readonly source:Worker
  private projection?:Worker
  private reading=true
  private retired=false
  cloneMs=0
  constructor(inputs:Inputs,today:string|undefined,plan?:Plan) {
    this.source=worker("./source.js",{inputs,plan,today})
  }
  provide<T>(request:Request|FieldJob):Promise<T> {
    const {port1,port2}=new MessageChannel()
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{port1.close();reject(new Problem("Entry check timed out"))},45000)
      port1.once("message",({value,error})=>{
        clearTimeout(timer)
        port1.close()
        if(error) reject(new Problem(error))
        else resolve(value)
      })
      port1.once("close",()=>{clearTimeout(timer);reject(new Problem("Source worker expired"))})
      if("mode" in request){
        requireInput(this.projection && this.projection.threadId!==-1,"Projection worker expired. Reload sources.")
        this.projection.postMessage({inspect:request,reply:port2},[port2])
      }else this.source.postMessage({request,reply:port2},[port2])
    })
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
  private dynamic=false
  needsSelection(draft:DraftInput){
    return this.dynamic || (draft.format==="reorg" && /\b(?:org|json|files|collection)\s*[(\/]/.test(draft.text))
  }
  async select(draft:DraftInput){
    const text=draft.format==="reorg"?draft.text:""
    this.source.postMessage({select:text})
    const data=await receive<Info & {changed?:boolean,dynamic?:boolean}>(this.source,90_000)
    if(!data.changed)return
    this.dynamic=!!data.dynamic
    void this.projection?.terminate()
    this.projection=undefined
    return data
  }
  async evaluate(draft:DraftInput, flag:Int32Array, timeout:number, env:Pick<Language,"libraries"|"today"|"fieldDefinitions">,interaction?:Interaction) {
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
  previous?:Publication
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
  private selectionChanged=false
  // Generation commits clear this LRU. Capture exact text before queueing.
  private cache = new Map<string,Packed>()
  private published?:Publication
  private opened?:{alias:string,token:string,ref?:EntryRef,capture?:boolean}
  private past:SavedEdit[]=[]
  private future:SavedEdit[]=[]
  private writing=false
  private inspecting=false
  private session=0
  readonly state:State
  readonly metrics = {loads:0,projections:0,hits:0,cloneMs:0,projectionMs:0,tableMs:0,encodeMs:0,
    source:undefined as Info["timings"]}
  constructor(private library: Library, private timeout=15_000) {
    this.state={roots:library.inputs.selection?.roots,libraryFolder:library.inputs.selection?.roots.length?library.store.dir:undefined,fieldDefinitions:library.fieldDefinitions,fieldRevision:library.store?.fieldRevision,capture:library.capture,libraries:library.libraries,today:library.today,generation:0,sources:[],warnings:[],templates:library.templates,name:library.name,
      functions:Object.entries({...standard,...functions}).map(([name,f])=>({name,description:f.description,
        signature:name+"("+[...f.args,...(f.rest?["..."+f.rest]:[])].join(", ")+") → "+f.returns}))}
  }
  start(kind:Operation,serial:number,generation:number,entry=-1,draft?:DraftInput,interaction?:Interaction) {
    requireInput(!this.writing,"Saving an Org edit")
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
    this.opened=undefined
    if (kind==="view" && !interaction) this.published=undefined
    this.latest[kind]=serial
    this.jobs[kind]?.finish("cancelled")
    const job=this.jobs[kind]=new Job(serial,generation,draft,interaction)
    if(interaction) job.previous=this.published
    if (kind==="reload") void this.reload(job)
    else void this.pump()
    return {job:job.id}
  }
  private async reload(job:Job) {
    const today=this.library.today
    const next=this.staged=new Generation(this.library.inputs,today)
    this.metrics.loads++
    try {
      const data=await next.load()
      if (this.staged!==next || job.status.state!=="pending") return
      this.publish(next,data)
      this.state.today=today
      this.clearHistory()
      job.status.generation=this.state.generation
      job.finish("ready")
    } catch(e) { job.fail(e) }
    finally {
      if (this.staged===next) this.staged=undefined
      if (this.active!==next) next.dispose()
    }
  }
  private publish(next:Generation,data:Info) {
    this.jobs.view?.finish("cancelled")
    delete this.jobs.view
    this.active?.dispose()
    this.active=next
    this.published=undefined
    this.opened=undefined
    this.cache.clear()
    this.metrics.cloneMs=next.cloneMs
    this.metrics.source=data.timings
    this.selectionChanged=false
    this.state.sources=data.info
    this.state.warnings=data.warnings
    this.state.generation++
  }
  private clearHistory() {
    this.past=[]
    this.future=[]
    this.state.history={}
    this.state.orgReceipt=undefined
  }
  private available(generation:number) {
    requireInput(!this.writing && !this.staged && this.jobs.view?.status.state!=="pending","Workspace is busy")
    requireInput(generation===this.state.generation && this.active,"Source generation expired. Reload and review.")
    return this.active
  }
  // Capture already has the file's metadata. It needs no placeholder parse
  // and never needs to download the workspace-wide refile picker.
  captureTicket(generation:number,alias:string) {
    this.available(generation)
    writable(this.library.inputs,alias)
    const token=randomUUID()
    this.opened={alias,token,capture:true}
    return {token}
  }
  async fields(request:FieldRequest) {
    const active=this.available(request.generation),session=this.session
    requireInput(request.revision===this.state.fieldRevision,"Field definitions changed. Reopen Fields.")
    const target=request.target
    const pick=target?this.published?.picks?.[target.row]:undefined
    if(target)requireInput(this.published?.job===target.base && pick && pick.handle===target.key,"Choose a current result row")
    let defs=this.state.fieldDefinitions
    if(request.mode!=="inspect"){
      try{
        defs=checkedFields(request.defs)
        if(request.mode==="save")for(const d of defs){
          const affected=this.state.sources.filter(s=>applies(d,s))
          requireInput(affected.length,"No source matches ."+d.name)
          for(const s of affected)requireInput(!s.fields.some(p=>p.length===1 && p[0]===d.name),
            "Field ."+d.name+" already exists on "+s.alias)
        }
      }
      catch(e){throw new Problem(String(e))}
    }
    const data=await active.provide<FieldReport>({...request,alias:pick?.alias??request.alias,id:pick?.id,defs,today:this.state.today})
    requireInput(this.available(request.generation)===active && this.session===session && request.revision===this.state.fieldRevision,"Stale field request")
    if(request.mode==="save"){
      this.library.store.saveFields(defs!)
      this.state.fieldDefinitions=defs
      this.state.fieldRevision=this.library.store.fieldRevision
      this.jobs.view?.finish("cancelled")
      delete this.jobs.view
      this.opened=undefined
      this.published=undefined
      this.cache.clear()
      this.state.generation++
    }
    return data
  }
  async openEntry(generation:number,target:Target|string):Promise<OpenEntry> {
    const active=this.available(generation)
    let ref:EntryRef|undefined
    if(typeof target!=="string") {
      const item=this.published?.targets?.[target.row]
      requireInput(this.published?.job===target.base && item && item.handle===target.key,
        "Select an editable Org occurrence in the current view.")
      ref=item.ref
    }
    const alias=typeof target==="string"?target:ref!.alias
    writable(this.library.inputs,alias)
    const token=randomUUID()
    this.opened={token,alias,ref}
    const data=await active.provide<Pick<OpenEntry,"form"|"children"|"files">>({action:"open",ref,alias})
    requireInput(this.opened?.token===token && active===this.active,"Entry selection expired")
    return {token,generation,ref,alias,...data}
  }
  private ticket(change:EntryChange) {
    const active=this.available(change.generation)
    requireInput(this.opened && this.opened.token===change.token,"Entry selection expired. Reopen it.")
    requireInput(!this.opened.capture || change.op.kind==="capture","Capture ticket requires a capture")
    return {active,...this.opened}
  }
  async checkEntry(change:EntryChange) {
    const {active,alias,ref}=this.ticket(change)
    requireInput(!this.inspecting,"An entry is already being checked.")
    this.inspecting=true
    try {
      const form=await active.provide<EntryForm>({action:"check",op:change.op,ref,alias})
      this.ticket(change)
      return form
    } finally {this.inspecting=false}
  }
  async saveEntry(change:EntryChange) {
    const {active,alias,ref}=this.ticket(change)
    return this.commitOrg(change.generation,change.token,async()=>{
      const plan=await active.provide<Plan>({action:"prepare",op:change.op,alias,ref})
      requireInput(this.opened?.token===change.token,"Session changed")
      const action=change.op.kind==="task"?
        {complete:"completion",scheduled:"schedule",deadline:"deadline",active:"event date",priority:"priority"}[change.op.action]:
        {capture:"capture",update:"edit",create:"new entry",delete:"subtree deletion",move:"subtree move"}[change.op.kind]
      return {plan,label:action+" · "+plan.changes.map(c=>c.alias).join(", ")}
    })
  }
  async orgHistory(generation:number,direction:"undo"|"redo") {
    return this.commitOrg(generation,direction,async()=>{
      const item=(direction==="undo"?this.past:this.future).at(-1)
      requireInput(item,"No saved change to "+direction)
      const changes=direction==="undo"?[...item.changes].reverse().map(({alias,before,after})=>
        ({alias,before:after,after:before})):item.changes
      return {plan:{changes,layout:{}},label:item.label}
    },direction)
  }
  private async commitOrg(generation:number,request:string,prepare:()=>Promise<{plan:Plan,label:string}>,direction?:"undo"|"redo"):Promise<OrgResult> {
    const active=this.available(generation),session=this.session
    this.writing=true
    let next:Generation|undefined
    try {
      const {plan,label}=await prepare()
      requireInput(this.session===session && this.active===active,"Session changed")
      for(const c of plan.changes) writable(this.library.inputs,c.alias)
      requireInput(plan.changes.some(c=>!Buffer.from(c.before).equals(c.after)),"No change to save.")
      // Parse and stage the entire replacement generation before touching disk.
      next=new Generation(this.library.inputs,this.state.today,plan)
      this.metrics.loads++
      const data=await next.load()
      requireInput(this.session===session && this.active===active && generation===this.state.generation,"Session changed")
      writeOrg(this.library.inputs,plan.changes)
      this.publish(next,data)
      if(direction==="undo") this.future.push(this.past.pop()!)
      else if(direction==="redo") this.past.push(this.future.pop()!)
      else {
        this.future=[]
        this.past.push({changes:plan.changes,label})
        const size=()=>this.past.reduce((n,h)=>n+h.changes.reduce((m,c)=>m+c.before.length+c.after.length,0),0)
        while(this.past.length>20 || size()>64<<20) this.past.shift()
      }
      const history=this.state.history={undo:this.past.at(-1)?.label,redo:this.future.at(-1)?.label}
      const result={generation:this.state.generation,history,message:(direction==="undo"?"Undid ":direction==="redo"?"Redid ":"Saved ")+label}
      this.state.orgReceipt={request,result}
      return result
    } finally {
      if(next && this.active!==next) next.dispose()
      this.writing=false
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
          if(!job.interaction && this.active.needsSelection(draft)){
            const generation=this.active
            const data=await generation.select(draft)
            if(this.active!==generation)continue
            if(data){
              this.cache.clear()
              this.state.sources=data.info
              this.state.warnings=data.warnings
              this.selectionChanged=true
            }
            if(job.status.state!=="pending" || job!==this.jobs.view)continue
          }
          let packed=!job.interaction?this.cache.get(entry):undefined
          if (packed) {
            this.metrics.hits++
            this.cache.delete(entry)
          } else {
            this.metrics.projections++
            const {libraries,today,fieldDefinitions}=this.state
            const result=await this.active.evaluate(draft,job.flag,this.timeout,
              {libraries,today,fieldDefinitions},job.interaction)
            if (job.status.state!=="pending" || this.jobs.view!==job) continue
            const {bytes,config,targets,picks,...timings}=result
            Object.assign(this.metrics,timings)
            packed={bytes,config,targets,picks}
          }
          // A stateful view comes back with its effective configuration.
          // A command's input key must never cache its new state.
          if (!job.interaction || packed.config) {
            const config=packed.config
            const stateful=config && (config.schema!=="[]" || Object.keys(config.defaults??{}).length)
            this.cache.set(stateful?key(config):entry,packed)
            if (this.cache.size>2) this.cache.delete(this.cache.keys().next().value!)
          }
          if (packed.config || !job.interaction) this.published={job:job.id,targets:packed.targets,picks:packed.picks,draft:{...draft,config:packed.config}}
          job.bytes=packed.bytes
          job.finish("ready")
          if(this.selectionChanged)job.status.selection={sources:this.state.sources,warnings:this.state.warnings}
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
      this.published=job.previous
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
    this.session++
    this.opened=undefined
    this.clearHistory()
    for (const kind of ["view","reload"] as const) this.cancel(kind,this.latest[kind])
    this.jobs={}
    this.published=undefined
    this.latest={reload:0,view:0}
  }
  close() { this.disconnect(); this.active?.dispose() }
}
