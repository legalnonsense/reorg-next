import type {EntryChange,OpenEntry,EntryForm,OrgResult} from "../src/org/entry-model.js"
import type { Target,Operation, Session, State, Status, Table, Ticket, DraftInput, Mutation, Saved, Interaction } from "../src/workspace/protocol.js"

export class Rejected extends Error {}

export class Client {
  private token = ""
  private next = 0
  idleMs = 0
  last = 0
  constructor(private expired:()=>void) {}
  private async post<T>(action:string, data:object,signal?:AbortSignal):Promise<T> {
    const token=this.token
    const res=await fetch("/api/"+action,{
      method:"POST",signal,headers:{"Content-Type":"application/json","X-Reorg":"1",
        ...(token ? {Authorization:"Bearer "+token} : {})},body:JSON.stringify(data)
    })
    if(token!==this.token) throw new Error("Session changed")
    if(res.status===401) this.expired()
    if(!res.ok) throw new Rejected((await res.json()).error)
    this.last=Date.now()
    return res.json()
  }
  async open(invite:string) {
    this.token=""
    const session=await this.post<Session>("session",{invite})
    this.token=session.token
    this.idleMs=session.idleMs
  }
  folder(folder:string,recursive:boolean,listing:boolean){
    return this.post<import("../src/workspace/protocol.js").FolderReport>("folder",{folder,recursive,listing})
  }
  state() { return this.post<State>("state",{}) }
  fields(data:import("../src/workspace/protocol.js").FieldRequest){
    return this.post<import("../src/workspace/protocol.js").FieldReport>("fields",data)
  }
  captureTicket(generation:number,alias:string){return this.post<{token:string}>("org/capture",{generation,alias})}
  openEntry(generation:number,target:Target|string) {
    return this.post<OpenEntry>("org/open",{generation,...(typeof target==="string"?{alias:target}:target)})
  }
  checkEntry(change:EntryChange){return this.post<EntryForm>("org/check",change)}
  // Reconcile a missing acknowledgement. Never replay a mutation.
  private async write(route:string,data:{generation:number},request:string) {
    try {return await this.post<OrgResult>(route,data)}
    catch(e){
      if(e instanceof Rejected) throw e
      const state=await this.state().catch(()=>undefined)
      const receipt=state?.orgReceipt
      if(receipt?.request===request && receipt.result.generation===data.generation+1 &&
         receipt.result.generation===state?.generation) return receipt.result
      throw new Error("Write outcome uncertain. Reload and compare before saving again.")
    }
  }
  saveEntry(change:EntryChange){return this.write("org/save",change,change.token)}
  history(generation:number,direction:"undo"|"redo"){
    const data={generation,direction}
    return this.write("org/history",data,direction)
  }
  mutate(request:Mutation) { return this.post<Saved|null>("templates",request) }
  start(kind:Operation,generation:number,draft?:DraftInput,interaction?:Interaction) {
    const serial=++this.next
    const controller=new AbortController()
    const job=this.post<Ticket>(kind,{serial,generation,draft,interaction},controller.signal)
    const done=async()=>{
      const ticket=await job
      for(;;) {
        const status=await this.post<Status>("wait",ticket,controller.signal)
        if (status.state==="pending") continue
        if (status.state==="error") throw Object.assign(new Error(status.message),{diagnostic:status.diagnostic,issue:status.issue})
        if (status.state==="cancelled") return
        if(kind==="view") {
          const table=await this.post<Table>("result",ticket,controller.signal)
          return {...table,selection:status.selection}
        }
        return
      }
    }
    return {done:done(), job, cancel:()=>{
      controller.abort()
      return this.post<{generation:number}>("cancel",{serial,kind})
    }}
  }
}
