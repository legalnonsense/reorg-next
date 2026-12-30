import { createServer, type IncomingMessage } from "node:http"
import { randomBytes, timingSafeEqual } from "node:crypto"
import { readFile, readdir } from "node:fs/promises"
import { extname } from "node:path"
import { browseFolder } from "./source-files.js"
import { Coordinator } from "./coordinator.js"
import { Problem, requireInput, type Library } from "./config.js"
import { parseDocument } from "../index.js"
import type {EntryOp} from "../org/entry-model.js"
import type { Mutation, Configuration, Interaction } from "./protocol.js"

const policy = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
const mime:Record<string,string>={".html":"text/html",".css":"text/css",".js":"text/javascript",".svg":"image/svg+xml"}
async function assets() {
  const root=new URL("../web/",import.meta.url)
  const files=new Map<string,{bytes:Buffer,type:string}>()
  for (const file of await readdir(root,{recursive:true})) {
    const type=mime[extname(file)]
    if (type && (file==="index.html" || file.startsWith("assets/") || file==="icon.svg"))
      files.set(file==="index.html" ? "/" : "/"+file,{type,bytes:await readFile(new URL(file,root))})
  }
  return files
}

function equal(a:unknown,b:string) {
  if (typeof a!=="string" || !b) return false
  const bytes=Buffer.from(a)
  return bytes.length===Buffer.byteLength(b) && timingSafeEqual(bytes,Buffer.from(b))
}
async function body(req:IncomingMessage,limit=4096) {
  let size=0
  const chunks:Buffer[]=[]
  for await (const chunk of req) {
    if ((size+=chunk.length)>limit) throw new Problem("Request too large")
    chunks.push(chunk)
  }
  const data=parseDocument(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks)))
  requireInput(data && typeof data==="object" && !Array.isArray(data),"Expected a request object")
  return data
}
function integer(n: unknown): asserts n is number {
  requireInput(typeof n==="number" && Number.isSafeInteger(n) && n>=0,"Invalid number")
}

export async function serve(library:Library) {
  const files=await assets()
  const coordinator=new Coordinator(library)
  const idleMs=60*60*1000
  let authority="", invite="", token="", expires=0, attempts=0, last=0
  function openUrl() {
    attempts=0
    expires=Date.now()+120_000
    invite=randomBytes(18).toString("base64url")
    // The fragment stays out of the initial HTTP request.
    return "http://"+authority+"/#open="+invite
  }

  const server=createServer({requestTimeout:10_000,headersTimeout:8_000},async(req,res)=>{
    const route=req.url ?? ""
    res.setHeader("Cache-Control","no-store")
    res.setHeader("Referrer-Policy","no-referrer")
    res.setHeader("Content-Security-Policy",policy)
    res.setHeader("X-Content-Type-Options","nosniff")
    res.setHeader("Cross-Origin-Resource-Policy","same-origin")
    const send=(value:unknown,status=200,type="application/json")=>{
      res.writeHead(status,{"Content-Type":type+"; charset=utf-8"})
      res.end(value instanceof Uint8Array ? value : JSON.stringify(value))
    }
    const deny=()=>send({error:"Request denied"},403)
    try {
      const h=req.headers
      if (h.host!==authority || req.headersDistinct.host?.length!==1) return deny()
      if (req.method==="GET") {
        const file=files.get(route)
        if(!file) return send({},404)
        if(route==="/"){
          const nonce=randomBytes(24).toString("base64")
          res.setHeader("Content-Security-Policy",policy.replace("style-src 'self'","style-src 'self' 'nonce-"+nonce+"'"))
          return send(Buffer.from(file.bytes.toString().replace("<head>",'<head><meta name="style-nonce" content="'+nonce+'">')),200,file.type)
        }
        return send(file.bytes,200,file.type)
      }
      if (req.method!=="POST" || h.origin!=="http://"+authority || req.headersDistinct.origin?.length!==1 ||
        h["content-type"]!=="application/json" || h["x-reorg"]!=="1" ||
        (h["sec-fetch-site"]!==undefined && h["sec-fetch-site"]!=="same-origin")) return deny()
      const opening=route==="/api/session"
      const authenticated=()=>token && equal(h.authorization,"Bearer "+token) && Date.now()-last<idleMs
      if (!opening && !authenticated()) return send({error:"Session expired. Open a fresh link from the Reorg terminal."},401)
      const data=await body(req,route==="/api/fields" || route==="/api/view" || route==="/api/org/check" || route==="/api/org/save" ? 8*(1<<20) : 4096)
      const only=(...keys:string[])=>requireInput(Object.keys(data).every(k=>keys.includes(k)),"Unknown parameter")
      if (opening) {
        only("invite")
        if (Date.now()>=expires || ++attempts>5 || !equal(data.invite,invite)) return deny()
        invite=""
        coordinator.disconnect()
        token=randomBytes(32).toString("base64url")
        last=Date.now()
        return send({token,idleMs})
      }
      if (!authenticated()) return deny()
      last=Date.now()
      switch(route) {
        case "/api/state": only(); return send(coordinator.state)
        case "/api/folder":{
          only("folder","recursive","listing")
          requireInput(typeof data.folder==="string" && typeof data.recursive==="boolean" && typeof data.listing==="boolean")
          return send(await browseFolder(library.inputs,data.folder,data.recursive,data.listing))
        }
        case "/api/fields": {
          only("generation","revision","mode","defs","alias","index","target","template")
          integer(data.generation)
          requireInput(typeof data.revision==="string" && (data.mode==="inspect" || data.mode==="preview" || data.mode==="save"))
          if(data.alias!==undefined)requireInput(typeof data.alias==="string")
          if(data.index!==undefined)integer(data.index)
          if(data.template!==undefined)requireInput(typeof data.template==="string" && Buffer.byteLength(data.template)<=1<<20)
          const t=data.target
          if(t!==undefined){
            requireInput(t && typeof t==="object" && !Array.isArray(t) && typeof t.key==="string" && typeof t.base==="string")
            integer(t.row)
          }
          return send(await coordinator.fields(data as import("./protocol.js").FieldRequest))
        }
        case "/api/org/capture": {
          only("generation","alias")
          integer(data.generation)
          requireInput(typeof data.alias==="string")
          return send(coordinator.captureTicket(data.generation,data.alias))
        }
        case "/api/org/open": {
          integer(data.generation)
          if(typeof data.alias==="string"){
            only("generation","alias")
            const entry=await coordinator.openEntry(data.generation,data.alias)
            return authenticated()?send(entry):deny()
          }
          only("generation","base","row","key")
          integer(data.row)
          requireInput(typeof data.base==="string" && typeof data.key==="string")
          const entry=await coordinator.openEntry(data.generation,{base:data.base,row:data.row,key:data.key})
          return authenticated()?send(entry):deny()
        }
        case "/api/org/check":
        case "/api/org/save": {
          only("generation","token","op")
          integer(data.generation)
          const x=data.op
          requireInput(typeof data.token==="string" && x && typeof x==="object" && !Array.isArray(x))
          const create=x.kind==="create",edit=x.kind==="update",move=x.kind==="move"
          const capture=x.kind==="capture",task=x.kind==="task"
          requireInput(create || edit || move || x.kind==="delete" || capture || task)
          const keys=["kind",...(create||edit?["text"]:[]),...(create||move||capture?["to"]:[]),
            ...(capture?["type","title","keyword","day","time"]:[]),...(task?["action","value","index"]:[])]
          if(capture) requireInput(["task","event","note"].some(k=>x.type===k) &&
            [x.title,x.keyword,x.day,x.time].every(v=>typeof v==="string" && v.length<=4096))
          if(task){
            requireInput(["complete","priority","scheduled","deadline","active"].some(k=>x.action===k) &&
              typeof x.value==="string" && x.value.length<=256)
            if(x.action==="active") integer(x.index)
            else requireInput(x.index===undefined)
          }
          requireInput(Object.keys(x).every(k=>keys.includes(k)))
          if(create || edit) requireInput(typeof x.text==="string" && Buffer.byteLength(x.text)<=1<<20)
          if(create || move || capture){
            const d=x.to
            requireInput(d && typeof d==="object" && !Array.isArray(d) && typeof d.alias==="string" &&
              typeof d.revision==="string" && ["end","before","after","child"].some(k=>d.where===k) &&
              (d.where==="end"?d.anchor===undefined:typeof d.anchor==="string") &&
              Object.keys(d).every(k=>["alias","revision","where","anchor"].includes(k)))
          }
          const change={token:data.token,generation:data.generation,op:x as EntryOp}
          const response=route.endsWith("check")?await coordinator.checkEntry(change):await coordinator.saveEntry(change)
          return authenticated()?send(response):deny()
        }
        case "/api/org/history": {
          only("generation","direction")
          integer(data.generation)
          requireInput(data.direction==="undo" || data.direction==="redo")
          const result=await coordinator.orgHistory(data.generation,data.direction)
          return authenticated()?send(result):deny()
        }
        case "/api/templates": {
          only("action","id","revision","name","job","version")
          requireInput(["save","rename","delete","revert"].some(a=>a===data.action))
          requireInput(typeof data.id==="string" && typeof data.name==="string" && typeof data.revision==="string")
          return send(coordinator.mutate(data as Mutation))
        }
        case "/api/cancel":
          only("kind","serial")
          integer(data.serial)
          requireInput(data.kind==="reload" || data.kind==="view")
          return send(coordinator.cancel(data.kind,data.serial))
        case "/api/reload":
        case "/api/view": {
          const view=route==="/api/view"
          only("serial","generation",...(view ? ["entry","draft","interaction"] : []))
          integer(data.serial)
          integer(data.generation)
          if(view && data.interaction!==undefined){
            const x=data.interaction
            requireInput(!data.draft && data.entry===undefined && x && typeof x==="object" && !Array.isArray(x) &&
              typeof x.base==="string" && Number.isSafeInteger(x.row) && Number(x.row)>=-1 && typeof x.key==="string")
            const keys=["base","row","key",...("command" in x?["command"]:["cursor","end","sample"])]
            requireInput(Object.keys(x).every(k=>keys.includes(k)))
            if ("command" in x) requireInput(typeof x.command==="string")
            else {
              integer(x.cursor)
              integer(x.end)
              requireInput(x.end>=x.cursor)
              if (x.sample!==undefined) {
                requireInput(x.sample && typeof x.sample==="object" && !Array.isArray(x.sample) && typeof x.sample.alias==="string")
                requireInput(Object.keys(x.sample).every(k=>k==="alias" || k==="index"))
                integer(x.sample.index)
              }
            }
            return send(coordinator.start("view",data.serial,data.generation,-1,undefined,x as Interaction))
          }
          if(view && data.draft!==undefined) {
            const d=data.draft
            requireInput(data.entry===undefined && d && typeof d==="object" && !Array.isArray(d) &&
              Object.keys(d).every(k=>["text","id","version","format","config"].includes(k)) &&
              typeof d.text==="string" && typeof d.id==="string" && d.id.length>0 && d.id.length<=64,"Invalid draft")
            requireInput(d.format===undefined || d.format==="json" || d.format==="reorg")
            if (d.config!==undefined) {
              const config=d.config
              requireInput(d.format==="reorg" && config && typeof config==="object" &&
                !Array.isArray(config) && Buffer.byteLength(JSON.stringify(config))<=256*1024)
              for(const [name,value] of Object.entries(config)) {
                if(name==="schema") requireInput(typeof value==="string")
                else requireInput(["defaults","params","state"].includes(name) &&
                  value && typeof value==="object" && !Array.isArray(value))
              }
            }
            integer(d.version)
            return send(coordinator.start("view",data.serial,data.generation,-1,{id:d.id,text:d.text,version:d.version,format:d.format,config:d.config as Configuration|undefined}))
          }
          const entry=view ? data.entry : 0
          integer(entry)
          return send(coordinator.start(view?"view":"reload",data.serial,data.generation,entry))
        }
        case "/api/wait":
        case "/api/result": {
          only("job")
          requireInput(typeof data.job==="string")
          if (route==="/api/result") return send(coordinator.result(data.job))
          const status=await coordinator.wait(data.job)
          return authenticated() ? send(status) : deny()
        }
        default:return send({},404)
      }
    } catch(e) {
      return send({error:e instanceof Problem ? e.message : "Invalid request"},400)
    }
  })
  await new Promise<void>((resolve,reject)=>{
    server.once("error",reject)
    server.listen(0,"127.0.0.1",resolve)
  })
  const address=server.address()
  if (!address || typeof address==="string") throw new Problem("Could not bind loopback")
  authority="127.0.0.1:"+address.port
  return {url:"http://"+authority, openUrl, coordinator, close(){
    server.close()
    server.closeAllConnections()
    coordinator.close()
  }}
}
