import { createHash } from "node:crypto"
import { fileURLToPath } from "node:url"
import { homedir } from "node:os"
import { constants } from "node:fs"
import { open, readdir, realpath, stat } from "node:fs/promises"
import { resolve, dirname, basename } from "node:path"
import { Problem,requireInput } from "./problem.js"
import {checkedFields,type FieldSpec} from "../language/fields.js"
import type {FileSelector} from "../language/reader.js"
import { Store } from "./store.js"
import type { Language, Format } from "./protocol.js"
import type { CaptureSettings } from "../org/entry-model.js"
import type { Settings } from "../org/index.js"

export type Pin = { path: string, canonical: string }
export type Inputs = {
  org: { alias: string, file: Pin, settings?: Settings, key?: string, editable?:boolean, externalCompletion?:boolean }[]
  snapshots: Pin[]
  selection?: {base:string,roots:string[],dir:string,settings?:Settings,collections:Record<string,FileSelector[]>}
}
export type Library = Pick<Language,"libraries"|"today"> & {
  name: string, fieldDefinitions?:FieldSpec[], capture?:CaptureSettings, inputs: Inputs, templates: Store["entries"], store:Store
}

export {Problem,requireInput} from "./problem.js"
function object(v: unknown): v is Record<string,unknown> {
  return typeof v === "object" && !!v && !Array.isArray(v)
}
async function pin(base: string, name: unknown): Promise<Pin> {
  requireInput(typeof name === "string" && name)
  const path = sourcePath(base,name)
  const canonical = await realpath(path)
  requireInput((await stat(canonical)).isFile(), "Expected a regular file")
  return {path,canonical}
}

export async function checked(file: Pin) {
  requireInput(await realpath(file.path) === file.canonical &&
    await realpath(file.canonical) === file.canonical && (await stat(file.canonical)).isFile(),
    "Source path changed. Review the configuration and restart.")
  return file.canonical
}

export async function readText(file: Pin, limit: number, preserveBOM=false) {
  const handle = await open(await checked(file), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const before = await handle.stat({bigint:true})
    requireInput(before.isFile() && before.size <= limit, "Expected a regular file within the size limit")
    const bytes = Buffer.alloc(Number(before.size))
    let pos = 0
    while (pos < bytes.length) {
      const {bytesRead} = await handle.read(bytes,pos,bytes.length-pos)
      requireInput(bytesRead, "File shortened while reading")
      pos += bytesRead
    }
    const after = await handle.stat({bigint:true})
    requireInput(before.ctimeNs === after.ctimeNs && before.size === after.size, "File changed while reading")
    return new TextDecoder("utf-8",{fatal:true,ignoreBOM:preserveBOM}).decode(bytes)
  } finally { await handle.close() }
}

export function sourcePath(base:string,path:string) {
  return path.startsWith("~/") ? resolve(homedir(),path.slice(2)) : resolve(base,path)
}

type Registration = {file:string,settings?:Settings,key?:string,editable?:boolean,externalCompletion?:boolean}
export type Options = {
  org?:Record<string,Registration|string>, snapshots?:string[], settings?:Settings,
  libraries?:Record<string,string>, today?:string, capture?:CaptureSettings,
  collections?:Record<string,FileSelector[]>
}
type Seeds = Options & {
  sourceRoots?:string[], name:string, templates:{name:string,file:string,format?:Format}[], fields?:FieldSpec[]
}

// A launch target is a template or a directory. Never execute or load settings
// found next to an untrusted template. Only the launcher can grant access.
export async function library(path?:string,allow:string[]=[],options:Options={}):Promise<Library> {
  const target=await realpath(path??".")
  const folder=(await stat(target)).isDirectory()
  requireInput(folder || target.endsWith(".reorg"),"Open a .reorg template or a directory")
  const base=folder?target:dirname(target)
  let files:string[]=[]
  if(!folder)files=[basename(target)]
  else if(path!==undefined){
    const modules=new Set(Object.values(options.libraries??{}).map(file=>sourcePath(base,file)))
    files=(await readdir(base,{withFileTypes:true}))
      .filter(f=>f.isFile() && !f.name.startsWith(".") && f.name.endsWith(".reorg") &&
        !modules.has(resolve(base,f.name)))
      .map(f=>f.name).sort()
  }
  const templates=files.map(file=>({name:basename(file,".reorg"),file}))
  const name=folder?basename(base)||"Reorg":templates[0].name
  return openLibrary(base,{...options,name,templates,sourceRoots:[base,...allow]},
    folder?undefined:resolve(base,".reorg-"+basename(target)+".templates"))
}

// Hosts such as the synthetic demos can supply initial templates in memory.
export async function openLibrary(directory:string,config:Seeds,storage?:string):Promise<Library> {
  const base=await realpath(directory)
  const dir=storage??resolve(base,".reorg-local.templates")
  const {org = {}, snapshots = [], templates} = config
  const inputs: Inputs = {org:[], snapshots:[]}
  for (const [alias,raw] of Object.entries(org)) {
    const spec = typeof raw === "string" ? {file:raw} : raw
    requireInput(alias && object(spec))
    requireInput(spec.editable===undefined || typeof spec.editable==="boolean","Expected editable to be a boolean")
    requireInput(spec.externalCompletion===undefined || typeof spec.externalCompletion==="boolean","Expected externalCompletion to be a boolean")
    const source=await pin(base,spec.file)
    if(spec.editable) {
      const st=await stat(source.canonical)
      requireInput(source.path===source.canonical && st.nlink===1 && st.uid===process.getuid?.() && !!(st.mode&0o200),
        "Writable Org inputs must be direct, singly linked files owned and writable by this user")
    }
    inputs.org.push({alias, file:source, editable:spec.editable, externalCompletion:spec.externalCompletion, settings:spec.settings??config.settings,
      key:spec.key})
  }
  for (const name of snapshots) inputs.snapshots.push(await pin(base,name))
  const roots:string[]=[]
  for(const raw of config.sourceRoots??[]) {
    const root=await realpath(sourcePath(base,raw))
    requireInput((await stat(root)).isDirectory(),"Expected a source directory")
    if(!roots.includes(root))roots.push(root)
  }
  inputs.selection={base,roots,dir,settings:config.settings,collections:config.collections??{}}
  const outside=(p:Pin)=>requireInput(!p.canonical.startsWith(dir+"/") && !p.path.startsWith(dir+"/"),
    "Keep inputs and imported templates outside the managed library")
  for(const {file} of inputs.org) outside(file)
  inputs.snapshots.forEach(outside)
  const writable=inputs.org.filter(o=>o.editable).map(o=>o.file.canonical)
  const separate=(p:Pin)=>requireInput(!writable.includes(p.canonical),"Keep writable Org files separate from other workspace inputs")
  for(const path of writable) requireInput(inputs.org.filter(o=>o.file.canonical===path).length===1,"Use one alias per writable Org file")
  inputs.snapshots.forEach(separate)
  const entries = []
  for (const spec of templates) {
    requireInput(object(spec) && typeof spec.name === "string" && spec.name.trim())
    const source=await pin(base,spec.file)
    outside(source)
    separate(source)
    const format=spec.format??(source.path.endsWith(".reorg")?"reorg":"json")
    requireInput(format==="json" || format==="reorg","Unknown template format")
    entries.push({name:spec.name, format,text:await readText(source,1<<20,format==="reorg")})
  }
  // Pin approved library bytes at launch. Reconnecting a projection worker
  // must never cause it to open a path, or implicitly change a dependency.
  const extra=config.libraries??{}
  requireInput(object(extra),"Expected a library map")
  const libraries:NonNullable<Language["libraries"]>=Object.create(null)
  let remaining=4<<20
  const bundled=(path:string)=>fileURLToPath(new URL("../../"+path,import.meta.url))
  for(const [id,path] of Object.entries({org:bundled("libraries/org.reorg"),
    "studio-tools":bundled("examples/proposed/studio-tools.reorg"),...extra})){
    requireInput(/^[a-zA-Z_][a-zA-Z0-9_-]*$/.test(id),"Invalid library alias")
    const source=await pin(base,path)
    outside(source)
    separate(source)
    const text=await readText(source,Math.min(1<<20,remaining),true)
    remaining-=Buffer.byteLength(text)
    libraries[id]={text,revision:createHash("sha256").update(text).digest("hex")}
  }
  const today=config.today
  requireInput(today===undefined || typeof today==="string" && /^\d{4}-\d{2}-\d{2}$/.test(today),"Invalid host date")
  let pinned:string|undefined=today
  const store=new Store(dir,entries)
  let fieldDefinitions:FieldSpec[]
  try {fieldDefinitions=checkedFields(store.loadFields(config.fields??[]))}
  catch(e){throw new Problem("Invalid field definitions · "+String(e))}
  const capture=config.capture??{}
  requireInput(object(capture),"Expected capture destinations")
  for(const [kind,d] of Object.entries(capture)) {
    requireInput(["task","event","note"].includes(kind) && object(d) &&
      Object.keys(d).every(k=>["alias","keyword","parentId"].includes(k)) &&
      inputs.org.some(f=>f.editable && f.alias===d.alias) &&
      (d.keyword===undefined || kind!=="note" && typeof d.keyword==="string" && d.keyword) &&
      (d.parentId===undefined || typeof d.parentId==="string" && d.parentId),"Invalid capture destination")
  }
  // The host can also pin the date programmatically, e.g. for a replay.
  return {name:config.name,fieldDefinitions,capture:capture as CaptureSettings,libraries,inputs,templates:store.entries,store,
    get today():string {return pinned??new Intl.DateTimeFormat("sv-SE").format(new Date())},
    set today(day:string){pinned=day}}
}
