import { createServer, type IncomingMessage } from "node:http"
import { randomBytes, timingSafeEqual } from "node:crypto"
import { readFile, readdir } from "node:fs/promises"
import { extname } from "node:path"
import { Coordinator } from "./coordinator.js"
import { Problem, requireInput, type Library } from "./config.js"
import { parseDocument } from "../index.js"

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
async function body(req:IncomingMessage) {
  let size=0
  const chunks:Buffer[]=[]
  for await (const chunk of req) {
    if ((size+=chunk.length)>4096) throw new Problem("Request too large")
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
  let authority="", code="", token="", expires=0, attempts=0, last=0
  function pair() {
    attempts=0
    expires=Date.now()+120_000
    code=randomBytes(18).toString("base64url")
    return code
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
        return file ? send(file.bytes,200,file.type) : send({},404)
      }
      if (req.method!=="POST" || h.origin!=="http://"+authority || req.headersDistinct.origin?.length!==1 ||
        h["content-type"]!=="application/json" || h["x-reorg"]!=="1" ||
        (h["sec-fetch-site"]!==undefined && h["sec-fetch-site"]!=="same-origin")) return deny()
      const pairing=route==="/api/pair"
      const authenticated=()=>token && equal(h.authorization,"Bearer "+token) && Date.now()-last<idleMs
      if (!pairing && !authenticated()) return send({error:"Session expired. Request a new code in the terminal."},401)
      const data=await body(req)
      const only=(...keys:string[])=>requireInput(Object.keys(data).every(k=>keys.includes(k)),"Unknown parameter")
      if (pairing) {
        only("code")
        if (Date.now()>=expires || ++attempts>5 || !equal(data.code,code)) return deny()
        code=""
        coordinator.disconnect()
        token=randomBytes(32).toString("base64url")
        last=Date.now()
        return send({token,idleMs})
      }
      if (!authenticated()) return deny()
      last=Date.now()
      switch(route) {
        case "/api/state": only(); return send(coordinator.state)
        case "/api/cancel":
          only("kind","serial")
          integer(data.serial)
          requireInput(data.kind==="reload" || data.kind==="view")
          return send(coordinator.cancel(data.kind,data.serial))
        case "/api/reload":
        case "/api/view": {
          const view=route==="/api/view"
          only("serial","generation",...(view ? ["entry"] : []))
          integer(data.serial)
          integer(data.generation)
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
  return {url:"http://"+authority, pair, coordinator, close(){
    server.close()
    server.closeAllConnections()
    coordinator.close()
  }}
}
