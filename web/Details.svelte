<script lang="ts">
  import type {Client} from "./client.js"
  import type {State,Target} from "../src/workspace/protocol.js"
  import type {Fields,Json} from "../src/model.js"
  import type {Outline} from "../src/workspace/outline.js"
  import type {Command} from "./commands.js"
  let {workspace,client,outline,selected,target,canEdit,dispatch,jump,close}:{
    workspace:State,client:Client,outline:Outline,selected:number,target?:Target,
    canEdit:boolean,dispatch:(action:Command)=>void,jump:(row:number)=>void,close:()=>void
  }=$props()
  const row=$derived(outline.rows[selected])
  const matches=$derived(outline.related(selected))
  const current=$derived(matches.indexOf(selected))
  const source=$derived(workspace.sources.find(s=>s.alias===row?.[4]?.source))
  let record=$state.raw<Fields>(),error=$state(""),copied=$state("")
  $effect(()=>{
    const request=target
    record=undefined
    error=copied=""
    if(!request || !matches.length)return
    const {generation,fieldRevision}=workspace
    let live=true
    const timer=setTimeout(()=>{
      void client.fields({generation,revision:fieldRevision??"",mode:"inspect",target:request})
        .then(result=>{if(live)record=result.samples[0]})
        .catch(e=>{if(live)error=String(e)})
    },65)
    return ()=>{live=false;clearTimeout(timer)}
  })
  function text(v?:Json):string{
    if(v==null)return ""
    if(Array.isArray(v))return v.map(text).join(" · ")
    if(typeof v==="object"){
      if(typeof v.day==="string")return v.day+(v.time?" at "+v.time:"")
      return JSON.stringify(v)
    }
    return String(v)
  }
  const fields=$derived(source?.adapter==="org"?[
    ["Status","todo"],["Scheduled","scheduled"],["Deadline","deadline"],["Priority","priority"],
    ["Tags","tags"],["Properties","localProperties"]
  ]:source?.adapter==="files"?[["Folder","folder"],["Modified","modified"],["Bytes","size"]]:
    Object.keys(record??{}).filter(k=>k!=="title").slice(0,24).map(k=>[k,k]))
  async function copy(path:string){
    try{await navigator.clipboard.writeText(path);copied="Path copied"}
    catch{copied="Select and copy the path below."}
  }
</script>
<aside class="entry-details" aria-label="Entry details">
  <div class="line"><strong class="eyebrow">Entry details</strong><span class="grow"></span>
    <button aria-label="Close details" onclick={close}>×</button></div>
  {#if !matches.length}<p>Select an entry to see its details.</p>
  {:else if error}<p role="alert">{error}</p>
  {:else if record}
    {#if Array.isArray(record.outlinePath) && record.outlinePath.length}<small>{record.outlinePath.join(" › ")}</small>{/if}
    <h2>{text(record.title)||row[3]}</h2>
    <div class="detail-file">{source?.filename??source?.alias}{record.sourceLine?" · Line "+text(record.sourceLine):""}{!row[4]?.editable?" · Read-only":""}</div>
    {#if canEdit}
      <div class="line entry-actions">
        {#if row[4]?.taskState==="todo"}<button onclick={()=>dispatch("completeTask")}>Complete</button>{/if}
        <button onclick={()=>dispatch("editEntry")}>Edit entry</button>
        <button onclick={()=>dispatch("taskActions")}>Actions</button>
      </div>
    {/if}
    {#if source?.adapter==="files"}
      <button class="link" onclick={()=>copy(text(record?.path))}>Copy path</button>
      <small role="status">{copied}</small><p>{text(record.path)}</p>
    {/if}
    <dl>
      {#each fields as [name,k]}
        {#if text(record[k]) && text(record[k])!=="{}"}<dt>{name}</dt><dd>{text(record[k])}</dd>{/if}
      {/each}
    </dl>
    {#if record.body}<p class="entry-notes">{text(record.body)}</p>{/if}
    {#if matches.length>1}
      <section class="appearances">
        <strong class="eyebrow">Shown in this view · {current+1} of {matches.length}</strong>
        {#each matches.slice(Math.max(0,current-5),current+6) as i}
          <button aria-current={selected===i} onclick={()=>jump(i)}>
            <span>{outline.location(i)}<small>{outline.rows[i][3]}</small></span>
            {#if selected!==i}→{/if}
          </button>
        {/each}
        {#if matches.length>11}<button onclick={()=>dispatch("nextCopy")}>Next appearance →</button>{/if}
        <p>These rows refer to one entry.</p>
      </section>
    {/if}
    {#if record.headingLine}
      <details><summary>View Org source</summary><pre>{text(record.headingLine)+"\n"+text(record.sectionText)}</pre></details>
    {/if}
    <button class="link" onclick={()=>dispatch("fields")}>All fields <kbd>F7</kbd></button>
  {:else}<p>{target?"Loading…":"Waiting for a current view…"}</p>{/if}
</aside>
