import {createHash, randomUUID} from "node:crypto"
import {existsSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync} from "node:fs"
import {join} from "node:path"
import {parseDocument} from "../index.js"
import {Problem, requireInput} from "./problem.js"
import type {Mutation,Saved,Format} from "./protocol.js"

const conflict="Template changed outside this session. Revert to disk or use Save As."
const digest=(s:string)=>createHash("sha256").update(s).digest("hex")
function record(id:string,name:string,text:string,format:Format="json"):Saved {
  const native=format==="reorg"
  return {id,name,text,...(native && {format}),revision:digest(JSON.stringify([id,name,text,...(native?[format]:[])]))}
}
const index=(items:Saved[])=>JSON.stringify(items.map(({id,name,format})=>({id,name,format})),null,2)+"\n"
const validId=(id:unknown)=>typeof id==="string" && /^[a-f0-9-]{32,64}$/.test(id)
const validName=(v:unknown):v is string=>typeof v==="string" && !!v.trim() && v.length<=120 && !/[\u0000-\u001f]/.test(v)

function read(path:string) {
  const info=lstatSync(path)
  requireInput(info.isFile() && info.nlink===1 && info.size<=1<<20,"Unsafe or oversized library file")
  return new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(readFileSync(path))
}

function checkDirectory(dir:string) {
  const stat=lstatSync(dir)
  requireInput(stat.isDirectory() && !(stat.mode & 0o077) && stat.uid===process.getuid?.(),
    "Expected a private template directory owned by this user")
}

// The launcher chooses this directory. Browser-supplied names never form a path.
// The index orders the entries. Each document remains raw, directly editable source.
export class Store {
  readonly entries:Saved[]
  private expectedIndex?:string
  private get indexPath(){return join(this.dir,"index.json")}
  private path(id:string,format?:Format){return join(this.dir,id+(format==="reorg"?".reorg":".json"))}

  constructor(readonly dir:string, seeds:{name:string,text:string,format?:Format}[]) {
    requireInput(seeds.every(s=>validName(s.name)),"Expected template names of 1–120 characters without control codes")
    if(existsSync(dir)) checkDirectory(dir)
    if(!existsSync(this.indexPath)) {
      this.entries=seeds.map(({name,text,format},i)=>record(digest(JSON.stringify([i,name])),name,text,format))
      return
    }
    const rows=parseDocument(this.expectedIndex=read(this.indexPath))
    requireInput(Array.isArray(rows),"Invalid managed library index")
    const seen=new Set<string>()
    this.entries=rows.map(row=>{
      requireInput(row && typeof row==="object" && !Array.isArray(row) &&
        typeof row.id==="string" && validId(row.id) && !seen.has(row.id) && validName(row.name),"Invalid library entry")
      seen.add(row.id)
      const format=row.format
      requireInput(format===undefined || format==="json" || format==="reorg","Unknown template format")
      return record(row.id,row.name,read(this.path(row.id,format)),format)
    })
  }

  private fieldText?:string
  private get fieldPath(){return join(this.dir,"fields.json")}
  get fieldRevision(){return digest(this.fieldText??"")}
  loadFields(seed:unknown){
    if(!existsSync(this.fieldPath))return seed
    this.fieldText=read(this.fieldPath)
    return parseDocument(this.fieldText)
  }
  saveFields(defs:import("./protocol.js").FieldSpec[]){
    if(!existsSync(this.dir))mkdirSync(this.dir,{mode:0o700})
    checkDirectory(this.dir)
    const lock=join(this.dir,".writing")
    try {writeFileSync(lock,"",{flag:"wx",mode:0o600})}
    catch {throw new Problem("Template library is busy. Retry when the writer has finished.")}
    try{
      requireInput((existsSync(this.fieldPath)?read(this.fieldPath):undefined)===this.fieldText,
        "Field definitions changed on disk. Restart the launcher and review.")
      const text=JSON.stringify(defs,null,2)+"\n"
      requireInput(Buffer.byteLength(text)<=1<<20,"Field definitions too large")
      this.replace(this.fieldPath,text)
      this.fieldText=text
    }finally{unlinkSync(lock)}
  }

  private replace(path:string,text:string) {
    const tmp=join(this.dir,randomUUID()+".tmp")
    writeFileSync(tmp,text,{mode:0o600,flag:"wx"})
    try { renameSync(tmp,path) }
    catch(e) { unlinkSync(tmp); throw e }
  }

  private writeIndex(items:Saved[]) {
    const text=index(items)
    requireInput(Buffer.byteLength(text)<=1<<20,"Library index too large")
    this.replace(this.indexPath,text)
    this.expectedIndex=text
  }

  mutate(request:Mutation,validated?:string,format?:Format):Saved|null {
    const {id,name,action,revision}=request
    requireInput(validId(id) && validName(name) && typeof revision==="string","Invalid entry or name")
    const i=this.entries.findIndex(e=>e.id===id)
    const current=this.entries[i]
    requireInput(current ? current.revision===revision : action==="save" && !revision,conflict)
    if(current && action==="save") requireInput((current.format??"json")===(format??"json"),"Template format changed")
    if(action==="save") requireInput(validated!==undefined && Buffer.byteLength(validated)<=1<<20,"Expected validated text")
    if(action!=="delete" && action!=="revert")
      requireInput(!this.entries.some(e=>e.id!==id && e.name===name),"That template name is already used")
    if(action==="revert" && this.expectedIndex===undefined && !existsSync(this.indexPath)) return current
    if(!existsSync(this.dir)) mkdirSync(this.dir,{mode:0o700})
    checkDirectory(this.dir)
    const lock=join(this.dir,".writing")
    try { writeFileSync(lock,"",{flag:"wx",mode:0o600}) }
    catch { throw new Problem("Template library is busy. Retry when the writer has finished.") }
    try {
      requireInput((existsSync(this.indexPath)?read(this.indexPath):undefined)===this.expectedIndex,
        "Library membership changed. Copy your draft and restart the launcher.")
      if(this.expectedIndex===undefined){
        // Seed only on first use. Opening a template alone never writes anything.
        for(const seed of this.entries) {
          const path=this.path(seed.id,seed.format)
          if(existsSync(path)) requireInput(read(path)===seed.text,conflict)
          else writeFileSync(path,seed.text,{mode:0o600,flag:"wx"})
        }
        this.writeIndex(this.entries)
      }
      const path=this.path(id,current?.format??format)
      if(current) {
        requireInput(existsSync(path),conflict)
        const disk=record(id,current.name,read(path),current.format)
        if(action==="revert") return this.entries[i]=disk
        requireInput(disk.revision===revision,conflict)
      }
      if(action==="delete") {
        this.writeIndex(this.entries.filter(e=>e.id!==id))
        this.entries.splice(i,1)
        unlinkSync(path)
        return null
      }
      const entry=record(id,name,action==="save"?validated!:current.text,current?.format??format)
      if(!current) {
        writeFileSync(path,entry.text,{mode:0o600,flag:"wx"})
        try { this.writeIndex([...this.entries,entry]) }
        catch(e) { unlinkSync(path); throw e }
        this.entries.push(entry)
      } else if(action==="rename") {
        this.writeIndex(this.entries.map(e=>e.id===id?entry:e))
        this.entries[i]=entry
      } else {
        requireInput(name===current.name,"Rename the entry separately")
        this.replace(path,entry.text)
        this.entries[i]=entry
      }
      return entry
    } finally { unlinkSync(lock) }
  }
}
