import {opendir,realpath,lstat} from "node:fs/promises"
import {basename,dirname,extname,join,matchesGlob,relative,sep} from "node:path"
import {createHash} from "node:crypto"
import type {Snapshot} from "../index.js"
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
  const listings=new Map<string,Snapshot>()
  const metadata=new Map<string,string>()
  const cache=new Map<string,string[]>()
  let work=0
  async function expand({adapter,pattern}:FileSelector){
    const path=sourcePath(base,pattern)
    const key=JSON.stringify([adapter,path])
    const already=cache.get(key)
    if(already)return already
    const listing=adapter==="files"
    const pinned=adapter==="org"?known.has(path):adapter==="json" && json.has(path)
    const ext=listing?"":"."+adapter
    const found:string[]=[]
    const wild=/[*?\[]/
    let prefix=path
    requireInput(pattern.length<=4096,"Source path too long")
    while(wild.test(prefix))prefix=dirname(prefix)
    const authorized=roots.some(root=>inside(root,prefix))
    if(listing){
      requireInput(authorized,"File listings require an authorized folder")
      const root=roots.find(r=>inside(r,prefix))!
      requireInput(!relative(root,path).split(sep).some(name=>name.startsWith(".")),"Hidden paths cannot supply listings")
    }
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
      requireInput(found.length,"No "+(ext||"regular")+" files matched "+pattern)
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
        if(spec.adapter==="files"){
          // Separate the listing from parsed data even when the same path
          // appears in org() or json(). Never open a listed file.
          let alias=metadata.get(path)
          if(!alias){
            requireInput(files.size+listings.size<512,"Too many selected source files")
            const st=await lstat(path)
            requireInput(st.isFile() && await realpath(path)===path,"File changed during listing")
            const key=createHash("sha256").update(path).digest("hex")
            alias="file-"+key.slice(0,20)
            const name=basename(path),folder=dirname(path),extension=extname(path)
            const modified=st.mtime.toISOString()
            listings.set(alias,{adapter:"files",key,revision:modified+":"+st.size,records:[{id:key,
              fields:{title:name,name,path,folder,folders:folder.split(sep).filter(Boolean),size:st.size,
                extension:extension.slice(1),stem:basename(name,extension),modified,modifiedDay:modified.slice(0,10)}}]})
            metadata.set(path,alias)
          }
          selected.add(alias)
          continue
        }
        selected.add(path)
        if(files.has(path))continue
        requireInput(files.size+listings.size<512,"Too many selected source files")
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
  return {extra,listings,paths,listed:[...metadata.keys()],aliases(snapshots:Map<string,string[]>){
    return paths.map(group=>[...new Set(group.flatMap(path=>listings.has(path)?[path]:snapshots.get(path)??files.get(path)!))])
  }}
}

// Only list immediate subfolders. Counts use the same bounded, symlink-free
// selector as the view, without parsing Org files or reading file contents.
export async function browseFolder(inputs:Inputs,folder:string,recursive:boolean,listing:boolean) {
  const policy=inputs.selection
  requireInput(policy && folder && folder.length<=4096,"Choose an authorized folder")
  const {roots,dir}=policy
  const root=roots.find(r=>inside(r,folder))
  requireInput(root && !inside(dir,folder) && !relative(root,folder).split(sep).some(p=>p.startsWith(".")),
    "Choose a folder inside a source root")
  requireInput(!/[*?\[]/.test(folder) && await realpath(folder)===folder,"Unsupported folder or symbolic link")
  const folders:string[]=[]
  let work=0
  for await(const e of await opendir(folder)){
    requireInput(++work<=50000,"Folder too large")
    const child=join(folder,e.name)
    if(e.isDirectory() && !e.name.startsWith(".") && !inside(dir,child)) folders.push(e.name)
  }
  const pattern=join(folder,recursive?"**":"",listing?"*":"*.org")
  try{
    const {paths,listed}=await selectFiles(inputs,[[{adapter:listing?"files":"org",pattern}]])
    const matches=listing?listed:paths[0]
    const writable=new Set(inputs.org.filter(f=>f.editable).map(f=>f.file.canonical))
    const local=(path:string)=>relative(folder,path)
    return {folders:folders.sort(),paths:matches.map(local),editable:listing?[]:matches.filter(p=>writable.has(p)).map(local)}
  }catch(e){
    if(e instanceof Problem && e.message.startsWith("No ") && e.message.includes("files matched"))
      return {folders:folders.sort(),paths:[],editable:[]}
    throw e
  }
}
