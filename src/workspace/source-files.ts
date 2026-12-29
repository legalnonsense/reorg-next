import {opendir,realpath,lstat} from "node:fs/promises"
import {basename,dirname,join,matchesGlob,relative,sep} from "node:path"
import {createHash} from "node:crypto"
import type {FileSelector} from "../language/reader.js"
import {Problem,requireInput,sourcePath,type Inputs} from "./config.js"

const inside=(root:string,path:string)=>{
  const rel=relative(root,path)
  return rel!==".." && !rel.startsWith(".."+sep)
}

// Resolve only literal selectors. Never pass a template pattern to a shell or
// traverse symlinks. Explicitly registered files retain their alias and settings.
export async function selectFiles(inputs:Inputs,groups:FileSelector[][]) {
  const policy=inputs.selection
  requireInput(policy,"File selectors require an authorized workspace")
  const {base,roots,dir,collections}=policy
  const extra:Inputs={org:[],snapshots:[]}
  const known=new Map(inputs.org.map(s=>[s.file.canonical,s.alias]))
  const json=new Set(inputs.snapshots.map(s=>s.canonical))
  const files=new Map<string,string[]>()
  const cache=new Map<string,string[]>()
  let work=0
  async function expand({adapter,pattern}:FileSelector){
    const path=sourcePath(base,pattern)
    const key=JSON.stringify([adapter,path])
    const already=cache.get(key)
    if(already)return already
    const pinned=adapter==="org"?known.has(path):json.has(path)
    const ext="."+adapter
    const found:string[]=[]
    const wild=/[*?\[]/
    let prefix=path
    requireInput(pattern.length<=4096,"Source path too long")
    while(wild.test(prefix))prefix=dirname(prefix)
    const authorized=roots.some(root=>inside(root,prefix))
    // Without a directory grant, match only the already authorized files.
    if(!authorized){
      for(const candidate of adapter==="org"?known.keys():json) {
        if(candidate===path || (candidate.endsWith(ext) &&
            (dirname(candidate)===path || matchesGlob(candidate,path))))found.push(candidate)
      }
      requireInput(found.length,"No authorized match for "+pattern+". Register the file or grant a source root.")
    }else if(pinned)found.push(path)
    else {
      const seen=new Set<string>()
      async function scan(current:string,parts:string[]){
        const state=JSON.stringify([current,parts.length])
        if(seen.has(state))return
        seen.add(state)
        requireInput(++work<=50000 && seen.size<=4096,"Source search too broad")
        requireInput(!inside(dir,current) && !current.split(sep).some(p=>p.startsWith(".reorg-")&&p.endsWith(".templates")),
          "Managed template directories cannot supply data")
        requireInput(await realpath(current)===current,"Source paths must not traverse symbolic links")
        const st=await lstat(current)
        if(!parts.length && st.isFile()){
          requireInput(current.endsWith(ext),"Expected a "+ext+" file")
          found.push(current)
          return
        }
        requireInput(st.isDirectory(),"Expected a source directory")
        const [part,...rest]=parts.length?parts:["*"+ext]
        if(part==="**" && rest.length)await scan(current,rest)
        const entries=await opendir(current)
        for await(const e of entries){
          requireInput(++work<=50000,"Source search too broad")
          if(e.name.startsWith(".") || e.isSymbolicLink())continue
          const child=join(current,e.name)
          if(part==="**" && e.isDirectory())await scan(child,parts)
          else if(matchesGlob(e.name,part)){
            if(rest.length && e.isDirectory())await scan(child,rest)
            else if(!rest.length && e.isFile() && child.endsWith(ext))found.push(child)
          }
        }
      }
      try {await scan(prefix,relative(prefix,path).split(sep).filter(Boolean))}
      catch(e){if(e instanceof Problem)throw e;throw new Problem("Cannot read source "+pattern)}
      requireInput(found.length,"No "+ext+" files matched "+pattern)
    }
    const sorted=[...new Set(found)].sort()
    cache.set(key,sorted)
    return sorted
  }
  let patterns=0
  function* selectors(group:FileSelector[]){
    for(const spec of group){
      if(spec.adapter==="collection"){
        requireInput(Object.hasOwn(collections,spec.pattern),"Unknown source collection "+spec.pattern)
        yield* collections[spec.pattern]
      }else yield spec
    }
  }
  const paths:string[][]=[]
  for(const group of groups){
    const selected=new Set<string>()
    for(const spec of selectors(group)){
      requireInput(++patterns<=256,"Too many source patterns")
      for(const path of await expand(spec)){
        selected.add(path)
        if(files.has(path))continue
        requireInput(files.size<512,"Too many selected source files")
        const file={path,canonical:path}
        if(spec.adapter==="org"){
          // Stable even when two directories contain the same basename.
          const alias=known.get(path)??basename(path)+"-"+createHash("sha256").update(path).digest("hex").slice(0,12)
          if(!known.has(path))extra.org.push({alias,file,settings:policy.settings})
          files.set(path,[alias])
        }else{
          if(!json.has(path))extra.snapshots.push(file)
          files.set(path,[])
        }
      }
    }
    paths.push([...selected])
  }
  return {extra,aliases(snapshots:Map<string,string[]>){
    return paths.map(group=>[...new Set(group.flatMap(path=>snapshots.get(path)??files.get(path)!))])
  }}
}
