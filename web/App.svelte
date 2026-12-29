<script lang="ts">
  import { onMount, tick } from "svelte"
  import { Client, Rejected } from "./client.js"
  import FieldDialog from "./Fields.svelte"
  import ScriptBuilder from "./ScriptBuilder.svelte"
  import {scriptReference} from "../src/workspace/script-tools.js"
  import {isScript} from "../src/language/script.js"
  import Builder from "./Builder.svelte"
  import {starter as starterSource} from "../src/workspace/controls.js"
  import type {Span} from "../src/language/reader.js"
  import Quick,{type DailyMode,type CaptureDraft} from "./Quick.svelte"
  import Tree from "./Tree.svelte"
  import Icon from "./Icon.svelte"
  import { commands, actions, shortcut, type Command } from "./commands.js"
  import { Outline, type Bookmark } from "../src/workspace/outline.js"
  import {syntax,nativeIssue,referenceNative,declaredParameters} from "../src/workspace/native-language.js"
  import type { Action,Issue as NativeIssue } from "../src/language/index.js"
  import type { Fields } from "../src/model.js"
  import type { State, Operation, Mutation, Saved, Table, Interaction, InputSpec } from "../src/workspace/protocol.js"
  import {draft,edit,snapshot,current,dirty as unsaved,normalized,acknowledge,Debounce,type Draft,type Edit} from "../src/workspace/drafts.js"
  import {locate,reference,syntaxIssues} from "../src/workspace/language.js"
  import type {OpenEntry,OrgResult} from "../src/org/entry-model.js"
  import type Entry from "./Entry.svelte"
  import type Editor from "./Editor.svelte"
  import type { Diagnostic } from "../src/model.js"
  import type {Session} from "./editor.js"

  type Panel="structure"|"properties"|"editor"|"preview"
  const panels:Panel[]=["structure","properties","editor","preview"]
  const titles={structure:"Structure",properties:"Properties",editor:"Source",preview:"Preview"}
  let building=$state(false),builder=$state.raw<Pick<Builder,"focus"|"sync">>(),pos=$state(0),linked=$state.raw<Span>()
  let templateStyle=$state("blank")
  let hidden=$state<Panel[]>(["editor"]),weights=$state({structure:22,properties:34,editor:36,preview:44})
  function visible(p:Panel) {return maximized?maximized===p:!hidden.includes(p)}
  const openPanels=$derived(panels.filter(visible))
  const tracks=$derived(openPanels.map(p=>"minmax(var(--panel-min,0px),"+weights[p]+"fr)").join(" 6px "))
  function showPanel(p:Panel) {
    maximized=""
    hidden=hidden.filter(n=>n!==p)
  }
  function togglePanel(p:Panel) {
    if(!visible(p)) showPanel(p)
    else if(maximized) maximized=""
    else if(openPanels.length>1) hidden.push(p)
  }
  function maximize(p:Panel) {maximized=maximized===p?"":p}
  function adjust(p:Panel,delta:number) {
    const next=openPanels[openPanels.indexOf(p)+1]
    if(!next || !main) return
    const total=openPanels.reduce((n,k)=>n+weights[k],0)
    const pair=weights[p]+weights[next]
    const minimum=Math.min(pair*.4,total*150/main.clientWidth)
    weights[p]=Math.max(minimum,Math.min(pair-minimum,weights[p]+delta*total/main.clientWidth))
    weights[next]=pair-weights[p]
  }
  let dragX=0
  function reveal(span:Span,focus=false) {
    if(focus)showPanel("editor")
    editor?.reveal(span)
    if(focus)void tick().then(()=>editor?.focus())
  }
  function pick(i:number) {
    if(!visual || stale) return
    const at=info?.owners[i]
    if(at===undefined) return
    builder?.sync(at)
    showPanel("properties")
    reveal({from:at,to:at})
  }
  function inspect(span:Span) {
    if(interactive) {
      sampleAlias=""
      sampleIndex=1
      editor?.reveal(span)
      void load("view","",false,{...selection(),cursor:span.from,end:span.to})
    }
  }
  type Management="script"|"visual"|"native"|"create"|"duplicate"|"rename"|"delete"|"revert"|"saveAs"
  let aliases=$state<string[]>([]),sourceExpression=$state("")
  let values=$state<Record<string,string>>({})
  let selected=$state(-1),resultJob=$state(""),probing=$state(false)
  let report=$state(""),sampleAlias=$state(""),sampleIndex=$state(1)
  let moduleId=$state(""),moduleLine=$state(1)
  let templateFile=$state.raw<HTMLInputElement>()
  let drafts=$state<Draft[]>([]), editing=$state(false), paused=$state(false), split=$state(50)
  let maximized=$state<""|Panel>(""), editor=$state.raw<Editor>()
  let operation=$state<Management>("create"), name=$state(""), problem=$state(""), committing=$state(false)
  let emacs=$state(false)
  const completionKey=$derived(emacs?"Alt+/":"Ctrl+Space")
  const searchKey=$derived(emacs?"Ctrl+S":"Ctrl+F")
  try {emacs=localStorage.getItem("reorg.emacs")==="on"} catch { /* Storage is optional. */ }
  let EditorComponent=$state.raw<typeof Editor>()
  async function ensureEditor(){
    try { EditorComponent=(await import("./Editor.svelte")).default;return true }
    catch {error="Could not load the local editor. Check the launcher and retry.";return false}
  }
  const sessions=new Map<string,Session>()
  const lastGood=new Map<string,Table>()
  const debounce=new Debounce()
  let workspace=$state.raw<State>(), entry=$state(0), code=$state(""), pairing=$state(false)
  let error=$state(""), notice=$state(""), warning=$state(""), busy=$state<Operation>()
  let dark=$state(matchMedia("(prefers-color-scheme: dark)").matches)
  let outline=$state.raw<Outline>(), tree=$state.raw<Tree>(), saved=$state.raw<Bookmark>()
  let position=$state(0), total=$state(0)
  let pending:ReturnType<Client["start"]>|undefined
  let cancelling=$state(false)
  let menu=$state<"picker"|"help"|"sources"|"reference"|"manage"|"library"|"params"|"probe"|"module">(), dialog=$state.raw<HTMLDialogElement>()
  let query=$state(""), cursor=$state(0), finding=$state(false), text=$state(""), match=$state(-1)
  let input=$state.raw<HTMLInputElement>(), searchBox=$state.raw<HTMLInputElement>(), main=$state.raw<HTMLElement>()
  const bookmarks=new Map<string,Bookmark>()
  const client=new Client(expired)
  const hits=$derived(outline?.matches(text) ?? [])
  const activeDraft=$derived(drafts[entry])
  const stale=$derived(outline && (activeDraft.valid!==activeDraft.version || activeDraft.generation!==workspace?.generation))
  const native=$derived(activeDraft?.format==="reorg")
  const script=$derived(native && isScript(activeDraft.text))
  let exploring=$state(false)
  function closeFields(){exploring=false;void tick().then(focus)}
  async function applyField(text:string,edit:Edit){
    if(!await ensureEditor())throw Error("Cannot open the template editor")
    editing=true
    if(visual)showPanel("editor")
    else maximized=""
    await tick()
    if(!editor)throw Error("Editor unavailable")
    editor.apply(text,[edit],edit.from+edit.insert.length)
  }
  async function insertField(path:string){
    const range=editor?.selection()
    if(!range)return
    await applyField(normalized(activeDraft.text),{from:range.cursor,to:range.end,insert:path})
    closeFields()
  }
  async function refreshFields(){
    const next=await client.state()
    if(!workspace)return
    workspace=next
    resultJob=""
    lastGood.clear()
    await load("view")
    if(!error)notice="Workspace fields saved"
  }
  const visual=$derived(building && editing && native)
  const info=$derived(outline?.table.native)
  const params=$derived(native && (stale || !info)?declaredParameters(normalized(activeDraft.text)):
    info?.inputs.filter(x=>!x.state)??[])
  const reserved=$derived(new Set([...actions.filter(a=>writable.length || !orgCommands.has(a)).map(a=>commands[a][0]),"i","Enter","Tab"]))
  function conflict(action:Action) {
    return action.conflict || action.key && (reserved.has(action.key) || /^(Ctrl|Alt|Meta)\+/.test(action.key))?"menu only":""
  }
  const offered=$derived(info?.menus[outline?.rows[selected]?.[4]?.menu??info.root]??[])
  const interactive=$derived(native && !busy && !stale && !!resultJob && !!info)
  const writable=$derived(workspace?.sources.filter(f=>f.editable)??[])
  let openedOrg=$state.raw<OpenEntry>(),EntryDialog=$state.raw<typeof Entry>()
  let newFile=$state(""),orgNotice=$state(""),orgBusy=$state(false)
  let priorOrg=$state<string>(),orgDirty=false,orgText=""
  const canEdit=$derived(!!outline?.rows[selected]?.[4]?.editable && !!resultJob && !stale && !busy && !orgBusy)
  const orgCommands=new Set(["editEntry","newEntry","undoOrg","redoOrg","quick","taskActions","completeTask","reschedule","defer","prioritize","refile","narrow"])
  let daily=$state<DailyMode>(),captureDraft=$state.raw<CaptureDraft>()
  let filtering=$state(false),filterInput=$state.raw<HTMLInputElement>()
  let filter=$state({query:"",source:"",state:""})
  const filtered=$derived(!!(filter.query.trim() || filter.source || filter.state))
  function refilter(clear=false){
    if(clear) filter={query:"",source:"",state:""}
    if(!outline)return
    if(!outline.filtered) remember()
    saved=filtered?undefined:bookmarks.get(activeDraft.id)
    outline=new Outline(outline.table,saved,filter)
    selected=outline.selected
    match=-1
  }
  function closeFilter(){
    filtering=false
    refilter(true)
    void tick().then(()=>tree?.focus())
  }
  async function task(action:DailyMode){
    if(!workspace || busy || orgBusy || !writable.length)return
    if(action==="quick"){daily=action;return}
    await openOrg(false,action)
  }
  function reloadTask(){
    const keep=daily==="quick"
    closeOrg()
    orgNotice=keep?"Press q to reopen your capture.":"Select the entry again after reload."
    void load("reload")
  }
  function closeOrg(){
    daily=undefined
    openedOrg=undefined
    orgDirty=false
    orgText=""
    void tick().then(()=>tree?.focus())
  }
  async function openOrg(create:boolean,mode?:DailyMode){
    if(!workspace || busy || orgBusy || !writable.length) return
    if(!create && !canEdit){orgNotice="Select an editable Org occurrence.";return}
    orgBusy=true
    orgNotice=error=""
    const target=selection(),generation=workspace.generation
    try {
      if(!mode)EntryDialog=(await import("./Entry.svelte")).default
      const opened=await client.openEntry(generation,create?(newFile || writable[0].alias):target)
      if(workspace?.generation===generation && (create || target.base===resultJob && target.row===selected)){
        daily=mode
        openedOrg=opened
      }
    } catch(e) {error=message(e)}
    finally {orgBusy=false}
  }
  async function refreshed(r:OrgResult) {
    orgNotice=r.message
    remember()
    lastGood.clear()
    resultJob=""
    if(workspace) workspace={...workspace,generation:r.generation,history:r.history}
    try {
      workspace=await client.state()
      await load("view")
    } catch {error="File saved. Reload sources to refresh the preview."}
  }
  async function finishOrg(r:OrgResult) {
    orgBusy=true
    if(daily==="quick")captureDraft=undefined
    closeOrg()
    try {await refreshed(r)} finally {orgBusy=false}
  }
  async function historyOrg(direction:"undo"|"redo"){
    if(!workspace?.history?.[direction] || busy || orgBusy) return
    orgBusy=true
    orgNotice=error=""
    try {await refreshed(await client.history(workspace.generation,direction))}
    catch(e) {error=message(e)}
    finally {orgBusy=false}
  }
  function recoverOrg(text:string){
    priorOrg=text
    closeOrg()
    orgNotice="Reopen the entry to compare your draft."
    void load("reload")
  }
  const menuItems=$derived.by(()=>{
    const items:{name:string,index:number,action?:Command,transition?:Action}[]=menu==="picker" ?
      drafts.map(({name},index)=>({name,index})) : actions.filter(a=>writable.length || !orgCommands.has(a)).filter(a=>native ||
        !["build","parameters","evaluate","definition"].includes(a)).map((action,index)=>({index,action,name:commands[action][1]}))
    if(menu==="help") for(const transition of offered)
      items.push({name:transition.label,index:items.length,transition})
    return items.filter(item=>item.name.toLowerCase().includes(query.trim().toLowerCase()))
  })
  const title=$derived(menu==="params"?"Template parameters":menu==="probe"?"Evaluate expression":menu==="module"?moduleId+" · read only":menu==="manage"?commands[operation][1]:menu==="help"?"Commands":menu==="sources"?"Sources":
    menu==="reference"?"Template language":"Templates")
  const management:Management[]=["script","visual","native","create","duplicate","saveAs","rename","revert","delete"]

  function expired(){
    if(orgDirty) priorOrg=orgText
    closeOrg()
    remember()
    debounce.cancel()
    workspace=undefined
    pending=undefined
    busy=undefined
    cancelling=finding=false
    outline=undefined
    menu=undefined
    warning=""
    error="Session expired. Press Enter in the launcher for a new code."
  }
  onMount(()=>{
    const timer=setInterval(()=>{
      if(!workspace) return
      const remaining=client.last+client.idleMs-Date.now()
      warning=remaining<120000?"Session expires soon. Open Sources to stay connected.":""
      if(remaining<=0) expired()
    },5000)
    function guard(e:BeforeUnloadEvent){
      if(captureDraft?.title || orgDirty || priorOrg!==undefined || drafts.some(dirty)){e.preventDefault();e.returnValue=true}
    }
    window.addEventListener("beforeunload",guard)
    window.addEventListener("keydown",capture,true)
    return ()=>{
      clearInterval(timer)
      window.removeEventListener("beforeunload",guard)
      window.removeEventListener("keydown",capture,true)
    }
  })
  function fresh(name:string,copy?:string,reorg=false) {
    const source=workspace?.sources[0]
    if(reorg) return draft({id:crypto.randomUUID(),name,format:"reorg",revision:"",
      text:copy??"(view untitled\n  (from ["+aliases.map(a=>JSON.stringify(a)).join(" ")+"])\n  (format (text meta.id)))\n"})
    const text=copy??JSON.stringify({version:1,id:"template",from:source?[source.alias]:[],root:{
      id:"rows",format:["call","text@1",["get","meta","id"]]
    }},null,2)+"\n"
    return draft({id:crypto.randomUUID(),name,text,revision:""})
  }
  let starterId=$state("")
  function pristine(d:Draft){
    return d.id===starterId && !d.revision && !d.version && d.name==="Untitled"
  }
  function dirty(d:Draft){return !pristine(d) && unsaved(d)}
  function untitled(){
    const view=fresh("Untitled",'view "Untitled" {\n  from all\n  format .title ?? String(meta.id)\n}\n',true)
    starterId=view.id
    return view
  }
  async function openTemplate(){
    if(!templateFile)return
    const file=templateFile.files?.[0]
    if(!file)return
    templateFile.value=""
    dismiss()
    if(!file.name.endsWith(".reorg") || file.size>1<<20){
      error="Choose a .reorg template up to 1 MiB."
      return
    }
    let text:string
    try {text=new TextDecoder("utf-8",{fatal:true,ignoreBOM:true}).decode(await file.arrayBuffer())}
    catch {error="Could not read this template as UTF-8.";return}
    if(!EditorComponent && !await ensureEditor())return
    const base=file.name.slice(0,-6).trim().slice(0,110)||"Imported"
    let name=base
    for(let i=2;drafts.some(d=>d.name===name);i++)name=base+" "+i
    editing=true
    building=false
    drafts.push(fresh(name,text,true))
    choose(drafts.length-1)
  }
  async function connect(e:SubmitEvent){
    e.preventDefault()
    if(pairing) return
    pairing=true
    error=""
    try {
      await client.pair(code)
      code=""
      workspace=await client.state()
      if(!drafts.length){
        drafts=workspace.templates.map(draft)
        if(!drafts.length)drafts=[untitled()]
      }
      if(workspace.generation) void load("view")
      else void load("reload")
    } catch {
      error="Could not pair. Press Enter in the launcher for a fresh code."
    } finally {pairing=false}
  }
  function remember() {
    editor?.remember()
    if(tree && outline?.rows.length && !outline.filtered) bookmarks.set(activeDraft.id,tree.save())
  }
  function focus() {
    if(menu || finding) return
    if(visual && visible("structure")) builder?.focus()
    else if(editing && maximized!=="preview" && editor && (!visual || visible("editor"))) editor.focus()
    else if(tree) tree.focus()
    else main?.focus({preventScroll:true})
  }
  function message(e:unknown){return e instanceof Error ? e.message : "Request failed"}
  function supersede(){
    debounce.cancel()
    if(busy!=="view") return
    void pending?.cancel().catch(()=>{})
    pending=busy=undefined
    cancelling=false
  }
  function schedule(){
    if(!paused && !activeDraft.issues.length && workspace?.generation && busy!=="reload")
      debounce.schedule(()=>void load("view"))
  }
  function change(edits:Edit[],composing:boolean,separators?:string){
    supersede()
    edit(activeDraft,edits,separators)
    error=notice=resultJob=""
    if(!composing) schedule()
  }
  function display(result:Table){
    saved=bookmarks.get(activeDraft.id)
    if(filtered)saved=undefined
    outline=new Outline(result,saved,filter)
    selected=outline.selected
    if(!visual && saved && !outline.restored && result.rows.length) notice="Previous selection unavailable"
  }
  async function load(kind:Operation, previousError="",save=false,interaction?:Interaction) {
    if(!workspace || busy==="reload") return
    supersede()
    const generation=workspace.generation
    const d=activeDraft, captured=snapshot(d)
    error=previousError
    notice=""
    if(kind==="view"){
      if(!generation){error="Load sources before running a template.";return}
      const issues=syntax(normalized(d.text),native,syntaxIssues)
      if(issues.length){d.issues=issues;error=previousError||issues[0].message;return}
    }
    if(!interaction && kind==="view") resultJob=""
    probing=!!interaction
    const active=pending=client.start(kind,generation,kind==="view" && !interaction?captured:undefined,interaction)
    busy=kind
    try {
      const result=await active.done
      if(active!==pending || cancelling) return
      if(kind==="reload"){
        const next=await client.state()
        if(active!==pending || cancelling) return
        workspace=next
        busy=undefined
        if(next.generation===generation){notice="Reload cancelled";return}
        return await load("view")
      }
      if(!result){notice="Projection cancelled";return}
      if(!current(activeDraft,captured) || workspace.generation!==generation) return
      if(interaction && selected!==interaction.row) return
      if(result.selection) workspace={...workspace,...result.selection}
      if(result.probe!==undefined){
        report=result.probe
        void show("probe")
        return
      }
      const ticket=await active.job
      if(active!==pending || cancelling) return
      resultJob=ticket.job
      remember()
      const treeFocused=document.activeElement?.getAttribute("role")==="tree"
      lastGood.delete(d.id)
      if(result.native) {
        d.config=result.native.inputs.length?result.native.config:undefined
        d.issues=result.native.issues.map(issue=>({...nativeIssue(issue,normalized(d.text),workspace?.libraries),severity:"warning"}))
      } else d.issues=locate(normalized(d.text),result.diagnostics??[],"warning",workspace)
      d.valid=captured.version
      d.generation=generation
      display(result)
      if(treeFocused) void tick().then(()=>{if(!menu && !finding) tree?.focus()})
      if(save && !d.writing) {
        const {job}=await active.job
        void persist(d,{action:"save",name:d.name,id:d.id,revision:d.revision,job,version:captured.version},captured.text)
      }
    } catch(e) {
      if(active!==pending || cancelling) return
      if(kind==="reload" && generation && (!outline || stale)){
        busy=undefined
        return await load("view",message(e))
      }
      error=message(e)
      if(interaction && "cursor" in interaction) {report=error; void show("probe")}
      if(kind==="view" && e instanceof Error && "issue" in e && e.issue){
        const issue=nativeIssue(e.issue as NativeIssue,normalized(d.text),workspace.libraries)
        d.issues=[issue]
        error=issue.message
      }
      if(kind==="view" && e instanceof Error && "diagnostic" in e && e.diagnostic)
        d.issues=locate(normalized(d.text),[e.diagnostic as Diagnostic],"error",workspace)
    } finally {
      if(active===pending && !cancelling){
        pending=undefined
        busy=undefined
        await tick()
        if(!editing || maximized==="preview" || document.activeElement===document.body) focus()
      }
    }
  }
  async function cancel(){
    if(!pending || cancelling) return
    const active=pending
    const kind=busy
    cancelling=true
    try {
      const result=await active.cancel()
      if(!workspace || active!==pending) return
      if(kind==="reload" && result.generation!==workspace.generation){
        const next=await client.state()
        if(active!==pending) return
        workspace=next
      }
      notice="Cancelled"
    } catch(e) {
      if(active===pending) error=message(e)
    } finally {
      if(active===pending){
        cancelling=false
        pending=undefined
        busy=undefined
        if(kind==="reload" && (!outline || stale) && workspace?.generation) void load("view",error)
        else focus()
      }
    }
  }
  function choose(index:number,save=false){
    if(!workspace) return
    supersede()
    remember()
    // Park a table only for a draft that cannot reproduce it on demand.
    if(stale && outline) lastGood.set(activeDraft.id,outline.table)
    filtering=false
    filter={query:"",source:"",state:""}
    entry=index
    pos=0
    linked=undefined
    maximized=""
    resultJob=""
    outline=undefined
    finding=false
    error=notice=""
    const d=activeDraft
    const good=lastGood.get(d.id)
    if(good) display(good)
    if(busy!=="reload" && workspace.generation) void load("view","",save)
    void tick().then(focus)
  }

  async function persist(d:Draft, request:Mutation, savingText?:string){
    const saving=request.action==="save"
    d.saveError=""
    d.writing=true
    try {
      let result:Saved|null
      try { result=await client.mutate(request) }
      catch(e){
        if(e instanceof Rejected) throw e
        // If a response was lost, reconcile only a matching committed change.
        const state=await client.state().catch(()=>undefined)
        const found=state?.templates.find(t=>t.id===d.id)
        if(!state || !(saving && found && found.text===savingText && found.name===request.name ||
          request.action==="rename" && found?.name===request.name && found.text===d.base ||
          request.action==="delete" && !found)) throw e
        result=found??null
      }
      if(!saving) dismiss()
      if(!result) remove(d)
      else if(request.action==="revert"){
        const replacement=draft(result)
        replacement.reset=d.reset+1
        drafts[entry]=replacement
        choose(entry)
      } else {
        acknowledge(d,result)
        if(d===activeDraft) notice=saving?(dirty(d)?"Earlier version saved":"Saved"):"Renamed"
      }
    } catch(e){
      if(!saving) problem=message(e)
      else d.saveError=message(e)
    } finally {d.writing=false}
  }
  function remove(d:Draft) {
    supersede()
    outline=undefined
    bookmarks.delete(d.id)
    lastGood.delete(d.id)
    drafts.splice(entry,1)
    if(!drafts.length) drafts.push(untitled())
    choose(Math.min(entry,drafts.length-1))
    void tick().then(()=>sessions.delete(d.id))
  }
  function manage(action:Management){
    if(activeDraft.writing) return
    operation=action
    templateStyle="blank"
    problem=""
    sourceExpression=""
    aliases=workspace?.sources.filter(s=>!s.selectedByPath).map(s=>s.alias)??[]
    name=action==="rename"?activeDraft.name:action==="script" || action==="create" || action==="native" || action==="visual"?"":activeDraft.name+" copy"
    void show("manage")
  }
  async function confirm(e:SubmitEvent){
    e.preventDefault()
    const d=activeDraft, action=operation
    if(committing || d.writing) return
    const destructive=action==="delete" || action==="revert"
    const next=destructive?d.name:name.trim()
    if(!destructive && (!next || drafts.some(t=>t.name===next && (action!=="rename" || t.id!==d.id)))){
      problem="Choose a unique, non-empty template name."
      return
    }
    if(action==="script" || action==="duplicate" || action==="create" || action==="native" || action==="visual" || action==="saveAs"){
      if(!EditorComponent && !await ensureEditor()){dismiss();return}
      dismiss()
      editing=true
      maximized=""
      const create=action==="script" || action==="native" || action==="create" || action==="visual"
      if(create) building=action==="visual"
      if(building) hidden=["editor"]
      const title=workspace?.sources.some(s=>aliases.includes(s.alias) && s.fields.some(p=>p.length===1 && p[0]==="title"))
      const selection=sourceExpression.trim() || JSON.stringify(aliases)
      const initial=action==="script"?"view "+JSON.stringify(next)+" {\n  from "+selection+"\n  format "+(sourceExpression.trim()||title?".title":"meta.id")+"\n}\n":action==="visual"?starterSource(templateStyle,aliases,!!title,next):create?undefined:d.text
      drafts.push(fresh(next,initial,create?action!=="create":native))
      choose(drafts.length-1,action==="saveAs")
    } else if(!d.revision){
      dismiss()
      if(action==="delete") remove(d)
      else if(action==="rename") d.name=next
    } else {
      committing=true
      await persist(d,{action,id:d.id,name:next,revision:d.revision})
      committing=false
    }
  }
  async function show(which:typeof menu){
    menu=which
    finding=false
    query=""
    cursor=which==="picker"?entry:0
    if(which==="sources") void client.state().catch(e=>{error=message(e)})
    await tick()
    if(!dialog) return
    if(!dialog.open) dialog.showModal()
    if(which==="manage") input?.select()
    else if(which==="params") dialog.querySelector<HTMLElement>("input,select")?.focus()
    else if(which==="module") dialog.querySelector(".line-active")?.scrollIntoView({block:"center"})
    else if(which!=="sources") input?.focus()
    scrollChoice()
  }
  function dismiss(){
    dialog?.close()
    menu=undefined
    focus()
  }
  function accept(i:number){
    const item=menuItems[i]
    if(!item) return
    dismiss()
    if(item.transition) activate(item.transition)
    else if(item.action) dispatch(item.action)
    else choose(item.index)
  }
  function scrollChoice(){
    void tick().then(()=>dialog?.querySelector(".current")?.scrollIntoView({block:"nearest"}))
  }
  function pickerKey(e:KeyboardEvent){
    if(e.isComposing) return
    if(e.key==="Enter"){e.preventDefault();accept(cursor)}
    if(["ArrowDown","ArrowUp"].includes(e.key) && menuItems.length){
      e.preventDefault()
      cursor=(cursor+(e.key==="ArrowDown"?1:-1)+menuItems.length)%menuItems.length
      scrollChoice()
    }
  }
  function find(back=false){
    if(!hits.length) return
    if(match<0){
      const from=outline?.selected ?? -1
      const i=back?hits.findLastIndex(x=>x<from):hits.findIndex(x=>x>from)
      match=i<0?(back?hits.length-1:0):i
    } else match=(match+(back?-1:1)+hits.length)%hits.length
    tree?.jump(hits[match])
  }
  function openModule(id:string,line:number) {
    moduleId=id
    moduleLine=line
    void show("module")
  }
  function selection(){
    return {base:resultJob,row:selected,key:outline?.rows[selected]?.[0]??""}
  }
  function activate(action:Action) {
    if(!interactive || !action.enabled) {notice=stale?"Stale preview":"Command unavailable";return}
    void load("view","",false,{...selection(),command:action.command})
  }
  function bound(e:KeyboardEvent) {
    if(exploring || daily || openedOrg || orgBusy) return
    if(e.isComposing || e.defaultPrevented || menu || finding || !interactive || e.metaKey || e.altKey || e.ctrlKey) return
    const key=e.key===" "?"Space":e.shiftKey && e.key.length>1?"Shift+"+e.key:e.key
    const action=offered.find(a=>a.key===key && !conflict(a))
    if(action) {e.preventDefault();activate(action)}
  }
  function evaluate(){
    if(!editor || !interactive){notice="Run a valid Reorg preview before evaluating.";return}
    if(menu) dismiss()
    void load("view","",false,{...selection(),...editor.selection(),
      sample:sampleAlias?{alias:sampleAlias,index:sampleIndex-1}:undefined})
  }
  function parameters(){
    problem=""
    const supplied=activeDraft.config?.params??{}
    values=Object.fromEntries(params.map(p=>[p.name,Object.hasOwn(supplied,p.name)?JSON.stringify(supplied[p.name]):""]))
    void show("params")
  }
  function chosenFiles(p:InputSpec):string[]{
    if(!values[p.name])return p.choices??[]
    try {
      const list=JSON.parse(values[p.name])
      if(Array.isArray(list))return list.filter(a=>p.choices?.includes(a))
    }catch { /* The input may have changed type during a template edit. */ }
    return []
  }
  function selectFile(p:InputSpec,alias:string,move=0){
    const list=[...chosenFiles(p)]
    const i=list.indexOf(alias)
    if(move)list.splice(i+move,0,...list.splice(i,1))
    else if(i<0)list.push(alias)
    else list.splice(i,1)
    values[p.name]=JSON.stringify(list)
  }
  function value(p:InputSpec){
    const v=info?.values[p.name]
    return v===undefined?"Missing":JSON.stringify(v)
  }
  function applyParameters(e:SubmitEvent,reset=false){
    e.preventDefault()
    const changed:Fields=Object.create(null)
    if(!reset) for(const p of params){
      const s=values[p.name]?.trim()
      if(!s) continue
      try {
        const plain=["String","Date","Time"].includes(p.type) && !s.startsWith('"') && !(s==="null" && p.nullable)
        const v=plain?s:JSON.parse(s)
        if (!(v===null && p.nullable) &&
          (["String","Date","Time"].includes(p.type)?typeof v!=="string":p.type==="Bool"?typeof v!=="boolean":
            p.type==="Int"?!Number.isSafeInteger(v):p.type==="Number"?!Number.isFinite(v):
            !Array.isArray(v) || v.some(x=>typeof x!=="string"))) throw new Error()
        changed[p.name]=v
      } catch {problem="Expected "+p.type+" as a JSON value for "+p.name;return}
    }
    dismiss()
    activeDraft.config={params:changed}
    activeDraft.valid=-1
    void load("view")
  }
  async function dispatch(action:Command){
    if(exploring || daily || openedOrg || orgBusy) return
    if(!EditorComponent && ["emacs","build","undo","redo","edit","editor","preview","complete","replace","problem","prior","focusEditor","definition","evaluate"].includes(action))
      if(!await ensureEditor()) return
    if(!workspace) return
    const n=drafts.length
    switch(action){
      case "quick":case "taskActions":case "completeTask":case "reschedule":case "defer":case "prioritize":case "refile":
        return task(action)
      case "narrow":
        if(!writable.length)return
        if(filtering && filterInput===document.activeElement){closeFilter();return}
        filtering=true
        void tick().then(()=>filterInput?.focus())
        break
      case "editEntry":case "newEntry":return openOrg(action==="newEntry")
      case "undoOrg":case "redoOrg":return historyOrg(action==="undoOrg"?"undo":"redo")
      case "build":
        if(!native){manage("visual");return}
        building=!visual
        editing=true
        maximized=""
        if(building) {hidden=activeDraft.issues.some(i=>i.severity==="error")?[]:["editor"];pos=editor?.selection().cursor??0}
        void tick().then(focus)
        break
      case "undo":case "redo":
        editor?.history(action==="redo")
        break
      case "edit":
        editor?.remember()
        building=false
        editing=!editing
        maximized=""
        finding=false
        void tick().then(focus)
        break
      case "editor":case "preview":
        editing=true
        maximized=maximized===action?"":action
        void tick().then(focus)
        break
      case "focusEditor":case "focusTree":case "layout":
        if(action==="focusEditor") editing=true
        if(visual) {
          if(action==="focusEditor") showPanel("editor")
          if(action==="focusTree") showPanel("preview")
          if(action==="layout") weights={structure:22,properties:34,editor:36,preview:44}
        }
        if(action==="layout") split=50
        maximized=""
        void tick().then(()=>action==="focusTree"?tree?.focus():action==="focusEditor"?editor?.focus():focus())
        break
      case "run":case "save":
        if(!activeDraft.writing || action==="run") void load("view","",action==="save")
        break
      case "pause":
        paused=!paused
        debounce.cancel()
        if(!paused) schedule()
        break
      case "emacs":
        emacs=!emacs
        try {localStorage.setItem("reorg.emacs",emacs?"on":"off")} catch { /* Keep this session's choice. */ }
        if(!editing || (visual?!visible("editor"):maximized==="preview"))return dispatch("focusEditor")
        void tick().then(()=>editor?.focus())
        break
      case "complete":case "replace":
        if(visual) showPanel("editor")
        editing=true
        maximized=""
        void tick().then(()=>action==="complete"?editor?.complete():editor?.search())
        break
      case "problem":case "prior":
        if(visual) showPanel("editor")
        editing=true
        maximized=""
        void tick().then(()=>editor?.navigate(action==="prior"?-1:1))
        break
      case "parameters":parameters();break
      case "evaluate":case "definition":
        if(visual) showPanel("editor")
        editing=true
        maximized=""
        sampleAlias=""
        sampleIndex=1
        await tick()
        if(action==="evaluate") evaluate()
        else editor?.definition()
        break
      case "fields":if(!busy && workspace.generation)exploring=true;return
      case "script":case "visual":case "native":case "create":case "duplicate":case "delete":case "rename":case "revert":case "saveAs":
        if(action!=="revert" || activeDraft.revision) manage(action)
        break
      case "copy":
        void navigator.clipboard.writeText(activeDraft.text).then(()=>notice="Draft copied",()=>error="Select all in the editor and copy with Ctrl+C.")
        break
      case "reference":case "library":void show(action);break
      case "previous":case "next":choose((entry+(action==="next"?1:-1)+n)%n);break
      case "picker":case "sources":case "help":void show(action);break
      case "find":
        if(outline){
          if(visual) showPanel("preview")
          if(maximized==="editor") maximized=""
          finding=true
          text=""
          match=-1
          void tick().then(()=>searchBox?.focus())
        }
        break
      case "theme":dark=!dark;focus();break
      case "reload":
        if(!cancelling && busy!=="reload"){finding=false;void load("reload")}
        break
      case "cancel":void cancel();break
      default:tree?.act(action);tree?.focus()
    }
  }
  function capture(e:KeyboardEvent){
    if(exploring || daily || openedOrg || orgBusy) return
    if(!workspace || menu || e.isComposing || e.altKey || e.metaKey) return
    if(!visual && writable.length && e.ctrlKey && ["z","y"].includes(e.key.toLowerCase()) &&
       (e.target as Element).closest(".tree")){
      e.preventDefault()
      void historyOrg(e.shiftKey || e.key.toLowerCase()==="y"?"redo":"undo")
      return
    }
    if(visual && e.ctrlKey && ["z","y"].includes(e.key.toLowerCase()) &&
        !(e.target as Element).closest(".cm-editor,input,textarea,[contenteditable]")){
      e.preventDefault()
      editor?.history(e.shiftKey || e.key.toLowerCase()==="y")
      return
    }
    const cmd=shortcut(e)
    if(cmd && (cmd==="build" && native || ["edit","run","save","problem","prior","help","fields"].includes(cmd))){
      e.preventDefault()
      e.stopPropagation()
      dispatch(cmd)
    }
  }
  function globalKey(e:KeyboardEvent){
    if(exploring || daily || openedOrg || orgBusy) return
    if(!workspace || menu || e.defaultPrevented || e.isComposing) return
    const cmd=shortcut(e)
    if(cmd==="cancel" && filtering && !finding && (e.target as Element).closest(".filter-bar,.tree")){
      e.preventDefault()
      closeFilter()
    } else if(cmd==="cancel" && finding){
      finding=false
      focus()
    } else if((e.target as Element).closest("input,textarea,.cm-editor,[contenteditable]")) return
    else if(cmd && (cmd==="cancel" || cmd==="help" || (!outline && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLButtonElement)))){
      e.preventDefault()
      dispatch(cmd)
    }
  }
  function resize(percent:number){split=Math.max(20,Math.min(80,percent))}
  function resizeKey(e:KeyboardEvent) {
    const step=(e.shiftKey?40:8)*100/window.innerWidth
    if(e.key==="Enter") void dispatch("preview")
    else if(e.key==="Home") resize(20)
    else if(e.key==="End") resize(80)
    else if(e.key==="ArrowLeft") resize(split-step)
    else if(e.key==="ArrowRight") resize(split+step)
    else return
    e.preventDefault()
  }
</script>

<svelte:window onkeydown={globalKey}/>
<svelte:head><title>{workspace ? activeDraft.name+" · Reorg" : "Reorg"}</title></svelte:head>

{#snippet filePicker(p:InputSpec,chosen:string[])}
  <fieldset class="file-choices">
    <legend>{p.name} · {chosen.length} of {p.choices!.length} sources</legend>
    <button type="button" onclick={()=>values[p.name]=""}>All in default order</button>
    <button type="button" onclick={()=>values[p.name]="[]"}>None</button>
    {#each [...chosen,...p.choices!.filter(a=>!chosen.includes(a))] as alias,i (alias)}
      <div class="line">
        <label><input type="checkbox" checked={i<chosen.length} onchange={()=>selectFile(p,alias)}/> {alias}</label>
        {#if i<chosen.length}
          <button type="button" disabled={!i} aria-label={"Move "+alias+" up"} onclick={()=>selectFile(p,alias,-1)}>↑</button>
          <button type="button" disabled={i===chosen.length-1} aria-label={"Move "+alias+" down"} onclick={()=>selectFile(p,alias,1)}>↓</button>
        {/if}
      </div>
    {/each}
  </fieldset>
{/snippet}
{#snippet emacsToggle()}
  <button aria-pressed={emacs} title="Toggle Emacs keys for templates (F8). See Reference for shortcuts." onclick={()=>dispatch("emacs")}>Emacs</button>
{/snippet}
{#snippet bar(p:Panel)}
  <div class="tools panel-title">
    <strong class={{stale:p==="preview" && !!stale}}>{p==="preview" && stale?"Stale preview":titles[p]}</strong>
    <span class="grow"></span>
    {#if p==="preview"}<button aria-pressed={!paused} onclick={()=>dispatch("pause")}>{paused?"Paused":"Live"}</button>{/if}
    {#if p==="editor"}{@render emacsToggle()}<button onclick={()=>dispatch("reference")}>Reference</button>{/if}
    <button title={"Maximize or restore "+titles[p]} aria-label={"Maximize or restore "+titles[p]} onclick={()=>maximize(p)}>{maximized?"Restore":"⤢"}</button>
  </div>
{/snippet}
{#snippet divider(p:Panel)}
  {#if visible(p) && p!==openPanels.at(-1)}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
    <div class="splitter" role="separator" tabindex="0" aria-label={"Resize "+titles[p]} aria-orientation="vertical"
      aria-valuenow={Math.round(weights[p])} aria-valuemin="0" aria-valuemax="140"
      onkeydown={e=>{if(["ArrowLeft","ArrowRight"].includes(e.key)){e.preventDefault();adjust(p,(e.key==="ArrowLeft"?-1:1)*(e.shiftKey?40:10))}}}
      onpointerdown={e=>{dragX=e.clientX;e.currentTarget.setPointerCapture(e.pointerId)}}
      onpointermove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)){adjust(p,e.clientX-dragX);dragX=e.clientX}}}></div>
  {/if}
{/snippet}
{#snippet brand()}
  <strong class="brand"><img src="/icon.svg" width="22" height="22" alt="">Reorg</strong>
{/snippet}
{#snippet tool(action:Command,icon:Parameters<typeof Icon>[1]["name"])}
  <button class="icon" aria-label={commands[action][1]} title={commands[action][1]+"  ("+commands[action][0]+")"}
    onclick={()=>dispatch(action)}><Icon name={icon}/></button>
{/snippet}

<div class={["shell",{dark,organizer:writable.length>0}]}>
{#if !workspace}
  <main class="gate">
    <form onsubmit={connect}>
      {@render brand()}
      <h1>Connect to workspace</h1>
      <label for="code">Paste the pairing code from your terminal.</label>
      <div class="line"><input type="password" id="code" bind:value={code} autocomplete="off" required/>
        <button class="primary" disabled={pairing}>Connect</button></div>
      {#if error}<p role="alert">{error}</p>{/if}
    </form>
  </main>
{:else}
  <header>
    {@render brand()}
    <span class="divider"></span>
    <button class="picker" aria-label="Choose template" title="Choose template (t)" onclick={()=>dispatch("picker")}>
      <span>{activeDraft.name}{dirty(activeDraft)?" •":""}</span><Icon name="down"/>
    </button>
    {@render tool("previous","left")}{@render tool("next","right")}
    <span class="divider"></span>
    <button class="mode" aria-pressed={editing} title="Toggle Work and Edit (F2)" onclick={()=>dispatch("edit")}>
      {editing?"Work":"Edit"} <kbd>F2</kbd>
    </button>
    {#if native}
      <button class="mode" aria-pressed={visual} onclick={()=>dispatch("build")} title="Toggle visual builder (F3)">
        {visual?"Text view":"Build"} <kbd>F3</kbd>
      </button>
    {:else}<button class="mode" onclick={()=>manage("visual")}>New visual view</button>{/if}
    <button onclick={()=>manage("script")} title="New JavaScript view">＋ View</button>
    <button disabled={!!busy || !workspace.generation} onclick={()=>dispatch("fields")} title="Browse record fields (F7)">Fields <kbd>F7</kbd></button>
    <span class="grow"></span>
    {#if native && (params.length || info?.inputs.length || activeDraft.config)}<button onclick={parameters}>Parameters</button>{/if}
    {@render tool("find","find")}
    {@render tool("collapse","collapse")}{@render tool("expand","expand")}
    <span class="divider"></span>
    <button aria-label="List sources" title="List sources (f)" onclick={()=>dispatch("sources")}>
      <Icon name="sources"/><span class="optional">{workspace.sources.length} {workspace.sources.length===1?"source":"sources"}</span>
    </button>
    {@render tool("reload","reload")}{@render tool("theme",dark?"light":"dark")}{@render tool("help","help")}
  </header>

  {#if writable.length}
    <div class="org-tools line" role="group" aria-label="Org files">
      <button class="primary capture-button" disabled={!!busy || orgBusy} onclick={()=>task("quick")}>＋ Capture <kbd>q</kbd></button>
      <button disabled={!canEdit} onclick={()=>task("taskActions")}>Actions <kbd>a</kbd></button>
      <button disabled={!canEdit} onclick={()=>openOrg(false)}>Edit entry <kbd>Enter</kbd></button>
      <button disabled={!!busy || orgBusy} onclick={()=>openOrg(true)}>New entry <kbd>i</kbd></button>
      {#if writable.length>1}
        <select aria-label="New entry file" value={newFile || writable[0].alias} onchange={e=>newFile=e.currentTarget.value}>
          {#each writable as file}<option>{file.alias}</option>{/each}
        </select>
      {/if}
      <span class="divider"></span>
      <button aria-pressed={filtering} onclick={()=>filtering?closeFilter():dispatch("narrow")}>Filter <kbd>\</kbd></button>
      <button title={workspace.history?.undo} disabled={!workspace.history?.undo || !!busy || orgBusy} onclick={()=>historyOrg("undo")}>Undo save</button>
      <button title={workspace.history?.redo} disabled={!workspace.history?.redo || !!busy || orgBusy} onclick={()=>historyOrg("redo")}>Redo save</button>
      <span class="grow"></span>
      <span role="status">{orgBusy?"Updating…":orgNotice}</span>
      {#if priorOrg!==undefined}
        <button onclick={()=>priorOrg=undefined}>Discard kept draft</button>
      {/if}
    </div>
  {/if}
  {#if writable.length && !editing && drafts.length>1}
    <nav class="daily-tabs line" aria-label="Switch views">
      {#each drafts.slice(0,8) as d,i}
        <button aria-current={i===entry?"page":undefined} onclick={()=>choose(i)}>{d.name}{dirty(d)?" •":""}</button>
      {/each}
      {#if drafts.length>8}<button onclick={()=>show("picker")}>More…</button>{/if}
      <span class="grow"></span>
      {#if canEdit}<span class="shortcut-guide"><kbd>x</kbd> Complete　<kbd>s</kbd> Schedule　<kbd>j</kbd> Defer　<kbd>!</kbd> Priority　<kbd>m</kbd> Refile</span>{/if}
    </nav>
  {/if}
  {#if filtering}
    <div class="filter-bar line">
      <input bind:this={filterInput} aria-label="Filter text" placeholder="Filter displayed entries…" value={filter.query}
        oninput={e=>{filter.query=e.currentTarget.value;refilter()}}
        onkeydown={e=>{if(e.key==="Enter")tree?.focus()}}/>
      <select aria-label="Filter file" value={filter.source} onchange={e=>{filter.source=e.currentTarget.value;refilter()}}>
        <option value="">All files</option>{#each workspace.sources as f}<option value={f.alias}>{f.filename??f.alias}</option>{/each}
      </select>
      <select aria-label="Filter state" value={filter.state} onchange={e=>{filter.state=e.currentTarget.value;refilter()}}>
        <option value="">All states</option><option value="todo">Open</option><option value="done">Completed</option><option value="none">No keyword</option>
      </select>
      <button onclick={closeFilter}>Clear <kbd>Esc</kbd></button>
    </div>
  {/if}
  {#if !busy && !error && pristine(activeDraft) && !workspace.sources.length}
    <div class="message">
      <button onclick={()=>dispatch("library")}>Manage templates</button>
      <span>Open a .reorg file or {editing?"edit":"press F2 to edit"} this view. Try <code>from org("*.org")</code> to read Org files in the launch folder.</span>
    </div>
  {/if}
  {#if activeDraft.saveError}
    <div class="message failure" role="alert">
      {activeDraft.saveError}
      <button onclick={()=>manage("saveAs")}>Save As</button>
      {#if activeDraft.revision}<button onclick={()=>manage("revert")}>Revert to disk</button>{/if}
      <button aria-label="Dismiss save error" onclick={()=>activeDraft.saveError=""}><Icon name="close"/></button>
    </div>
  {/if}
  {#if finding}
    <div class="find line">
      <Icon name="find"/>
      <input aria-label="Find in outline" placeholder="Find in all rows" bind:value={text} bind:this={searchBox}
        oninput={()=>match=-1} onkeydown={e=>{if(e.key==="Enter" && !e.isComposing) find(e.shiftKey)}}/>
      <span>{match<0 ? hits.length+" matches" : (match+1)+" / "+hits.length}</span>
      <button onclick={()=>find(true)} aria-label="Previous match"><Icon name="left"/></button>
      <button onclick={()=>find()} aria-label="Next match"><Icon name="right"/></button>
      <button onclick={()=>{finding=false;focus()}} aria-label="Close search"><Icon name="close"/></button>
    </div>
  {/if}
  {#if (busy && (!editing || busy==="reload")) || error || notice || warning || (!editing && (stale || activeDraft.issues[0]?.severity==="error"))}
    <div class={["message",{failure:error!==""}]} role="status">
      {#if busy}
        {busy==="reload"?"Loading sources…":"Evaluating template…"}
        {#if outline} Showing the previous snapshot.{/if}
        <button disabled={cancelling} onclick={cancel}>{cancelling?"Cancelling…":"Cancel"} <kbd>Esc</kbd></button>
      {:else if error}
        {error} {outline?"Showing the previous snapshot.":""}
        <button onclick={()=>load(workspace?.generation?"view":"reload")}>Retry</button>
      {:else}
        {warning || notice || (stale?"Stale preview. Edit the draft or run it again.":activeDraft.issues[0]?.message)}
        {#if !outline}<button onclick={()=>load(workspace?.generation?"view":"reload")}>Retry</button>{/if}
      {/if}
    </div>
  {/if}

  {#if visual}
    <div class="tools build-tools">
      <button class="run" onclick={()=>dispatch("run")}>Run</button>
      <button onclick={()=>dispatch("save")} disabled={activeDraft.writing}>{dirty(activeDraft)?"Save •":"Save"}</button>
      <button onclick={()=>dispatch("library")}>Manage</button>
      <span class="divider"></span>
      <button onclick={()=>dispatch("undo")}>↶ Undo</button>
      <button onclick={()=>dispatch("redo")}>↷ Redo</button>
      {#if busy==="view"}<button onclick={cancel}>Cancel</button>{/if}
      <span class="grow"></span>
      {#each panels as p}
        <button aria-pressed={visible(p)} onclick={()=>togglePanel(p)}>{titles[p]}</button>
      {/each}
    </div>
  {/if}
  <main class={["panes",{building:visual,split:editing && !visual && !maximized}]} style:grid-template-columns={visual?tracks:undefined} style:--split={split+"%"} bind:this={main} tabindex="-1">
    {#if visual}
      {#key activeDraft.id+":"+activeDraft.reset}
        {#if script}
          <ScriptBuilder draft={activeDraft} language={workspace} bind:this={builder} bind:pos
            {reveal} link={v=>linked=v} fields={()=>dispatch("fields")}
            apply={(expected,edits,anchor)=>{if(!editor)throw Error("Editor loading");editor.apply(expected,edits,anchor)}}
            {visible} {bar} {divider} showProps={()=>{if(!visible("properties"))showPanel("properties")}}/>
        {:else}
        <Builder draft={activeDraft} language={workspace} bind:this={builder} bind:pos {selected} ready={!!interactive}
          table={stale?undefined:outline?.table} {reveal} probe={inspect} link={v=>linked=v}
          apply={(expected,edits,anchor)=>{if(!editor) throw new Error("Editor loading");editor.apply(expected,edits,anchor)}}
          {visible} {bar} {divider} showProps={()=>{if(!visible("properties"))showPanel("properties")}}/>
        {/if}
      {/key}
    {/if}
    {#if editing && EditorComponent}
      <section id="editor" class={["editor-pane",{concealed:visual?!visible("editor"):maximized==="preview"}]} inert={visual?!visible("editor"):maximized==="preview"} aria-label="Template editor">
        {#if visual}{@render bar("editor")}{:else}
        <div class="tools">
          <button class="run" onclick={()=>dispatch("run")} title="Run preview (Ctrl+Enter)" disabled={busy==="reload"}>Run</button>
          <button onclick={()=>dispatch("save")} title="Save template (Ctrl+Shift+Enter)" disabled={activeDraft.writing || busy==="reload"}>
            {activeDraft.writing?"Saving…":dirty(activeDraft)?"Save •":"Save"}
          </button>
          <button onclick={()=>dispatch("library")}>Manage</button>
          {#if native}<button onclick={()=>dispatch("evaluate")} disabled={!interactive}>Evaluate</button>{/if}
          <span class="grow"></span>
          {@render emacsToggle()}
          <button onclick={()=>dispatch("replace")} title={"Find and replace ("+searchKey+")"} aria-label={native?"Search and replace Reorg":"Search and replace JSON"}><Icon name="find"/></button>
          <button onclick={()=>dispatch("reference")}>Reference</button>
          <button onclick={()=>dispatch("editor")} title={commands.editor[1]} aria-label={commands.editor[1]}>{maximized?"Restore":"⤢"}</button>
        </div>
        {/if}
        {#key activeDraft.id+":"+activeDraft.reset}
          <EditorComponent {emacs} save={()=>dispatch("save")} cursor={n=>{if(visual)builder?.sync(n)}} draft={activeDraft} language={workspace} {openModule} {sessions} {change} composed={schedule} bind:this={editor}/>
        {/key}
      </section>
      {#if visual}
        {@render divider("editor")}
      {:else if !maximized}
        <!-- A focusable, adjustable ARIA separator supports keyboard resizing. -->
        <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
        <div class="splitter" role="separator" tabindex="0" aria-label="Resize editor" aria-controls="editor"
          aria-valuemin="20" aria-valuemax="80" aria-valuenow={Math.round(split)} aria-orientation="vertical"
          onkeydown={resizeKey} onpointerdown={e=>e.currentTarget.setPointerCapture(e.pointerId)}
          onpointermove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)) resize(e.clientX*100/window.innerWidth)}}
        ></div>
      {/if}
    {/if}
    <section class={["preview",{concealed:visual?!visible("preview"):maximized==="editor"}]} aria-label="Projection" inert={visual?!visible("preview"):maximized==="editor"}>
      {#if visual}{@render bar("preview")}{:else if editing}
        <div class="tools">
          <strong aria-live="polite" class={{stale}}>{stale?"Stale preview":outline?"Preview":"No preview"}</strong>
          {#if busy==="view"}<button disabled={cancelling} onclick={cancel}>Evaluating… Cancel</button>{/if}
          <span class="grow"></span>
          <button title="Toggle automatic evaluation" aria-pressed={!paused} onclick={()=>dispatch("pause")}>{paused?"Paused":"Live"}</button>
          <button onclick={()=>dispatch("preview")} aria-label={commands.preview[1]} title={commands.preview[1]}>{maximized?"Restore":"⤢"}</button>
        </div>
      {/if}
    {#if outline}
      {#key outline}
        <Tree model={outline} label={activeDraft.name} bookmark={saved} {dispatch} bind:this={tree}
          {bound} {activate} enabled={interactive} pick={visual?pick:undefined} highlight={visual && !stale?linked:undefined}
          status={(i,n)=>{
            if(probing && busy==="view" && selected!==outline?.selected) supersede()
            selected=outline?.selected??-1
            position=i;total=n
          }}/>
      {/key}
    {:else if !busy}
      <p class="blank">Choose a template with <kbd>t</kbd> or reload sources with <kbd>r</kbd>.</p>
    {/if}
    </section>
  </main>
  <footer>
    <span class="optional">{workspace.name}</span>
    {#if editing}<span>{script?"JS view":native?".reorg":"JSON"}</span>{/if}
    {#if stale && (!editing || maximized==="editor")}<strong class="stale">Stale preview</strong>{/if}
    {#if outline}
      <span>{outline.table.occurrences.toLocaleString()} occurrences</span>
      <span>{position.toLocaleString()} / {total.toLocaleString()} visible</span>
    {/if}
    {#if workspace.warnings.length || outline?.table.warnings.length}
      <button onclick={()=>show("sources")}>Warnings</button>
    {/if}
    <span class="grow"></span>
    <span class="hints">{#if visual && !script}<kbd>Insert</kbd> Add <kbd>Alt + arrows</kbd> Move <kbd>F3</kbd> Toggle builder{:else if editing}<kbd>{completionKey}</kbd> Complete <kbd>Ctrl+Enter</kbd> Run <kbd>Ctrl+Shift+Enter</kbd> Save{:else}<kbd>t</kbd> Templates <kbd>/</kbd> Find{/if} <kbd>F8</kbd> Commands</span>
  </footer>

  {#if exploring}
    <FieldDialog {client} {workspace} template={native?normalized(activeDraft.text):undefined}
      target={resultJob&&!stale&&selected>=0&&outline?.rows[selected]?.[4]?.kind!=="heading"?selection():undefined}
      close={closeFields} apply={applyField} refresh={refreshFields} insert={script && editing && !visual?insertField:undefined}/>
  {:else if daily}
    <Quick initial={daily} entry={openedOrg} {workspace} {client} done={finishOrg} reload={reloadTask}
      seed={captureDraft} remember={s=>captureDraft=s} close={()=>{if(daily==="quick")captureDraft=undefined;closeOrg()}}/>
  {:else if openedOrg && EntryDialog}
    {#key openedOrg.token}
      <EntryDialog entry={openedOrg} {client} close={closeOrg} done={finishOrg} reload={recoverOrg}
        prior={priorOrg} remember={(dirty,text)=>{orgDirty=dirty;orgText=text}}/>
    {/key}
  {/if}
  <dialog bind:this={dialog} class={{manual:menu==="reference"}} oncancel={e=>{e.preventDefault();if(!committing)dismiss()}} aria-label={title}>
    <div class="menu-head">
      <strong>{title}</strong>
      <button disabled={committing} aria-label="Close" onclick={dismiss}><Icon name="close"/></button>
    </div>
    {#if menu==="params"}
      <form class="manage choices" onsubmit={applyParameters}>
        <p>Use plain text for dates, times and strings. Enter lists as JSON arrays. Clear a field to use its default.</p>
        {#each params as p}
          {#if p.choices}
            {@render filePicker(p,chosenFiles(p))}
          {:else}
            <label>{p.name} · {p.type}{p.nullable?" or null":""}
              <input aria-label={p.name} placeholder={value(p)} bind:value={values[p.name]}/>
            </label>
          {/if}
        {/each}
        {#if info?.config.state && Object.keys(info.config.state).length}
          <strong>Current state</strong>
          <pre>{JSON.stringify(info.config.state,null,2)}</pre>
        {/if}
        {#if problem}<p role="alert">{problem}</p>{/if}
        <div class="line"><button type="button" onclick={()=>{values={};activeDraft.config=undefined;activeDraft.valid=-1;dismiss();void load("view")}}>Reset defaults</button>
          <button class="primary">Apply</button></div>
      </form>
    {:else if menu==="module"}
      <div class="choices module">
        {#each (workspace.libraries?.[moduleId]?.text??"").split(/\r\n?|\n/) as line,i}
          <pre class={{"line-active":i+1===moduleLine}}>{i+1}  {line}</pre>
        {/each}
      </div>
    {:else if menu==="probe"}
      <div class="choices probe">
        <pre>{report}</pre>
        <div class="line">
          <select aria-label="Probe source" bind:value={sampleAlias}>
            <option value="">Selected occurrence</option>
            {#each workspace.sources as s}<option value={s.alias}>{s.alias} ({s.count})</option>{/each}
          </select>
          {#if sampleAlias}<input aria-label="Record number" type="number" min="1" bind:value={sampleIndex}/>{/if}
          <button onclick={evaluate}>Evaluate</button>
        </div>
      </div>
    {:else if menu==="sources"}
      <div class="choices">
        {#each workspace.sources as source}
          <div class="source"><b>{source.alias}</b><span>{source.adapter}{source.editable?" · editable":""}</span>
            <code title={source.revision}>{source.revision.slice(0,10)}</code><span>{source.count} records</span></div>
        {/each}
        {#each [...workspace.warnings,...(outline?.table.warnings??[])] as item}<p>{item}</p>{/each}
        <button onclick={()=>{dismiss();dispatch("reload")}}><Icon name="reload"/>Reload sources</button>
      </div>
    {:else if menu==="library"}
      <div class="choices">
        {#each management as action}
          <button onclick={()=>manage(action)} disabled={activeDraft.writing || action==="revert" && !activeDraft.revision ||
            action==="saveAs" && busy==="reload"}>{commands[action][1]}</button>
        {/each}
        <input hidden type="file" accept=".reorg" bind:this={templateFile} onchange={openTemplate}/>
        <button disabled={activeDraft.writing || busy==="reload"} onclick={()=>templateFile?.click()}>Open .reorg file…</button>
        <button onclick={()=>{dismiss();dispatch("copy")}}>Copy draft</button>
      </div>
    {:else if menu==="manage"}
      <form onsubmit={confirm} class="manage">
        {#if operation==="delete" || operation==="revert"}
          <p>{operation==="delete"?"Delete":"Reload"} “{activeDraft.name}”?
            {dirty(activeDraft)?"Unsaved edits will be lost.":""} This cannot be undone.</p>
        {:else}
          <label>Template name<input bind:this={input} bind:value={name} maxlength="120" required/></label>
          {#if operation==="visual"}
            <label>Start with
              <select aria-label="Starter" bind:value={templateStyle}>
                <option value="blank">Blank list</option>
                <option value="columns">Two columns</option>
                <option value="grouped">Source groups and counts</option>
                <option value="daily">Interactive Org day</option>
              </select>
            </label>
          {/if}
          {#if operation==="native" || operation==="visual" || operation==="script"}
            <fieldset><legend>Sources</legend>
            {#if operation==="script"}
              <label>From expression<input bind:value={sourceExpression} placeholder={'org("*.org")'} /></label>
              <small>Enter a source expression or select registered aliases below.</small>
            {/if}
            {#each workspace.sources.filter(s=>!s.selectedByPath) as s}
              <label><input type="checkbox" disabled={!!sourceExpression.trim()} bind:group={aliases} value={s.alias}/> {s.alias}</label>
            {/each}
            </fieldset>
          {/if}
        {/if}
        {#if problem}<p role="alert">{problem}</p>{/if}
        <div class="line"><span class="grow"></span>
          <button type="button" disabled={committing} onclick={dismiss}>Cancel</button>
          <button class="primary" disabled={committing}>{title}</button></div>
      </form>
    {:else if menu==="reference"}
      <input bind:this={input} aria-label="Search reference" placeholder="Search properties, functions and fields…" bind:value={query}/>
      <div class="choices" role="region" aria-label="Language reference">
        {#if !query || "emacs shortcuts keyboard".includes(query.toLowerCase())}
          <details>
            <summary>Emacs keys for templates · {emacs?"On":"Off"}</summary>
            <p>Toggle with F8 → Emacs. Hold Ctrl for C and Alt for M.</p>
            <p><kbd>C-a/e</kbd> Line start/end · <kbd>C-b/f</kbd> Character · <kbd>C-p/n</kbd> Line · <kbd>M-b/f</kbd> Word · <kbd>M-&lt;/&gt;</kbd> Document · <kbd>M-v/C-v</kbd> Page up/down</p>
            <p><kbd>C-Space</kbd> Mark · <kbd>C-g</kbd> Cancel · <kbd>C-x h</kbd> Select all · <kbd>C-k</kbd> Kill selection or rest of line · <kbd>M-w</kbd> Copy selection · <kbd>C-y</kbd> Yank within this template</p>
            <p><kbd>C-d/h</kbd> Delete forward/backward · <kbd>M-d/Backspace</kbd> Kill word forward/backward · <kbd>C-o</kbd> Open line · <kbd>C-t</kbd> Transpose · <kbd>C-/</kbd> Undo</p>
            <p><kbd>C-s</kbd> Search · <kbd>C-s/r</kbd> Next/previous match in search · <kbd>M-/</kbd> Complete · <kbd>C-x C-s</kbd> Save template. Use the browser’s Paste menu for the system clipboard.</p>
          </details>
        {/if}
        {#if script}
          <p>Each view starts with a source. Type a dot to see fields, or press F7 on a record to see sample values. Use {completionKey} for completion.</p>
          <p>Use <code>.tags[0]</code> for the first tag, <code>.@tags</code> for every tag, and <code>.!outlinePath</code> to group by successive ancestors.</p>
          <dl>
            {#each scriptReference as example}
              {#if example.toLowerCase().includes(query.toLowerCase())}<dt><code>{example}</code></dt>{/if}
            {/each}
          </dl>
        {:else if native}
          <p>Start with <code>(view tasks (from ["source"]) (format .title))</code>. Use {completionKey} for suggestions, F4 to visit a problem and Evaluate to inspect an expression at the cursor.</p>
          <dl>
            {#each [...referenceNative().values()] as h}
              {#if (h.detail+" "+h.info).toLowerCase().includes(query.toLowerCase())}
                <dt>{h.detail}</dt><dd>{h.info}</dd>
              {/if}
            {/each}
          </dl>
          {#each Object.entries(workspace.libraries??{}) as [id,lib]}
            <button onclick={()=>openModule(id,1)}>{id} · {lib.revision.slice(0,10)}</button>
          {/each}
        {:else}
        <p>Start with <code>version</code>, <code>id</code>, <code>from</code> and <code>root</code>.
          Steps run in order, then grouping or drilling, aggregation and independent children or sorted leaves.
          Use {completionKey} inside JSON strings for suggestions. F4 visits problems.</p>
        <p>For example, <code>["get","r","title"]</code> reads the original title.
          A step <code>{'{"id":"pick","expand":["get","r","tags"],"as":"tag"}'}</code>
          creates one row per tag. Try <code>["get","b","tag"]</code> in the leaf format or group key.
          Use <code>["get","g","nodeId","summary","total"]</code> in a label.</p>
        <button onclick={()=>show("picker")}>Browse templates and examples →</button>
        <dl>
          {#each [...Object.entries(reference),...workspace.functions.map(f=>[f.signature,f.description]),
            ...workspace.sources.map(s=>[s.alias,s.fields.map(p=>p.join(".")).join(", ")])] as row}
            {#if row.join(" ").toLowerCase().includes(query.trim().toLowerCase())}
              <dt>{row[0]}</dt><dd>{row[1]}</dd>
            {/if}
          {/each}
        </dl>
        {/if}
      </div>
    {:else if menu}
      <input bind:this={input} aria-label={menu==="picker"?"Search templates":"Search commands"} placeholder="Type to filter…"
        role="combobox" aria-expanded="true" aria-controls="choices" aria-activedescendant={menuItems.length?"choice-"+cursor:undefined}
        bind:value={query} oninput={()=>cursor=0} onkeydown={pickerKey}/>
      <div class="choices" id="choices" role="listbox" aria-label="Choices">
        {#each menuItems as item,i}
          <button id={"choice-"+i} role="option" aria-selected={cursor===i} tabindex="-1"
            aria-disabled={item.transition?(!interactive || !item.transition.enabled):undefined}
            class={{current:cursor===i}} onclick={()=>accept(i)}>
            {item.name}{menu==="picker" && dirty(drafts[item.index])?" •":""}
            {#if item.transition}
              <kbd>{!interactive?"Run preview":!item.transition.enabled?"Condition unmet":conflict(item.transition) || item.transition.key || "Action"}</kbd>
            {/if}
            {#if item.action}{#if commands[item.action][0]}<kbd>{item.action==="complete"?completionKey:item.action==="replace"?searchKey:commands[item.action][0]}</kbd>{/if}
            {:else if menu==="picker" && item.index===entry}<Icon name="check"/>{/if}
          </button>
        {:else}<p>No matches</p>{/each}
      </div>
    {/if}
  </dialog>
{/if}
</div>
