import { Missing, type Bucket, type Leaf, type Fields, type Snapshot, type Value } from "../model.js"
import { own, type RetainedInputs } from "../data.js"
import { compileReorg, evaluate, type Compilation, type RunOptions, type Action } from "../language/index.js"
import { menuFor, schema, transition, unchanged } from "../language/session.js"
import { Budget, LanguageError } from "../language/runtime.js"
import { Machine } from "../language/interpreter.js"
import { Problem, requireInput } from "./problem.js"
import { restorationSites } from "./sites.js"
import { flatten,type Capture } from "./table.js"
import { probe, sample } from "./probe.js"
import type { DraftInput, Interaction, Table, Native } from "./protocol.js"

type Item=Leaf|Bucket
type Sources=Record<string,Snapshot>
const reserved=new Set(["Enter","i"])

// Resolve the record only in the worker. Index by qualified source and typed ID.
// A compact table or an action label never supplies target values.
function targets(machine:Machine,sources:Sources) {
  const indexes=new Map<string,Map<string|number,Fields>>()
  return (item?:Item):Value=>{
    if (!item) return Missing
    let value:Fields
    if (item.kind==="leaf") {
      let index=indexes.get(item.source)
      if (!index) {
        index=new Map()
        for (const record of sources[item.source].records) {
          machine.b.work()
          index.set(record.id,record.fields)
        }
        indexes.set(item.source,index)
      }
      value={kind:"leaf",record:index.get(item.record[2])!,bindings:item.bindings,computed:item.computed}
    } else value={kind:"heading",key:item.key!,path:item.path,total:item.summary}
    return own(value,{path:["target"]},machine.locations,"target","copy",machine.b)
  }
}

function setup(program:Compilation,sources:Sources,options:RunOptions,paramsOnly=false) {
  const doc=program.document
  const machine=new Machine(new Budget(options,{doc,span:doc.forms[0]}),new WeakMap())
  machine.initialize(program.resolver,sources,paramsOnly)
  return machine
}

export function nativeTable(draft:DraftInput,batch:RetainedInputs,durable:Set<string>,host:RunOptions,
  request?:Interaction,projected?:()=>void,capture?:Capture):Table {
  const sources=batch.sources as Sources
  const text=draft.text.replace(/\r\n?/g,"\n")
  const program=compileReorg(text,host)
  const sites=restorationSites(program)
  const {resolver}=program, config=draft.config??{}
  const inputs=resolver.definitions.flatMap(({param,state,slot})=>param?
    [{name:slot.name,type:param.name,state:!!state,nullable:param.nullable,
      ...(param.fileGroup===undefined?{}:{choices:host.fileGroups?.[param.fileGroup]})}]:[])
  const signature=schema(program)
  const options:RunOptions={...host,params:config.params}
  if (config.state && config.schema===signature && config.defaults) {
    const {params}=setup(program,sources,options,true)
    if (Object.keys(params).length===Object.keys(config.defaults).length && unchanged(params,config.defaults))
      options.state=config.state
  }
  function render(opts:RunOptions,interaction?:Interaction):Table {
    const empty:NonNullable<Native["empty"]>=Object.create(null)
    let samples=0
    const {inputs:inputRows,result,params,state}=evaluate(batch,program,{...opts,
      emptyExpansion(field,title){
        if(!empty[field] && samples<50){
          samples++
          empty[field]={count:0,example:typeof title==="string"?title.slice(0,120):undefined}
        }
        if(empty[field])empty[field].count++
      }
    })
    projected?.()
    const controls:Native={empty,owners:[],counts:{},inputs,config:{params:opts.params??{},state,defaults:params,schema:signature},
      values:params,rich:false,menus:[],root:0,issues:result.warnings}
    const hasCommands=resolver.commands.size>0
    const machine=setup(program,sources,{...opts,state})
    const target=targets(machine,inputRows as Sources)
    const menus=new Map<string,number>()
    function menu(route:string[],item?:Item) {
      if (!hasCommands) return 0
      let data:Value|undefined
      const actions=menuFor(program,machine.b,route,item,reserved,
        cmd=>!cmd.guard || machine.enabled(cmd,data??=target(item)))
      const key=JSON.stringify(actions)
      let n=menus.get(key)
      if (n===undefined) {
        machine.b.charge("bytes",Buffer.byteLength(key))
        n=controls.menus.push(actions)-1
        menus.set(key,n)
      }
      return n
    }
    controls.root=menu([program.template.root.id])
    // Compare units only where all members of a measured bucket are
    // directly observable. A descendant branch may filter or repeat them.
    let remaining=20000
    const sampled=new Set<number>()
    function compareUnits(bucket:Bucket,owner:number,row:number) {
      if(remaining<=0 || sampled.has(owner) || !Object.keys(bucket.summary).length) return
      sampled.add(owner)
      if(!bucket.children.length || bucket.children.length>2000) return
      const records=new Set<string>(), objects=new Map<string,Set<string>>()
      for(const child of bucket.children) {
        if(child.kind!=="leaf" || --remaining<0) return
        records.add(JSON.stringify(child.record))
        const seen=new Set<string>()
        for(let i=child.history.length-1;i>=0;i--) {
          if(--remaining<0) return
          const {alias,objectKey}=child.history[i]
          if(seen.has(alias)) continue
          seen.add(alias)
          if(!objects.has(alias)) objects.set(alias,new Set())
          objects.get(alias)!.add(objectKey)
        }
      }
      controls.counts[owner]={row,records:records.size,occurrences:bucket.children.length,
        objects:[...objects].map(([key,ids])=>[key,ids.size])}
    }
    let selected:Item|undefined
    const table=flatten({tree:result.tree,warnings:[]},durable,text,150000,{params,state},(row,item,route,i)=>{
      const owner=program.sites.get(route.at(-1)!)!.from
      controls.owners.push(owner)
      if(item.kind!=="leaf") compareUnits(item,owner,i)
      if (i===interaction?.row) selected=item
      const display=item.presentation
      const index=menu(route,item)
      if (item.kind!=="leaf" || display || hasCommands)
        row[4]={kind:item.kind==="leaf"?"leaf":"heading",display,menu:hasCommands?index:undefined}
      if (display || row[3].includes("\n")) controls.rich=true
      if (!(i%1024)) machine.b.poll()
    },sites,capture)
    table.native=controls
    table.warnings=controls.issues.map(d=>d.code+" · "+d.message)
    if (!interaction) return table
    const {row,key}=interaction
    requireInput(row===-1 ? key==="" : !!selected && table.rows[row][0]===key,"Selection expired")
    const report=(probe:string):Table=>({rows:[],warnings:[],occurrences:0,probe})
    let command:string
    if ("cursor" in interaction) {
      const proposal=[...resolver.commands.values()].find(c=>
        interaction.cursor>=c.at.span.from && interaction.end<=c.at.span.to)
      if (!proposal) return report(probe(program,batch,{...opts,state},selected,interaction))
      requireInput(!interaction.sample,"Select an outline target for this command.")
      command=proposal.name
    } else command=interaction.command
    const menuId=table.rows[row]?.[4]?.menu??controls.root
    const available=controls.menus[menuId]?.find((a:Action)=>a.command===command)
    const cmd=resolver.commands.get(command)
    requireInput(available?.enabled && cmd,"Command unavailable on this selection")
    try {
      const next=transition(machine,cmd,target(selected),opts)
      const candidate=next===opts?table:render(next)
      if ("cursor" in interaction) return report("Proposed "+cmd.label.slice(0,256)+" · no changes applied\n"+
        sample({params:candidate.native!.values,state:candidate.native!.config.state,occurrences:candidate.occurrences}))
      return candidate
    } catch(e) {
      if (e instanceof LanguageError) e.diagnostic.related={from:cmd.at.span.from,to:cmd.at.span.to}
      throw e
    }
  }
  const table=render(options,request)
  if (table.native && Buffer.byteLength(JSON.stringify(table.native.config))>256*1024)
    throw new Problem("Template configuration exceeds 256 KiB")
  return table
}
