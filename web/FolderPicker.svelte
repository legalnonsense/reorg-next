<script lang="ts">
  import type {Client} from "./client.js"
  import type {FolderReport} from "../src/workspace/protocol.js"
  let {roots,client,listing,sourceExpression=$bindable(),ready=$bindable()}:{
    roots:string[],client:Client,listing:boolean,sourceExpression:string,ready:boolean
  }=$props()
  let root=$state(0),parts=$state<string[]>([]),recursive=$state(false)
  let individual=$state(false),chosen=$state<string[]>([])
  let result=$state.raw<FolderReport>(),error=$state("")
  const folder=$derived([roots[root].replace(/\/$/,""),...parts].join("/")||"/")
  $effect(()=>{
    const path=folder,subfolders=recursive,files=listing
    error="";result=undefined;individual=false;chosen=[]
    let active=true
    void client.folder(path,subfolders,files).then(report=>{
      if(!active)return
      result=report
      chosen=report.paths.filter(p=>!/[?*\[]/.test(p))
    }).catch(e=>{if(active)error=String(e)})
    return ()=>{active=false}
  })
  const files=$derived(individual?chosen:result?.paths??[])
  const writable=$derived(result?.editable.filter(p=>files.includes(p)).length??0)
  $effect(()=>{
    const prefix=(!root?parts.join("/"):folder).replace(/\/$/,"")
    const base=prefix?prefix+"/":""
    const glob=base+(recursive?"**/":"")+(listing?"*":"*.org")
    const paths=individual?files.map(p=>base+p):[glob]
    sourceExpression=(listing?"files":"org")+"("+paths.map(p=>JSON.stringify(p)).join(", ")+")"
    ready=!!result && files.length>0 && paths.length<=256
  })
</script>
<fieldset class="folders">
  <legend>{listing?"Files to list":"Org files"}</legend>
  {#if roots.length>1}
    <label>Starting folder<select bind:value={root} onchange={()=>parts=[]}>
      {#each roots as path,i}<option value={i}>{path}</option>{/each}
    </select></label>
  {/if}
  <div class="line">{#if parts.length}<button type="button" onclick={()=>parts=parts.slice(0,-1)}>↑ Up</button>{/if}
    <strong>{folder}</strong></div>
  {#if result?.folders.length}
    <div class="folder-list">
      {#each result.folders as name}<button type="button" onclick={()=>parts=[...parts,name]}>{name} <span>›</span></button>{/each}
    </div>
  {/if}
  <label class="line"><input type="checkbox" bind:checked={recursive}/> Include subfolders</label>
  {#if error}<p role="alert">{error}</p>
  {:else if result}
    {#if result.paths.length}
      <label class="line"><input type="checkbox" bind:checked={individual}/> Choose individual files</label>
      {#if individual}
        <div class="folder-list">
          {#each result.paths as path}
            <label class="line"><input type="checkbox" value={path} bind:group={chosen} disabled={/[?*\[]/.test(path)}/>{path}</label>
          {/each}
        </div>
        {#if chosen.length>256}<small>Choose up to 256 files, or use the entire folder.</small>{/if}
      {/if}
    {/if}
    <small role="status">{files.length} {listing?"":"Org "}{files.length===1?"file":"files"} · {writable?writable+" editable":"Read-only"}{listing?" · Names and file details only":""}</small>
  {:else}<small>Checking files…</small>{/if}
</fieldset>
