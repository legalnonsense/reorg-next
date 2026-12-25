import type { Form, Sequence } from "../language/reader.js"
import { catalog } from "../language/catalog.js"
import { nativeHints, referenceNative } from "./native-language.js"
import { add, body, clause, describes, groups, items, name, op, partition, unique, type Index, type Patch } from "./builder.js"
import type { Language } from "./protocol.js"

export const types=["String","Bool","Int","Number","Date","Time","Strings","Sources"]
export function initial(type:string) {
  return ({String:'""',Bool:"false",Int:"0",Number:"0",Date:"(today)",Time:'"09:00"',Strings:"[]",Sources:"(sources)"} as Record<string,string>)[type]
}
export function starter(kind:string,aliases:string[],title:boolean,viewName="untitled") {
  const input="(from ["+aliases.map(x=>JSON.stringify(x)).join(" ")+"])"
  const field=title?".title":"(text meta.id)"
  const lines={
    blank:[input,"(format "+field+")"],
    columns:[input,"(sort "+field+")","(format (row (cell 14 right ellipsis (span muted meta.source))",
      "             (cell (flex 1 12) left wrap "+field+")))"],
    grouped:[input,"(group file meta.source)","(measure n (count records))","(order key)",
      '(heading (line key "  ·  " (text total.n)))',"(format "+field+")"],
    daily:["(use org as o)","(param start Date (today))","(state day Date start)",
      '(command previous "Previous day" (set day (add-days day -1)))',
      '(command following "Next day" (set day (add-days day 1)))',input,
      '(section daily (date-label day)','  (keep-empty)','  (bind "p" previous)','  (bind "n" following)',
      '  (expand slot (o/agenda-slots record))','  (where (= slot.day day))',
      '  (sort slot.time .title)','  (format (line slot.time "  " .title)))']
  }
  const id="view-"+viewName.toLowerCase().replace(/[^a-z0-9]+/g,"-")
  return "(view "+id+"\n  "+lines[kind as keyof typeof lines].join("\n  ")+")\n"
}
export type Option={kind:string,label:string,section:string,help:string}
const reference=referenceNative()
export function choices(index:Index,node:Sequence,language:Language) {
  const result:Option[]=[]
  const root=index.root===node, group=groups(node),section=op(node)==="section"
  const has=(kind:string)=>!!clause(node,kind)
  const decls=body(index.root)
  function offer(section:string,kinds:string[]) {
    for(const kind of kinds) result.push({section,kind,label:describes[kind],help:reference.get(kind)?.info??""})
  }
  offer("Structure",["branch","section"])
  offer("Rows",["where","expand","compute"])
  if(!root && !has("append")) offer("Rows",["append"])
  if(!partition(node) && !section) offer("Structure",["group","drill","scope"])
  offer("Organize",["measure"])
  if(!has("sort")) offer("Organize",["sort"])
  if(!has("reset-sort") && !root) offer("Organize",["reset-sort"])
  if(group && !section && !has("order")) offer("Organize",["order"])
  if(!has("format")) offer("Display",["format"])
  if(group) {
    if(!section && !has("heading")) offer("Display",["heading"])
    if(!has("hide") && !has("keep-empty")) {
      offer("Display",["hide"])
      if(!has("drill")) offer("Display",["keep-empty"])
    }
  }
  if(decls.some(f=>op(f)==="command")) {
    offer("Interaction",["bind"])
    if(group && !has("hide")) offer("Interaction",["bind-heading"])
  }
  if(root) {
    offer("Declarations",["style","param","state"])
    if(decls.some(f=>["param","state"].includes(op(f)))) offer("Declarations",["command"])
    for(const id of Object.keys(language.libraries??{})) if(!decls.some(f=>op(f)==="use" && name(f)===id))
      result.push({section:"Declarations",kind:"use:"+id,label:"Import "+id,help:"Make the exported functions and styles available here."})
  }
  return result
}
export function create(index:Index,node:Sequence,kind:string,language:Language) {
  const {root,doc}=index
  const free=(s:string)=>unique(doc,s)
  const first=(kind:string)=>name(clause(root,kind))
  const variable=first("state")||first("param")
  const key=["n","p","a","b","g","v","w","x","y","z",..."1234567890"].find(k=>
    !body(node).some(f=>op(f).startsWith("bind") && items(f)[1]?.kind==="literal" && (f.items[1] as {value:unknown}).value===k))
  const title=language.sources.some(s=>s.fields.some(p=>p.length===1 && p[0]==="title"))?".title":"(text meta.id)"
  const code:Record<string,string>={
    branch:"",section:free("section")+' "New section"',scope:free("scope"),
    where:"true",expand:free("item")+" []",compute:"["+free("value")+" "+title+"]",append:"[]",
    drill:free("trail")+" "+free("prefix")+" []",group:free("group")+" meta.source",
    sort:title,order:"key",measure:free("counted")+" (count rows)",heading:"(text key)",format:title,
    bind:JSON.stringify(key??"N")+" "+first("command"),"bind-heading":JSON.stringify(key??"N")+" "+first("command"),
    param:free("start")+" Date (today)",state:free("cursor")+" Date (today)",
    command:free("change")+' "New command" (set '+variable+" "+variable+")",
    style:free("highlight")+" :tone accent :weight bold"
  }
  if(kind.startsWith("use:")) {
    const id=kind.slice(4)
    return add(index,root,"use","(use "+id+" as "+free(id==="org"?"o":id)+")")
  }
  return add(index,node,kind,"("+kind+(code[kind]?" "+code[kind]:"")+")")
}

export type Suggestion={name:string,category:string,detail:string,info:string,insert:string}
const logical=["and","or","not","if","coalesce","missing?","null?","=","!=","<",">","<=",">=","in?","contains?","starts?"]
const custom:Record<string,string[]>={
  if:["true",'""','""'],and:["true","true"],or:["false","false"],coalesce:["missing",'""'],
  "=":[".title",'""'],"!=":[".title",'""'],">":["0","0"],"<":["0","0"],">=":["0","0"],"<=":["0","0"],
  "+":["0","1"],"-":["0","1"],"*":["1","2"],"/":["1","2"],mod:["0","2"],
  "add-days":["(today)","1"],"add-months":["(today)","1"],"days-between":["(today)","(today)"],
  "format-date":["(today)",'"%Y-%m-%d"'],"format-time":['"09:00"','"%H:%M"'],
  date:['"2026-01-01"'],time:['"09:00"'],"time-plus":['"09:00"',"30"],"minutes-of-day":['"09:00"'],
  "month-name":["1"],"date-label":["(today)"],year:["(today)"],month:["(today)"],day:["(today)"],weekday:["(today)"],
  "pad-left":['""',"10",'" "'],"pad-right":['""',"10",'" "'],truncate:['""',"20",'"…"'],
  at:["record",'"title"'],rank:['["NEXT" "TODO" "WAITING"]',".todo"],take:["1","[]"],"in?":['""','[""]'],
  "source-info":["meta.source"],join:['", "',"[]"],split:['""','", "'],replace:['""','"x"','"y"'],
  "sort-by":["(fn [x] x)","[]"],map:["(fn [x] x)","[]"],"flat-map":["(fn [x] [])","[]"],
  fold:["(fn [acc x] (+ acc x))","0","[]"],slice:['""',"0","5"]
}
const fills:Record<string,string>={string:'""',scalar:'""',any:"missing",number:"0",boolean:"true",array:"[]",function:"(fn [x] true)"}
function defaults(id:string,args:string[]) {
  if(Object.hasOwn(custom,id)) return [...custom[id]]
  const sig=catalog.get(id)
  if(sig) return sig.inputs.slice(0,sig.min).map(t=>fills[t]??'""')
  return args.map(k=>["r","task","record"].includes(k)?"record":["alias","source"].includes(k)?"meta.source":
    ["day","date"].includes(k)?"(today)":k==="active"?"true":["events","stamps"].includes(k)?".events":
      k==="role"?'"deadline"':"missing")
}
export function call(id:string,args:string[],keep?:string) {
  const values=defaults(id,args)
  if(keep!==undefined && values.length) {
    const i=id==="if" || id==="take" || id==="join" || id==="rank"?1:
      catalog.get(id)?.inputs[0]==="function"?values.length-1:0
    values[i]=keep
  }
  return "("+[id,...values].join(" ")+")"
}
export function suggestions(index:Index,f:Form,language:Language):Suggestion[] {
  const {doc}=index
  const {options}=nativeHints(doc.text,f.from,language,doc,true)
  const list:Suggestion[]=[]
  for(const h of options) {
    if(h.args || catalog.has(h.label) || ["true","false","null","missing"].includes(h.label)) continue
    const category=h.detail==="field"?"Fields":"Bindings"
    list.push({name:h.label,category,insert:h.insert??h.label,detail:h.detail??"",info:h.info})
  }
  for(const [id,h] of reference) {
    if(!catalog.has(id) && !["and","or","if","coalesce"].includes(id)) continue
    list.push({name:id,category:logical.includes(id)?"Conditions":"Functions",
      insert:call(id,h.args??[]),detail:h.detail!,info:h.info})
  }
  for(const h of options) if(h.args && !reference.has(h.label)) {
    list.push({name:h.label,category:h.label.includes("/")?"Library":"Functions",
      insert:call(h.label,h.args),detail:h.detail!,info:h.info})
  }
  return list
}
export type Tools={
  index:Index, language:Language, change:(patch:Patch)=>void, open:(form:Form)=>void,
  probe:(form:Form)=>void, ready:boolean, error:(why:string)=>void
}
