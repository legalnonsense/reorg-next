<script lang="ts">
  import {onMount} from "svelte"
  import {catalog} from "../src/language/catalog.js"
  import type {Form} from "../src/language/reader.js"
  import {items,one,protectedRegion,replace,source,wrap} from "../src/workspace/builder.js"
  import {call,suggestions,type Suggestion,type Tools} from "../src/workspace/controls.js"

  let {tools,form,close}:{tools:Tools,form:Form,close:()=>void}=$props()
  const list=$derived(suggestions(tools.index,form,tools.language))
  let query=$state(""),category=$state("All"),search=$state.raw<HTMLInputElement>()
  let mode=$state<"replace"|"wrap">("replace")
  let pending=$state(""),literal=$state("")
  const raw=$derived(source(tools.index.doc,form))
  const options=$derived(list.filter(o=>(category==="All" || category===o.category) &&
    (mode==="replace" || ["Library","Functions","Conditions"].includes(o.category) && !o.insert.endsWith(o.name+")")) &&
    (o.name+" "+o.detail+" "+o.info).toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a,b)=>Number(b.name.toLowerCase().startsWith(query.toLowerCase()))-Number(a.name.toLowerCase().startsWith(query.toLowerCase()))))
  const sections=["All","Fields","Bindings","Conditions","Functions","Library","Value"]
  let selected=$state(0)
  const current=$derived(options[selected])
  const preview=$derived(current?code(current):"")
  function code(option:Suggestion){
    if(mode==="replace") return option.insert
    const args=option.detail.slice(1,-1).split(" ").slice(1)
    return call(option.name,args,raw)
  }
  function apply(text:string,confirmed=false) {
    if(mode==="wrap"){
      const placeholder=call(current.name,current.detail.slice(1,-1).split(" ").slice(1),"\u0000")
      const [left,right]=placeholder.split("\u0000")
      if(right===undefined) return
      tools.change({edits:wrap(form,left,right)})
    } else {
      if(protectedRegion(tools.index.doc,form)) {
        tools.error("This expression contains comments or custom code. Wrap it or edit it in Source.")
        return
      }
      if(items(form).length && !confirmed) {pending=text;return}
      tools.change(one(replace(form,text)))
    }
    close()
  }
  function pick(o:Suggestion) {
    selected=options.indexOf(o)
    apply(code(o))
  }
  function keyboard(e:KeyboardEvent) {
    if(e.isComposing) return
    if(e.key==="Escape"){e.preventDefault();close();return}
    if(e.key==="Enter" && current){e.preventDefault();pick(current)}
    if(e.key==="ArrowDown" || e.key==="ArrowUp"){
      e.preventDefault()
      selected=Math.max(0,Math.min(79,options.length-1,selected+(e.key==="ArrowDown"?1:-1)))
      search?.parentElement?.parentElement?.querySelectorAll(".catalog-choice")[selected]?.scrollIntoView({block:"nearest"})
    }
  }
  onMount(()=>{
    search?.focus({preventScroll:true})
    search?.closest(".catalog")?.scrollIntoView({block:"nearest"})
  })
</script>
<div class="catalog" role="group" aria-label="Expression catalog">
  <div class="bar">
    <button aria-pressed={mode==="replace"} onclick={()=>{mode="replace";selected=0;pending=""}}>Replace</button>
    <button aria-pressed={mode==="wrap"} onclick={()=>{mode="wrap";selected=0;pending="";category="All"}}>Wrap current</button>
    <span class="grow"></span><button aria-label="Close catalog" onclick={close}>×</button>
  </div>
  {#if pending}
    <p>Replace this expression and its arguments?</p>
    <code>{pending}</code>
    <div class="bar"><button onclick={()=>pending=""}>Keep current</button><button class="primary" onclick={()=>apply(pending,true)}>Replace expression</button></div>
  {:else}
    <div class="bar">
      <input type="search" bind:this={search} aria-label="Search fields and functions" placeholder="Search fields and functions" bind:value={query} oninput={()=>selected=0} onkeydown={keyboard}/>
      <select aria-label="Catalog category" bind:value={category} onchange={()=>selected=0}>
        {#each sections as s}{#if mode!=="wrap" || !["Fields","Bindings","Value"].includes(s)}<option>{s}</option>{/if}{/each}
      </select>
    </div>
    {#if category==="Value"}
      <input aria-label="New literal" bind:value={literal} placeholder="Text or number"/>
      <div class="bar">
        <button onclick={()=>apply(JSON.stringify(literal))}>Text</button>
        <button disabled={!literal.trim() || !Number.isFinite(+literal)} onclick={()=>apply(String(+literal))}>Number</button>
        {#each ["true","false","null","missing","[]"] as keyword}
          <button onclick={()=>apply(keyword)}>{keyword}</button>
        {/each}
      </div>
    {:else}
      <div class="catalog-list">
        {#each options.slice(0,80) as option,i}
          <button class={["catalog-choice",{current:selected===i}]} data-option={option.name}
            onpointerenter={()=>selected=i} onfocus={()=>selected=i} onclick={()=>pick(option)}>
            <span>{option.name}</span><small>{catalog.get(option.name)?.result??(option.category==="Bindings"?option.detail:option.category)}</small>
          </button>
        {:else}<p>No matches. Try a shorter name or a different category.</p>{/each}
      </div>
      {#if current}
        <div class="help"><strong>{current.detail}</strong> {current.info!==current.detail?current.info:""}
          <code>{preview.slice(0,140)}</code></div>
      {/if}
      {#if mode==="replace"}<button class="link" onclick={()=>{literal=query;category="Value"}}>Enter text, number or constant…</button>{/if}
    {/if}
  {/if}
</div>
