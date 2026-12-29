import {applies} from "../language/fields.js"
import {isScript} from "../language/script.js"
import {scriptHints,safeLocal} from "./script-tools.js"
import { identifier, readReorg, type Document, type Form, type Sequence, type Issue as NativeIssue } from "../language/reader.js"
import { catalog } from "../language/catalog.js"
import { tones } from "../presentation.js"
import { styles } from "../language/display.js"
import type { Language, InputSpec } from "./protocol.js"
import type { Hint, Issue } from "./language.js"

const clauses:Record<string,string>={
  field:'name "expression" "type" "description"',view:"name declarations… from body…",use:"library as alias",param:"name type default?",state:"name type initial",
  def:"name value",defn:'name [arguments] "documentation"? expression',style:"name :attribute value…",
  command:'name "label" guard? assignments…',set:"name expression",when:"available?",from:"sources",
  append:"sources",branch:"body…",section:"name heading body…",scope:"name",where:"condition",expand:"name collection",
  compute:"[name expression …]",measure:"name reduction",group:"name key",drill:"name binding path key?",
  heading:"presentation",order:"group-key…",sort:"leaf-key…",format:"presentation",hide:"","keep-empty":"","reset-sort":"",
  bind:'"key" command',"bind-heading":'"key" command',count:"basis",sum:"basis value",objects:"binding",
  desc:"expression",asc:"expression",using:"comparator expression",fn:"[arguments] expression",let:"[pairs] expression",
  if:"condition yes no",and:"conditions…",or:"conditions…",coalesce:"values…",line:"inline…",lines:"block…",
  row:"cell…",cell:"width alignment overflow inline…",flex:"weight minimum",span:"style inline…",action:'command "label"'
}
const descriptions:Record<string,string>={
  field:"Define a read-only record field using a JavaScript expression.",
  extract:"Capture a numbered group using a bounded regular expression. Use g for all matches.",
  "date-on":"Match a day against a date, timestamp, range or list.",
  "date-before":"Test whether any covered day precedes the given day.",
  "date-after":"Test whether any covered day follows the given day.",
  "date-timed-on":"First timed appointment on this day, in input order.",
  "js-label":"Default label, using the title, filename, name or record ID.",
  "js-axis":"Expand an array or bind a single present field value for .@.",
  "source-files":"Resolve a file selector group supplied by the workspace for a script view.",
  "js-string":"Convert a present scalar to text.", "js-number":"Convert a present scalar to a finite number.",
  "js-truth":"Test truthiness, including absent values.",
  "js-plus":"Concatenate when either argument is text, otherwise add numbers.",
  "js-remainder":"Signed remainder after division.", "js-slice":"Select part of a string or array with optional negative offsets.",
  "js-includes":"Find a scalar in an array or a substring in text.", "js-fixed":"Display a number with fixed decimal places.",
  floor:"Round down to an integer.", ceil:"Round up to an integer.", round:"Round to the nearest integer.",
  view:"Declare a view, then imports, definitions, sources and the projection body.",
  use:"Import only the public exports of a workspace library, qualified by the alias.",
  def:"Bind an immutable value.",defn:"Define a reusable lexical function with an optional documentation string.",
  param:"Declare a typed input. Without a value or default it is Missing.",
  state:"Initialize a typed value that commands can update during this session.",
  set:"Propose one state or parameter assignment. All assignments succeed together.",
  when:"Enable the command only while this condition holds.",
  from:"Select sources in order. In a child, replace inherited rows with fresh records.",
  append:"Add fresh records for each invocation of this child branch.",
  branch:"Project another independent view of the incoming rows.",
  scope:"Name the current unpartitioned bucket for references from descendants.",
  compute:"Declare named row calculations in alternating name and expression pairs.",
  drill:"Group recursively by successive elements of a path, binding the current prefix.",
  order:"Order sibling buckets by their keys or totals.",sort:"Order leaves by one or more keys.",
  "reset-sort":"Discard inherited sort keys.",hide:"Promote children while retaining the logical bucket.",
  "keep-empty":"Keep a heading visible when its last child disappears.",
  bind:"Bind a command on this logical route.", "bind-heading":"Bind only on this visible heading.",
  count:"Count rows, distinct records or selected objects.",sum:"Sum a value once per specified unit.",
  objects:"Use distinct selected objects as the aggregation unit.",
  asc:"Sort by this key in ascending order.",desc:"Sort by this key in descending order.",
  using:"Compare the extracted keys with a two-argument comparator.",
  fn:"Create a function that captures the surrounding lexical bindings.",
  let:"Bind name and expression pairs in order, then evaluate the body.",
  if:"Evaluate only the chosen arm. A missing or null condition selects the false arm.",
  and:"Stop at the first false condition.",or:"Stop at the first true condition.",
  line:"Join inline values without extra spaces.",lines:"Stack blocks in reading order.",
  row:"Place cells in adjacent columns with a one-character gap.",
  flex:"Reserve a minimum width and share remaining space in proportion to the weight.",
  action:"Show a text label for a declared command. Rendering never activates it.",
  not:"Negate a condition.", "=":"Test scalar equality, distinguishing Missing from null.",
  "!=":"Test scalar inequality.", "<":"Less than.",">":"Greater than.",
  "<=":"Less than or equal.",">=":"Greater than or equal.",
  compare:"Return a negative number, zero or a positive number for ordered scalar values.",
  "+":"Add two numbers.","-":"Negate one number or subtract the second from the first.",
  "*":"Multiply two numbers.","/":"Divide two numbers. The result must be finite.",
  abs:"Absolute value.",mod:"Nonnegative remainder with a positive integer divisor.",
  text:"Convert a present scalar to text.",concat:"Join strings with no separator.",
  upper:"Convert to uppercase.",lower:"Convert to lowercase.",trim:"Remove surrounding whitespace.",
  "sans-extension":"Remove the final filename extension.",slice:"Slice by code point from start to exclusive end.",
  split:"Split on a nonempty literal separator.", join:"Join a vector of strings using the given separator.",
  replace:"Replace every literal match.", "starts?":"Test a literal prefix.", "contains?":"Test a literal substring.",
  length:"Count code points in a string or entries in a vector.",
  first:"First element, or Missing for an empty vector.",at:"Look up a field or zero-based index, or return Missing.",
  take:"Select up to the first n elements.",reverse:"Reverse the order and preserve original selections.",
  "join-lists":"Concatenate vectors while preserving each selected object's identity.",
  "in?":"Look for a scalar in a vector.",rank:"First zero-based index of a scalar, or the vector length.",
  date:"Validate a YYYY-MM-DD civil date.",time:"Validate a 24-hour HH:MM time.",
  "date-label":"Format a full English weekday and civil date.",year:"Year of a date.",month:"Month number from 1 to 12.",
  day:"Day of month.",weekday:"Monday is 1 and Sunday is 7.", "month-name":"English month name for 1 to 12.",
  "minutes-of-day":"Minutes since written midnight.",duration:"Show nonnegative minutes as hours and minutes.",
  "time-plus":"Add signed minutes and return a time and signed day offset.",
  "days-between":"Signed difference in days, first date minus second.",
  "add-months":"Shift a date by whole months and clamp to the last valid day.",
  include:"Match scheduled, deadline, active or range event kinds.",
  sources:"All authorized aliases, optionally restricted to an adapter.",
  find:"Return the first matching element in input order, or Missing. Does not multiply rows.",
  filter:"Keep matching elements with their original identities and order.",
  map:"Construct new elements, one per input. Use filter to preserve selection identity.",
  "flat-map":"Join selected vectors, retaining the positions in each vector.",
  "sort-by":"Stable ascending order by a scalar key. Retains element identities.",
  "any?":"Stop at the first matching element.", "all?":"Stop at the first failed predicate.",
  fold:"Apply a two-argument function to the accumulator and each item in sequence.",
  coalesce:"First value other than null or Missing. Later arguments are skipped.",
  "missing?":"Test absence, distinct from an explicit null.", "null?":"Test explicit null.",
  today:"Use the pinned workspace civil day.", "add-days":"Shift an ISO civil date by a signed day count.",
  "format-date":"Format an ISO civil date using a literal pattern such as %a %d %b.",
  "format-time":"Format a written clock time, including midnight.",
  "source-info":"Authorized metadata for one source alias.",
  expand:"Emit one occurrence per collection member and bind its value.",
  group:"Partition by scalar key. Missing drops a row.",measure:"Summarize a bucket over rows, records or (objects name).",
  section:"A named bucket with an independent heading. Use keep-empty for navigation on empty days.",
  cell:"Align left, center or right and choose clip, ellipsis or wrap.",
  where:"Keep only true. Steps run in written order.",format:"Format each terminal row. Children may override this rule.",
  heading:"Format the bucket using key, total and ancestors.",span:"Inner styles override individual inherited attributes.",
  command:"Compute all assignments against the same old state.",style:"Reusable, theme-aware attributes.",
  "pad-left":"Prepend a single grapheme repeatedly to reach the minimum width.",
  "pad-right":"Append a single grapheme repeatedly to reach the minimum width.",
  truncate:"Truncate by grapheme including the suffix."
}
const declarations="use param state def defn field style command from".split(" ")
const steps="where expand compute measure order sort format reset-sort hide keep-empty bind bind-heading".split(" ")
const expressions="fn let if and or coalesce line lines row cell flex span action".split(" ")
const types="Bool Number Int String Date Time Strings Sources".split(" ")
const named=(f?:Form)=>f?.kind==="symbol"?f.value:""
const parts=(f?:Form):Form[]=>f && "items" in f?f.items:[]
const op=(f?:Form)=>f?.kind==="list"?named(f.items[0]):""
function containers(doc:Document,pos:number) {
  const path:Sequence[]=[]
  let items=doc.forms
  for (;;) {
    const form=items.find(x=>"items" in x && x.from<pos && (pos<x.to || !x.closed && pos===x.to))
    if (!form || !("items" in form)) return path
    path.push(form)
    items=form.items
  }
}
export function nativeIssue(d:NativeIssue,text:string,libraries:Language["libraries"]={}):Issue {
  const source=d.module?libraries[d.module]?.text:text
  const caller=d.module?d.calls?.findLast(x=>!x.module):undefined
  const imported=d.module && !caller?parts(readReorg(text).forms[0])
    .find(f=>op(f)==="use" && named(parts(f)[1])===d.module):undefined
  const range=caller??imported??(d.module?{from:0,to:0}:d)
  const location=d.module?d.module+" "+d.line+":"+d.column+" · ":""
  const excerpt=d.module && source?source.slice(d.from,d.to).slice(0,120):""
  return {code:d.code,severity:"error",from:range.from,to:range.to,
    message:location+d.message+" "+d.suggestion+(excerpt?" ("+excerpt+")":""),module:d.module,line:d.line}
}
// A missing parameter may itself prevent the first successful preview.
export function declaredParameters(text:string):InputSpec[] {
  const inputs=new Map<string,InputSpec>()
  for(const f of parts(readReorg(text).forms[0])) {
    if(op(f)!=="param") continue
    const [,id,spec]=parts(f),name=named(id)
    const nullable=op(spec)==="Nullable"
    const type=named(nullable?parts(spec)[1]:spec)
    if(name && types.includes(type)) inputs.set(name,{name,type,nullable,state:false})
  }
  return [...inputs.values()]
}
export function syntax(text:string,native:boolean,otherwise:(text:string)=>Issue[]) {
  return native?readReorg(text).diagnostics.slice(0,50).map(d=>nativeIssue(d,text)):otherwise(text)
}
type Help=Hint & {args?:string[], definition?:number, module?:string}
export function referenceNative() {
  const hints=new Map<string,Help>()
  for(const [name,params] of Object.entries(clauses)) {
    const signature="("+name+(params?" "+params:"")+")"
    hints.set(name,{label:name,detail:signature,info:descriptions[name]??signature,args:params.split(" ")})
  }
  for (const [name,sig] of catalog) {
    const args=sig.inputs.map((t,i)=>t+(i>=sig.min?"?":"")+(i===sig.inputs.length-1 && sig.max===Infinity?"…":""))
    const signature="("+[name,...args].join(" ")+") → "+sig.result
    hints.set(name,{label:name,detail:signature,args,info:descriptions[name]??signature})
  }
  return hints
}
const builtin=referenceNative()
const docs=new WeakMap<object,Document>()
function libraryDoc(language:Language,id:string) {
  const libraries=language.libraries
  if (!libraries || !Object.hasOwn(libraries,id)) return
  const lib=libraries[id]
  if(!docs.has(lib)) docs.set(lib,readReorg(lib.text))
  return docs.get(lib)
}

/** Editor scope is tolerant and based solely on authorized path shapes.
 * It never evaluates an expression or fetches data to complete a path. */
export function nativeHints(text:string,pos:number,language:Language,doc=readReorg(text),visual=false) {
  if(isScript(text))return scriptHints(text,pos,language,doc)
  const path=containers(doc,pos), inner=path.at(-1),root=path[0]
  const token=visual?undefined:doc.tokens.find(t=>t.from<pos && t.to>=pos && t.kind!=="space" && t.kind!=="open" && t.kind!=="close")
  const from=token?.from??pos,to=token?.to??pos
  const prefix=visual?"":text.slice(from,pos)
  const index=(f?:Form)=>parts(f).filter(x=>x.to<=from).length
  const head=op(inner), arg=index(inner)
  const help=new Map(builtin),globals=new Map<string,Help>(),vars=new Map<string,Help>(),commands=new Set<string>()
  const orgAliases=new Set<string>()
  const shapes=new Map<string,string[]>([["record",[]],["",[]]])
  const locals=safeLocal(doc)
  const available=language.sources.map(s=>({...s,fields:[...s.fields,...(language.fieldDefinitions??[])
    .filter(d=>applies(d,s)).map(d=>[d.name]),...locals.map(d=>[d.name])]}))
  let sources=available
  const add=(name:string,detail:string,at?:Form,store=vars)=>{
    if(name) store.set(name,{label:name,detail,info:detail,definition:at?.from})
  }
  const define=(f:Form,prefix="",module?:string)=>{
    const [,id,args,desc,body]=parts(f),name=prefix+named(id)
    if(!id || !named(id)) return
    const role=op(f)
    if(role==="command"){commands.add(name);return}
    if(role==="defn"){
      const params=parts(args).map(named), detail="("+[name,...params].join(" ")+")"
      const info=body && desc?.kind==="literal"?String(desc.value):detail
      const h={label:name,detail,info:(module?module+" · ":"")+info,args:params,definition:id.from,module}
      help.set(name,h)
      globals.set(name,h)
    } else if(["state","param","def","style"].includes(role))
      add(name,(role+" "+named(args)).trim(),id,globals)
  }
  for(const f of parts(root).slice(2)){
    if(op(f)==="use"){
      const [,lib,,alias]=parts(f), id=named(lib),l=libraryDoc(language,id)
      if (!l || !named(alias)) continue
      if(id==="org") orgAliases.add(named(alias))
      const forms=parts(l.forms[0])
      const exports=new Set(parts(forms[2]).slice(1).map(named))
      for(const decl of forms.slice(3)) if(exports.has(named(parts(decl)[1]))) define(decl,named(alias)+"/",id)
    } else if(op(f)==="defn" || f.to<=from) define(f)
  }
  const shape=(f?:Form):string[]|undefined=>{
    const value=named(f), [base,...tail]=value.split(".")
    if(value && shapes.has(base)) return [...shapes.get(base)!,...tail.map(s=>/^\d+$/.test(s)?"":s)]
    const p=parts(f), name=op(f)
    if(["filter","sort-by","take","reverse"].includes(name)) return shape(p.at(-1))
    if(name==="first" || name==="find") return shape(p.at(-1))?.concat("")
    if(!orgAliases.has(name.split("/")[0])) return
    if(/\/(agenda-slots|slots)$/.test(name)) return ["events","","slots"]
    if(/\/(ranges|clocks)$/.test(name)) return ["events"]
    if(/\/(earliest|timed-on|first-on)$/.test(name)) return shape(p[1])?.concat("")
    if(name.endsWith("/on-date")) return shape(p[1])
    if(/\/(active|inactive|agenda-points)$/.test(name)) return ["events","","tokens"]
    if(/\/(deadline|scheduled|closed|planning)$/.test(name)) return ["events","","tokens",""]
  }
  let row=false,group=false,summary:string[]=[],parentGroup=""
  const heading=path.some(f=>["order","heading"].includes(op(f)) || op(f)==="section" && index(f)===2)
  for(const f of path){
    const name=op(f),p=parts(f)
    if(name==="fn" || name==="defn"){
      const args=p[name==="fn"?1:2]
      if(args?.to<=from) for(const id of parts(args)) {
        add(named(id),"argument",id)
        const call=path[path.indexOf(f)-1]
        if(["map","filter","find","any?","all?","sort-by","flat-map"].includes(op(call))){
          const s=shape(parts(call).at(-1))
          if(s) shapes.set(named(id),[...s,""])
        }
      }
    }
    if(name==="let" || name==="compute"){
      const pairs=parts(p[1])
      for(let i=0;i<pairs.length;i+=2) if(pairs[i+1]?.to<=from || name==="compute" && pairs[i].from!==from){
        add(named(pairs[i]),name,pairs[i])
        const s=shape(pairs[i+1])
        if(s) shapes.set(named(pairs[i]),s)
      }
    }
    if(name==="drill" && index(f)===4) {
      add("segment","current drill segment")
      add(named(p[2]),"current prefix",p[2])
    }
    if(name==="command") add("target","Activation target")
    if(!["view","section","branch"].includes(name)) continue
    const after=(c:Form)=>c.to<=from
    for(const c of p) {
      const [_,a,b]=parts(c)
      if(op(c)==="from" || op(c)==="append"){
        if(!after(c)) continue
        row=true
        if(a?.kind==="vector" && a.items.every(x=>x.kind==="literal")){
          const names=a.items.map(x=>x.kind==="literal"?x.value:null)
          sources=available.filter(x=>names.includes(x.alias) || op(c)==="append" && sources.includes(x))
        }
      }
      if(!after(c)) continue
      if(op(c)==="where" && op(a)==="=") {
        const [,left,right]=parts(a)
        const alias=named(left)==="meta.source"?right:named(right)==="meta.source"?left:undefined
        if(alias?.kind==="literal") sources=sources.filter(s=>s.alias===alias.value)
      }
      if(op(c)==="expand" || op(c)==="drill"){
        const id=op(c)==="drill"?b:a
        add(named(id),"binding",id)
        const s=shape(op(c)==="drill"?parts(c)[3]:b)
        if(s) shapes.set(named(id),op(c)==="drill"?s:[...s,""])
      }
      if(op(c)==="compute") {
        const pairs=parts(a)
        for(let i=0;i<pairs.length;i+=2){
          add(named(pairs[i]),"computed",pairs[i])
          const s=shape(pairs[i+1])
          if(s) shapes.set(named(pairs[i]),s)
        }
      }
    }
    const current=path[path.indexOf(f)+1]
    if(["where","compute","expand","group","append","drill","from"].includes(op(current))) continue
    const partition=p.find(c=>["group","scope","drill"].includes(op(c)))
    const groupName=named(name==="section"?p[1]:parts(partition)[1])
    summary=p.filter(c=>op(c)==="measure").map(c=>named(parts(c)[1]))
    group=row
    parentGroup=groupName
    if(groupName) {
      add(groupName,"group")
      for(const key of ["key","path",...summary.map(n=>"total."+n)]) add(groupName+"."+key,"group")
    }
  }
  if(row && !heading) {
    for(const n of ["record","meta","meta.id","meta.source","meta.adapter","route","history"]) add(n,"row")
  }
  if(group){
    add("key","bucket key")
    if(!path.some(f=>op(f)==="measure")) for(const m of summary) add("total."+m,"summary "+parentGroup)
  }
  for (const name of styles.keys()) if(!globals.has(name)) add(name,"style",undefined,globals)
  const options=new Map<string,Help>()
  const words=(names:Iterable<string>,detail="form")=>{
    for(const label of names) options.set(label,help.get(label)??{label,detail,info:detail})
  }
  const form=!visual && inner?.kind==="list" && !arg
  const parent=path.at(-2), owner=op(parent)
  const aliases=()=>{for(const s of language.sources) options.set(s.alias,{label:s.alias,insert:JSON.stringify(s.alias),info:s.adapter+" · "+s.count+" records"})}
  if (token?.kind!=="comment") {
    if (form) {
      if(!parent) words(["view"])
      else if(["view","section","branch"].includes(owner) && !(owner==="section" && index(parent)===2)) {
        const prev=parts(parent).filter(c=>c.to<=from)
        if(owner==="view" && !prev.some(c=>op(c)==="from")) words(declarations)
        else {
          if(!prev.some(c=>["section","branch"].includes(op(c)))) {
            words(steps)
            if(owner!=="section") words(["scope","drill","group","heading"])
            else options.delete("order")
            if(owner!=="view") words(["from","append"])
          }
          words(["branch","section"])
        }
      } else if(owner==="measure") words(["sum","count"])
      else if(owner==="command") words(["when","set"])
      else {
        words([...expressions,...catalog.keys(),...[...globals.values()].filter(h=>h.args).map(h=>h.label)])
        if(owner==="order" || owner==="sort") words(["using","asc","desc"])
        if(owner==="sum" || owner==="count") words(["objects"])
      }
    } else if (head==="use" && arg===1) words(Object.keys(language.libraries??{}),"allowlisted library")
    else if (["state","param"].includes(head) && arg===2) words(types,"type")
    else if ((head==="bind" || head==="bind-heading") && arg===2 || head==="action" && arg===1) words(commands,"command")
    else if (head==="style" && !(arg%2)) words(["tone","background","weight","scale","strike","underline","border","italic"].map(n=>":"+n),"style attribute")
    else if (head==="style" && arg>2) {
      const attr=named(parts(inner)[arg-1])
      words(attr===":tone" || attr===":background"?tones:attr===":weight"?["normal","bold"]:
        attr===":scale"?["0.75","1","1.25","1.5","2"]:["true","false"],"style value")
    }
    else if (head==="cell" && (arg===2 || arg===3)) words(arg===2?["left","center","right"]:["clip","ellipsis","wrap"])
    else if (!visual && inner?.kind==="vector" && ["from","append"].includes(owner)) aliases()
    else if (!prefix.startsWith('"')) {
      for(const [id,h] of [...globals,...vars]) {
        if(heading && ["computed","binding"].includes(h.detail??"")) continue
        options.set(id,h)
      }
      words(["true","false","null","missing",...catalog.keys()],"value")
      if(head==="sum" || head==="count") words(["rows","records"])
      let remaining=100_000
      if (row && !heading) paths: for(const base of visual?shapes.keys():[prefix.split(".")[0]]) {
        if(visual && base==="record") continue
        const root=shapes.get(base)
        if(root) for(const source of sources) for(const field of source.fields) {
          if(--remaining<0 || options.size>=8192) break paths
          if(!root.every((part,i)=>field[i]===part) || field.length<=root.length) continue
          const trail=field.slice(root.length)
          const label=base+"."+trail.map(n=>n||"0").join(".")
          // A field name is data. Never splice punctuation or a numeric object key as program syntax.
          const insert=trail.every(n=>!n || identifier.test(n))?label:
            trail.reduce((expr,key)=>"(at "+expr+" "+(key?JSON.stringify(key):"0")+")",base||"record")
          if(!options.has(label)) options.set(label,{label,insert,detail:"field",info:"Observed or declared on "+source.alias+". May be Missing."})
        }
      }
    }
  }
  const active=[...path].reverse().find(f=>f.kind==="list" && help.has(op(f)))
  const signature=active?help.get(op(active)):undefined
  return {from,to,options:[...options.values()],signature,argument:active?Math.max(0,index(active)-1):0,
    definition:help.get(text.slice(from,to))??vars.get(text.slice(from,to))??globals.get(text.slice(from,to))}
}
