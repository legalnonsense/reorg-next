import type { Operation, Session, State, Status, Table, Ticket } from "../src/workspace/protocol.js"

export class Client {
  private token = ""
  private next = 0
  idleMs = 0
  last = 0
  constructor(private expired:()=>void) {}
  private async post<T>(action:string, data:object):Promise<T> {
    const token=this.token
    const res=await fetch("/api/"+action,{
      method:"POST",headers:{"Content-Type":"application/json","X-Reorg":"1",
        ...(token ? {Authorization:"Bearer "+token} : {})},body:JSON.stringify(data)
    })
    if(token!==this.token) throw new Error("Session changed")
    if(res.status===401) this.expired()
    if(!res.ok) throw new Error((await res.json()).error)
    this.last=Date.now()
    return res.json()
  }
  async pair(code:string) {
    const session=await this.post<Session>("pair",{code:code.trim()})
    this.token=session.token
    this.idleMs=session.idleMs
  }
  state() { return this.post<State>("state",{}) }
  start(kind:Operation,generation:number,entry?:number) {
    const serial=++this.next
    const job=this.post<Ticket>(kind,{serial,generation,entry})
    const done=async()=>{
      const ticket=await job
      for(;;) {
        const status=await this.post<Status>("wait",ticket)
        if (status.state==="pending") continue
        if (status.state==="error") throw new Error(status.message)
        if (status.state==="cancelled") return
        if(kind==="view") return this.post<Table>("result",ticket)
        return
      }
    }
    return {done:done(), cancel:()=>this.post<{generation:number}>("cancel",{serial,kind})}
  }
}
