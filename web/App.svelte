<script lang="ts">
  import { onMount, tick } from "svelte"
  import { Client } from "./client.js"
  import Tree from "./Tree.svelte"
  import Icon from "./Icon.svelte"
  import { commands, actions, shortcut, type Command } from "./commands.js"
  import { Outline, type Bookmark } from "../src/workspace/outline.js"
  import type { State, Operation } from "../src/workspace/protocol.js"

  let workspace=$state.raw<State>(), entry=$state(0), code=$state(""), pairing=$state(false)
  let error=$state(""), notice=$state(""), warning=$state(""), busy=$state<Operation>()
  let dark=$state(matchMedia("(prefers-color-scheme: dark)").matches)
  let outline=$state.raw<Outline>(), tree=$state.raw<Tree>(), saved=$state.raw<Bookmark>()
  let position=$state(0), total=$state(0)
  let pending:ReturnType<Client["start"]>|undefined
  let cancelling=$state(false)
  let menu=$state<"picker"|"help"|"sources">(), dialog=$state.raw<HTMLDialogElement>()
  let query=$state(""), cursor=$state(0), finding=$state(false), text=$state(""), match=$state(-1)
  let input=$state.raw<HTMLInputElement>(), searchBox=$state.raw<HTMLInputElement>(), main=$state.raw<HTMLElement>()
  const bookmarks=new Map<number,Bookmark>()
  const client=new Client(expired)
  const hits=$derived(outline?.matches(text) ?? [])
  const menuItems=$derived((menu==="picker" ? (workspace?.templates ?? []).map((name,index)=>({name,index,action:undefined}))
    : actions.map((action,index)=>({index,action,name:commands[action][1]})))
    .filter(item=>item.name.toLowerCase().includes(query.trim().toLowerCase())))

  function expired(){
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
    return ()=>clearInterval(timer)
  })
  async function connect(e:SubmitEvent){
    e.preventDefault()
    if(pairing) return
    pairing=true
    error=""
    try {
      await client.pair(code)
      code=""
      workspace=await client.state()
      if(workspace.generation) void load("view")
      else void load("reload")
    } catch {
      error="Could not pair. Press Enter in the launcher for a fresh code."
    } finally {pairing=false}
  }
  function remember() {
    if(tree && outline?.rows.length) bookmarks.set(entry,tree.save())
  }
  function focus() {
    if(!menu && !finding) {
      if(tree) tree.focus()
      else main?.focus({preventScroll:true})
    }
  }
  function message(e:unknown){return e instanceof Error ? e.message : "Request failed"}
  async function load(kind:Operation, previousError="") {
    if(!workspace) return
    const generation=workspace.generation
    const active=pending=client.start(kind,generation,kind==="view"?entry:undefined)
    busy=kind
    error=previousError
    notice=""
    try {
      const result=await active.done
      if(active!==pending || cancelling) return
      if(kind==="reload"){
        const next=await client.state()
        if(active!==pending || cancelling) return
        workspace=next
        if(next.generation===generation){notice="Reload cancelled";return}
        remember()
        outline=undefined
        return await load("view")
      }
      if(!result){notice="Projection cancelled";return}
      saved=bookmarks.get(entry)
      outline=new Outline(result,saved)
      if(saved && !outline.restored && result.rows.length) notice="Previous selection unavailable"
      await tick()
    } catch(e) {
      if(active!==pending || cancelling) return
      // A template was chosen while the replacement batch was being staged.
      // Keep that choice usable on the retained generation if loading failed.
      if(kind==="reload" && generation && !outline) return await load("view",message(e))
      error=message(e)
    } finally {
      if(active===pending && !cancelling){
        pending=undefined
        busy=undefined
        await tick()
        focus()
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
        remember()
        outline=undefined
      }
      notice="Cancelled"
    } catch(e) {
      if(active===pending) error=message(e)
    } finally {
      if(active===pending){
        cancelling=false
        pending=undefined
        busy=undefined
        if(kind==="reload" && !outline && workspace?.generation) void load("view",error)
        else focus()
      }
    }
  }
  function choose(index:number){
    if(!workspace || (index===entry && outline)) {focus();return}
    remember()
    entry=index
    outline=undefined
    finding=false
    if(busy!=="reload" && workspace.generation) {
      cancelling=false
      void load("view")
    }
    void tick().then(focus)
  }
  async function show(which:typeof menu){
    menu=which
    finding=false
    query=""
    cursor=which==="picker"?entry:0
    if(which==="sources") void client.state().catch(e=>{error=message(e)})
    await tick()
    if(!dialog) return
    dialog.showModal()
    if(which!=="sources") input?.focus()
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
    if(item.action) dispatch(item.action)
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
  function dispatch(action:Command){
    if(!workspace) return
    const n=workspace.templates.length
    switch(action){
      case "previous":case "next":choose((entry+(action==="next"?1:-1)+n)%n);break
      case "picker":case "sources":case "help":void show(action);break
      case "find":
        if(outline){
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
      default:tree?.act(action);focus()
    }
  }
  function globalKey(e:KeyboardEvent){
    if(!workspace || menu || e.defaultPrevented || e.isComposing) return
    const cmd=shortcut(e)
    if(cmd==="cancel" && finding){
      finding=false
      focus()
    } else if(cmd && (cmd==="cancel" || cmd==="help" || (!outline && !(e.target instanceof HTMLInputElement || e.target instanceof HTMLButtonElement)))){
      e.preventDefault()
      dispatch(cmd)
    }
  }
</script>

<svelte:window onkeydown={globalKey}/>
<svelte:head><title>{workspace ? workspace.templates[entry]+" · Reorg" : "Reorg"}</title></svelte:head>

{#snippet brand()}
  <strong class="brand"><img src="/icon.svg" width="22" height="22" alt="">Reorg</strong>
{/snippet}
{#snippet tool(action:Command,icon:Parameters<typeof Icon>[1]["name"])}
  <button class="icon" aria-label={commands[action][1]} title={commands[action][1]+"  ("+commands[action][0]+")"}
    onclick={()=>dispatch(action)}><Icon name={icon}/></button>
{/snippet}

<div class={["shell",{dark}]}>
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
      <span>{workspace.templates[entry]}</span><Icon name="down"/>
    </button>
    {@render tool("previous","left")}{@render tool("next","right")}
    <span class="grow"></span>
    {@render tool("find","find")}
    {@render tool("collapse","collapse")}{@render tool("expand","expand")}
    <span class="divider"></span>
    <button aria-label="List sources" title="List sources (f)" onclick={()=>dispatch("sources")}>
      <Icon name="sources"/><span class="optional">{workspace.sources.length} {workspace.sources.length===1?"source":"sources"}</span>
    </button>
    {@render tool("reload","reload")}{@render tool("theme",dark?"light":"dark")}{@render tool("help","help")}
  </header>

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
  {#if busy || error || notice || warning}
    <div class={["message",{failure:error!==""}]} role="status">
      {#if busy}
        {busy==="reload"?"Loading sources…":"Evaluating template…"}
        {#if outline} Showing the previous snapshot.{/if}
        <button disabled={cancelling} onclick={cancel}>{cancelling?"Cancelling…":"Cancel"} <kbd>Esc</kbd></button>
      {:else if error}
        {error} {outline?"Showing the previous snapshot.":""}
        <button onclick={()=>load(workspace?.generation && !outline?"view":"reload")}>Retry</button>
      {:else}
        {warning || notice}
        {#if !outline}<button onclick={()=>load(workspace?.generation?"view":"reload")}>Retry</button>{/if}
      {/if}
    </div>
  {/if}

  <main class="panes" bind:this={main} tabindex="-1">
    {#if outline}
      {#key outline}
        <Tree model={outline} label={workspace.templates[entry]} bookmark={saved} {dispatch} bind:this={tree}
          status={(i,n)=>{position=i;total=n}}/>
      {/key}
    {:else if !busy}
      <p class="blank">Choose a template with <kbd>t</kbd> or reload sources with <kbd>r</kbd>.</p>
    {/if}
  </main>
  <footer>
    <span class="optional">{workspace.name}</span>
    {#if outline}
      <span>{outline.table.occurrences.toLocaleString()} occurrences</span>
      <span>{position.toLocaleString()} / {total.toLocaleString()} visible</span>
    {/if}
    {#if workspace.warnings.length || outline?.table.warnings.length}
      <button onclick={()=>show("sources")}>Warnings</button>
    {/if}
    <span class="grow"></span>
    <span class="hints"><kbd>t</kbd> Templates <kbd>/</kbd> Find <kbd>F8</kbd> Commands</span>
  </footer>

  <dialog bind:this={dialog} oncancel={e=>{e.preventDefault();dismiss()}} aria-label={menu==="sources"?"Sources":menu==="help"?"Commands":"Templates"}>
    <div class="menu-head">
      <strong>{menu==="sources"?"Sources":menu==="help"?"Commands":"Templates"}</strong>
      <button aria-label="Close" onclick={dismiss}><Icon name="close"/></button>
    </div>
    {#if menu==="sources"}
      <div class="choices">
        {#each workspace.sources as source}
          <div class="source"><b>{source.alias}</b><span>{source.adapter}</span>
            <code title={source.revision}>{source.revision.slice(0,10)}</code><span>{source.count} records</span></div>
        {/each}
        {#each [...workspace.warnings,...(outline?.table.warnings??[])] as item}<p>{item}</p>{/each}
        <button onclick={()=>{dismiss();dispatch("reload")}}><Icon name="reload"/>Reload sources</button>
      </div>
    {:else if menu}
      <input bind:this={input} aria-label={menu==="picker"?"Search templates":"Search commands"} placeholder="Type to filter…"
        role="combobox" aria-expanded="true" aria-controls="choices" aria-activedescendant={menuItems.length?"choice-"+cursor:undefined}
        bind:value={query} oninput={()=>cursor=0} onkeydown={pickerKey}/>
      <div class="choices" id="choices" role="listbox" aria-label="Choices">
        {#each menuItems as item,i}
          <button id={"choice-"+i} role="option" aria-selected={cursor===i} tabindex="-1"
            class={{current:cursor===i}} onclick={()=>accept(i)}>
            {item.name}
            {#if item.action}<kbd>{commands[item.action][0]}</kbd>
            {:else if item.index===entry}<Icon name="check"/>{/if}
          </button>
        {:else}<p>No matches</p>{/each}
      </div>
    {/if}
  </dialog>
{/if}
</div>
