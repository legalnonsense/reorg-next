<script lang="ts">
  import {onMount,tick} from "svelte"
  import {EditorView} from "@codemirror/view"
  import {setDiagnostics} from "@codemirror/lint"
  import {openSearchPanel} from "@codemirror/search"
  import {startCompletion} from "@codemirror/autocomplete"
  import type {nativeHints} from "../src/workspace/native-language.js"
  import {editor,type Session} from "./editor.js"
  import {normalized,type Draft,type Edit} from "../src/workspace/drafts.js"
  import type {Language} from "../src/workspace/protocol.js"
  import type {Issue} from "../src/workspace/language.js"

  let {draft,language,sessions,change,composed,openModule}:{
    draft:Draft,language:Language,sessions:Map<string,Session>,
    change:(edits:Edit[],composing:boolean)=>void,composed:()=>void,openModule:(id:string,line:number)=>void
  }=$props()
  let hint=$state.raw<ReturnType<typeof nativeHints>>()
  let host:HTMLDivElement
  let view=$state.raw<EditorView>()
  let problem=$state(-1), expanded=$state(true)
  const first=$derived(Math.floor(Math.max(0,problem)/50)*50)
  let scroll:Session["scroll"]
  export function remember(){
    if(view?.scrollDOM.clientHeight) scroll=view.scrollSnapshot()
  }
  onMount(()=>{
    const {id:key,reset}=draft
    const session=sessions.get(key)
    const previous=session?.reset===reset?session:undefined
    const cm=view=editor(host,normalized(draft.text),previous,()=>language,change,draft.format==="reorg",h=>hint=h)
    // The scroller may be detached by the time Svelte runs cleanup.
    scroll=previous?.scroll
    cm.scrollDOM.addEventListener("scroll",remember)
    cm.contentDOM.addEventListener("compositionend",composed)
    cm.focus()
    return ()=>{
      cm.contentDOM.removeEventListener("compositionend",composed)
      cm.scrollDOM.removeEventListener("scroll",remember)
      sessions.set(key,{state:cm.state,scroll,reset})
      cm.destroy()
    }
  })
  $effect(()=>{
    const cm=view, issues=draft.issues
    problem=-1
    if(issues.length) expanded=true
    if(!cm) return
    // A warning can repeat once per record at the same expression.
    const marks=new Map<string,Issue>()
    for(const issue of issues){
      const key=issue.from+"-"+issue.to+"-"+issue.code
      if(!marks.has(key)) marks.set(key,issue)
    }
    cm.dispatch(setDiagnostics(cm.state,Array.from(marks.values(),i=>({
      from:i.from,to:i.to,message:i.code+" · "+i.message,severity:i.severity
    }))))
  })
  export function selection(){
    const range=view?.state.selection.main
    return {cursor:range?.from??0,end:range?.to??0}
  }
  export function definition(){
    const d=hint?.definition??hint?.signature
    if(!view || d?.definition===undefined) return
    if(d.module) {
      const source=language.libraries?.[d.module]?.text??""
      openModule(d.module,source.slice(0,d.definition).split(/\r\n?|\n/).length)
    } else {
      view.dispatch({selection:{anchor:d.definition},scrollIntoView:true})
      view.focus()
    }
  }
  export function focus(){view?.focus()}
  export function search(){if(view) openSearchPanel(view)}
  export function complete(){if(view){view.focus();startCompletion(view)}}
  function select(index:number) {
    if(!view || !draft.issues.length) return
    problem=index
    expanded=true
    const {from,to,module,line}=draft.issues[index]
    if(module) openModule(module,line??1)
    view.dispatch({selection:{anchor:from,head:to},effects:EditorView.scrollIntoView(from,{y:"center"})})
    view.focus()
    void tick().then(()=>host?.parentElement?.querySelector(".problem.active")?.scrollIntoView({block:"nearest"}))
  }
  export function navigate(direction:number) {
    const n=draft.issues.length
    if(n) select(problem<0?(direction===1?0:n-1):(problem+direction+n)%n)
  }
  function location(issue:Issue) {
    if(issue.module) return issue.module+":"+issue.line
    if(!view) return ""
    const line=view.state.doc.lineAt(issue.from)
    return line.number+":"+(issue.from-line.from+1)
  }
</script>

<div class="code" bind:this={host}></div>
{#if draft.format==="reorg"}
  <div class="signature" aria-label="Signature help">
    {#if hint?.signature}
      <code>{hint.signature.detail}</code>
      {#if hint.signature.args?.[hint.argument]}<b>{hint.signature.args[hint.argument]}</b>{/if}
      {#if hint.signature.info!==hint.signature.detail}<span>{hint.signature.info}</span>{/if}
    {:else}
      <span>Reorg · Ctrl+Space to complete · F8 for commands</span>
    {/if}
  </div>
{/if}
<section class="problems" aria-label="Template problems">
  <button class="problems-bar" aria-expanded={expanded} onclick={()=>expanded=!expanded}>
    {expanded?"▾":"▸"} Problems ({draft.issues.length})
    {#if draft.issues.length}<span>F4 / Shift+F4</span>{/if}
  </button>
  {#if expanded && draft.issues.length}
    <div class="problems-list">
      {#if first}<button onclick={()=>select(first-1)}>Earlier problems</button>{/if}
      {#each draft.issues.slice(first,first+50) as issue,i}
        <button class={["problem",{active:problem===first+i}]} onclick={()=>select(first+i)}>
          <b class={issue.severity}>{issue.code}</b>
          <code>{location(issue)}</code> <span>{issue.message}</span>
        </button>
      {/each}
      {#if first+50<draft.issues.length}<button onclick={()=>select(first+50)}>More problems</button>{/if}
    </div>
  {/if}
</section>
