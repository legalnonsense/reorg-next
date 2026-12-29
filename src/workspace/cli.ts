import {parseArgs} from "node:util"
import {library, Problem, requireInput, type Options, type Library} from "./config.js"
import {serve} from "./server.js"

export const usage=`Usage: npm run workspace -- [TEMPLATE.reorg | DIRECTORY] [options]
  --allow-source DIRECTORY      Permit another read-only source directory
  --org ALIAS=FILE              Register an Org file
  --edit ALIAS=FILE             Register an editable Org file
  --inherit NAME,NAME           Inherit Org properties (* for all)
  --external-completion ALIAS   Require Emacs for task completion
  --capture KIND=ALIAS[:KEYWORD[:PARENT_ID]]
  --collection NAME=org:GLOB    Define a shared collection (also json:GLOB)
  --snapshot FILE               Register JSON data
  --library NAME=FILE           Register a Reorg library
  --today YYYY-MM-DD            Pin the host date`

function pair(arg:string) {
  const i=arg.indexOf("=")
  requireInput(i>0 && i<arg.length-1,"Expected NAME=VALUE")
  return [arg.slice(0,i),arg.slice(i+1)]
}

export async function fromArgs(args:string[]){
  const many={type:"string",multiple:true} as const
  const parse=()=>parseArgs({args,allowPositionals:true,options:{
    "allow-source":many,org:many,edit:many,"external-completion":many,
    inherit:{type:"string"},capture:many,collection:many,snapshot:many,library:many,today:{type:"string"}
  }})
  let parsed:ReturnType<typeof parse>
  try {parsed=parse()} catch(e){throw new Problem(String(e)+"\n"+usage)}
  const {values:v,positionals}=parsed
  requireInput(positionals.length<=1,usage)
  const org:NonNullable<Options["org"]>=Object.create(null)
  for(const flag of ["org","edit"] as const){
    for(const arg of v[flag]??[]){
      const [alias,file]=pair(arg)
      requireInput(!org[alias],"Duplicate Org alias "+alias)
      org[alias]={file,editable:flag==="edit"}
    }
  }
  for(const alias of v["external-completion"]??[]){
    const entry=org[alias]
    requireInput(entry && typeof entry!=="string" && entry.editable,"Expected an editable alias")
    entry.externalCompletion=true
  }
  const capture:NonNullable<Options["capture"]>={}
  for(const arg of v.capture??[]){
    const [kind,destination]=pair(arg)
    requireInput(kind==="task" || kind==="event" || kind==="note","Expected task, event or note")
    requireInput(!capture[kind],"Duplicate capture destination")
    const [alias,keyword,...rest]=destination.split(":")
    capture[kind]={alias,keyword:keyword||undefined,parentId:rest.join(":")||undefined}
  }
  const collections:NonNullable<Options["collections"]>=Object.create(null)
  for(const arg of v.collection??[]){
    const [name,value]=pair(arg)
    const adapter=value.slice(0,value.indexOf(":"))
    const pattern=value.slice(adapter.length+1)
    requireInput((adapter==="org" || adapter==="json") && pattern,"Expected NAME=org:GLOB or NAME=json:GLOB")
    const group=collections[name]??=[]
    group.push({adapter,pattern})
  }
  const settings:Options["settings"]=v.inherit?
    {inheritProperties:v.inherit==="*"?true:v.inherit.split(",")}:undefined
  return library(positionals[0],v["allow-source"],{org,capture,collections,settings,
    libraries:Object.fromEntries((v.library??[]).map(pair)),snapshots:v.snapshot,today:v.today})
}

export async function launch(config:Library){
  for(const root of config.inputs.selection?.roots??[])console.log("Read-only source root   "+root)
  for(const s of config.inputs.org)if(s.editable)console.log("Editable Org file   "+s.file.canonical)
  const app=await serve(config)
  console.log("Managed templates   "+config.store.dir)
  console.log("\nReorg   Open "+app.url+" in Firefox")
  const invite=()=>console.log("Pairing code (2 minutes)   "+app.pair())
  invite()
  console.log("Press Enter for a fresh code, or Ctrl+C to stop.\n")
  if (process.stdin.isTTY) process.stdin.on("data",invite)
  else process.on("SIGUSR1",invite)
  function stop() { process.stdin.pause(); app.close() }
  process.once("SIGINT",stop)
  process.once("SIGTERM",stop)
}
