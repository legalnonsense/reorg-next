<script lang="ts">
  import {tick,type Snippet} from "svelte"
  import type {Form,Span} from "../src/language/reader.js"
  import {referenceNative} from "../src/workspace/native-language.js"
  import {ancestors,at,branch,checked,contains,describes,explain,indexDraft,label,move,op,remove,shift,step,
    type Index,type Place,type Patch,type Drop} from "../src/workspace/builder.js"
  import {choices,create,type Tools} from "../src/workspace/controls.js"
  import type {Language,Table} from "../src/workspace/protocol.js"
  import type {Draft,Edit} from "../src/workspace/drafts.js"
  import Properties from "./Properties.svelte"
  import Rich from "./Rich.svelte"

  let {draft,language,table,selected,ready,pos=$bindable(0),apply,reveal,probe,link,visible,bar,divider,showProps}:{
    draft:Draft,language:Language,table?:Table,selected:number,ready:boolean,pos:number,
    apply:(expected:string,edits:Edit[],focus:number)=>void,reveal:(range:Span,focus:boolean)=>void,
    probe:(form:Form)=>void,link:(span?:Span)=>void,visible:(panel:"structure"|"properties")=>boolean,
    bar:Snippet<[panel:"structure"|"properties"]>,divider:Snippet<[panel:"structure"|"properties"]>,showProps:()=>void
  }=$props()
  const reference=referenceNative()
  const parsed=$derived.by(()=>{
    try{return {index:indexDraft(draft.text,language)}}
    catch(e){return {error:explain(e)}}
  })
  const index=$derived(parsed.index)
  const place=$derived(index?at(index,pos):undefined)
  let tree=$state.raw<HTMLDivElement>(),panelBody=$state.raw<HTMLDivElement>(),find=$state.raw<HTMLInputElement>()
  let collapsed=$state<number[]>([]),moving=$state(false),adding=$state(false),query=$state(""),message=$state(""),confirm=$state(false),revision=$state(0)
  let drag:{index:Index,place:Place,id:number,x:number,y:number,moved:boolean}|undefined
  let suppressClick=false
  let over=$state<number>(),side=$state<Drop>("inside")
  const shown=$derived(index?.places.filter(p=>!collapsed.some(start=>{
    const entry=index?.places.find(x=>x.form.from===start)
    return start!==p.form.from && entry && contains(entry.form,p.form.from)
  }))??[])
  const owner=$derived(place?.owner)
  // Worker offsets are meaningful only for the current successful version.
  const hits=$derived.by(()=>{
    if(!owner || !table?.native) return
    let count=0,sample=-1,first=-1
    const owners=table.native.owners
    for(let i=0;i<owners.length;i++){
      if(!contains(owner,owners[i])) continue
      if(first<0) first=i
      if(table.rows[i][4]?.kind!=="heading"){
        count++
        if(sample<0) sample=i
      }
    }
    return {count,sample:sample>=0?sample:first}
  })
  const counts=$derived(owner && op(place?.form)==="measure"?table?.native?.counts[owner.from]:undefined)
  const sample=$derived.by(()=>{
    if(!hits || !table?.native || !owner || !place) return
    if(counts) return table.rows[counts.row]
    const heading=["heading","section","group","measure","order"].includes(op(place.form))
    const i=contains(owner,table.native.owners[selected]) && (table.rows[selected]?.[4]?.kind==="heading")===heading?selected:
      heading?table.native.owners.findIndex((offset,i)=>offset===owner.from && table?.rows[i][4]?.kind==="heading"):hits.sample
    return table.rows[i<0?hits.sample:i]
  })
  const additions=$derived(owner && index?choices(index,owner,language).filter(x=>
    (x.label+" "+x.kind+" "+x.section).toLowerCase().includes(query.toLowerCase())):[])
  const tools=$derived.by(()=>{
    const captured=index
    return captured?{index:captured,language,change:(patch:Patch)=>commit(captured,patch),
      open:(f:Form)=>reveal(f,true),ready,probe,error:fail} satisfies Tools:undefined
  })
  $effect(()=>{
    const target=place
    link(target && table?{from:target.owner.from,to:target.owner.to}:undefined)
    if(!target || !index) return
    if(collapsed.some(n=>n!==target.form.from && ancestors(index!,target).some(a=>a.form.from===n)))
      collapsed=collapsed.filter(n=>!ancestors(index!,target).some(a=>a.form.from===n))
    void tick().then(()=>active()?.scrollIntoView({block:"nearest"}))
  })
  function active(){return tree?.querySelector<HTMLElement>('[aria-selected="true"]')}
  export function focus(){active()?.focus({preventScroll:true})}
  export function sync(at:number){
    moving=adding=confirm=false
    message=""
    pos=at
    revision++
    if(panelBody) panelBody.scrollTop=0
  }
  function select(f:Form,keyboard=false) {
    sync(f.from)
    reveal(f,false)
    if(keyboard) void tick().then(focus)
  }
  function fail(why:string) {
    message=why
    revision++
  }
  function commit(before:Index,patch:Patch) {
    if(before!==index || !place) return fail("Source changed. Select the item again.")
    try {
      const edits=checked(before,language,patch)
      const old=place.form.from
      const next=patch.focus??edits.reduce((n,e)=>e.from<old?n+e.insert.length-(e.to-e.from):n,old)
      const wasTree=tree?.contains(document.activeElement)
      apply(before.doc.text,edits,next)
      message=""
      pos=next
      confirm=adding=moving=false
      collapsed=collapsed.flatMap(n=>edits.some(e=>contains(e,n))?[]:
        [edits.reduce((a,e)=>e.to<=n?a+e.insert.length-e.to+e.from:a,n)])
      if(patch.focus!==undefined && panelBody) panelBody.scrollTop=0
      if(wasTree) void tick().then(focus)
    } catch(e){fail(explain(e))}
  }
  function insert(kind:string) {
    if(!index || !owner) return
    commit(index,create(index,owner,kind,language))
    if(!message) {
      showProps()
      void tick().then(()=>panelBody?.querySelector<HTMLElement>("input:not([type=checkbox]),.expr-head button,select")?.focus({preventScroll:true}))
    }
  }
  function addHere(p:Place) {
    select(p.form)
    showProps()
    query=""
    adding=true
    void tick().then(()=>find?.focus())
  }
  function action(which:"up"|"down"|"in"|"out"|"copy"|"delete") {
    if(!index || !place) return
    if(which==="delete" && !confirm) {
      showProps()
      moving=adding=false
      confirm=true
      void tick().then(()=>panelBody?.querySelector<HTMLElement>(".danger")?.focus())
      return
    }
    try {commit(index,which==="delete"?remove(index,place):shift(index,place,which))}
    catch(e){fail(explain(e))}
    confirm=false
  }
  function destinations(doc:Index,p:Place) {
    return doc.places.filter(x=>x.form===x.owner && !contains(p.form,x.form.from) && x.form!==p.parent)
  }
  function chooseParent() {
    showProps()
    confirm=adding=false
    moving=true
    void tick().then(()=>panelBody?.querySelector<HTMLElement>("button")?.focus())
  }
  function relocate(target:Place) {
    if(!place || !index) return
    try {commit(index,move(index,place,target,"inside"))}
    catch(e){fail(explain(e))}
    if(!message) void tick().then(focus)
  }
  function toggle(p:Place) {
    const n=p.form.from
    if(collapsed.includes(n)) collapsed=collapsed.filter(x=>x!==n)
    else {collapsed.push(n);select(p.form)}
  }
  function key(e:KeyboardEvent,p:Place) {
    if(e.ctrlKey || e.metaKey || e.isComposing) return
    const i=shown.indexOf(p)
    const to=(n:number)=>{if(shown[n])select(shown[n].form,true)}
    const directions={ArrowUp:"up",ArrowDown:"down",ArrowLeft:"out",ArrowRight:"in"} as const
    if(e.altKey && Object.hasOwn(directions,e.key)) action(directions[e.key as keyof typeof directions])
    else if(e.key==="ArrowUp") to(i-1)
    else if(e.key==="ArrowDown") to(i+1)
    else if(e.key==="Home") to(0)
    else if(e.key==="End") to(shown.length-1)
    else if(e.key==="ArrowLeft" && p.parent) select(p.parent,true)
    else if(e.key==="ArrowRight" && p.form===p.owner) {
      if(collapsed.includes(p.form.from))toggle(p)
      else if(shown[i+1]?.parent===p.form) to(i+1)
    }
    else if(e.key===" " && p.form===p.owner) toggle(p)
    else if(e.key==="+" || e.key==="Insert") addHere(p)
    else if(e.key==="d" && branch(p.form)) action("copy")
    else if(e.key==="m" && (branch(p.form)||step(p.form))) chooseParent()
    else if(e.key==="Delete") action("delete")
    else if(e.key==="Enter") {
      showProps()
      void tick().then(()=>panelBody?.querySelector<HTMLElement>("input,select,button")?.focus())
    } else return
    e.preventDefault()
    e.stopPropagation()
  }
  function begin(e:PointerEvent,p:Place) {
    suppressClick=false
    if(!index || e.button!==0 || !(step(p.form)||branch(p.form)) || (branch(p.form) && (e.target as Element).closest(".caret"))) return
    drag={index,place:p,id:e.pointerId,x:e.clientX,y:e.clientY,moved:false}
    const button=e.currentTarget as HTMLElement
    button.setPointerCapture(e.pointerId)
  }
  function aim(e:PointerEvent) {
    if(!drag || drag.id!==e.pointerId || !tree) return
    if(!drag.moved && Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<5) return
    drag.moved=true
    const rect=tree.getBoundingClientRect()
    if(e.clientY>rect.bottom-14) tree.scrollTop+=12
    if(e.clientY<rect.top+14) tree.scrollTop-=12
    const el=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>("[data-at]")
    over=undefined
    if(!el || !tree.contains(el)) return
    const box=el.getBoundingClientRect(),part=(e.clientY-box.top)/box.height
    const p=at(drag.index,Number(el.dataset.at))
    over=p.form.from
    side=p.form===p.owner && (p.form===drag.index.root || (part>0.25 && part<0.75))?"inside":part<0.5?"before":"after"
  }
  function drop(e:PointerEvent) {
    if(!drag || drag.id!==e.pointerId) return
    const from=drag,to=over
    drag=over=undefined
    if(!from.moved) return
    suppressClick=true
    if(e.type==="pointercancel" || to===undefined) return
    try{commit(from.index,move(from.index,from.place,at(from.index,to),side))}
    catch(e){fail(explain(e))}
  }
</script>

{#if visible("structure")}
<section class="builder structure" aria-label="Template structure">
  {@render bar("structure")}
  {#if index && place}
    <div class="structure-list" role="tree" aria-label="Template nodes" bind:this={tree}>
      {#each shown as p (p.form.from)}
        {const node=$derived(p.form===p.owner)}
        {const kind=$derived(op(p.form))}
        <button role="treeitem" aria-level={p.depth+1} aria-expanded={node?!collapsed.includes(p.form.from):undefined}
          aria-selected={place.form===p.form} tabindex={place.form===p.form?0:-1} class={{node}} data-kind={kind}
          data-at={p.form.from} data-drop={over===p.form.from?side:undefined}
          style:padding-left={8+p.depth*15+"px"} data-movable={step(p.form)||branch(p.form)}
          onpointerdown={e=>begin(e,p)} onpointermove={aim} onpointerup={drop} onpointercancel={drop}
          onkeydown={e=>key(e,p)}
          onclick={e=>{if(suppressClick && e.detail) return; if(node && (e.target as Element).closest(".caret"))toggle(p);else {select(p.form);showProps()}}}>
          <span aria-hidden="true" class="caret">{node?collapsed.includes(p.form.from)?"▸":"▾":step(p.form)?"⋮":"·"}</span>
          <span class="kind">{describes[kind]??kind}</span>
          {#if label(p.form)!==describes[kind]}<span class="tree-name">{label(p.form)}</span>{/if}
        </button>
      {/each}
    </div>
    <div class="structure-actions">
      <div class="bar">
        <button class="primary" title="Add at this level (Insert)" onclick={()=>addHere(place!)}>＋ Add</button>
        {#if step(place.form) || branch(place.form)}
          {#each ["up","down","out","in"] as dir,i}
            {#if i<2 || branch(place.form)}
              <button aria-label={"Move "+dir} title={"Move "+dir+" (Alt+"+"↑↓←→"[i]+")"} onclick={()=>action(dir as "up"|"down"|"out"|"in")}>{"↑↓←→"[i]}</button>
            {/if}
          {/each}
        {/if}
      </div>
      <div class="bar">
        {#if branch(place.form)||step(place.form)}<button onclick={chooseParent} title="Choose a new parent (m)">Move to…</button>{/if}
        {#if branch(place.form)}<button onclick={()=>action("copy")} title="Duplicate (d)">Duplicate</button>{/if}
        {#if place.parent && op(place.form)!=="from"}<button onclick={()=>action("delete")}>Delete</button>{/if}
        <button onclick={()=>reveal(place!.form,true)}>Source ↗</button>
      </div>
    </div>
  {:else}
    <p class="help">Visual editing paused. Repair the draft in Source or undo.</p>
    <button onclick={()=>reveal({from:0,to:0},true)}>Open Source</button>
  {/if}
</section>
{@render divider("structure")}
{/if}
{#if visible("properties")}
<section class="builder properties" aria-label="Properties">
  {@render bar("properties")}
  {#if index && place && tools}
    <nav class="crumbs" aria-label="Template path">
      {#each ancestors(index,place) as parent}
        <button onclick={()=>select(parent.form)}>{label(parent.form)}</button> ›
      {/each}
      <b>{label(place.form)||describes[op(place.form)]||op(place.form)}</b>
    </nav>
    <div class="bar prop-title">
      <strong>{describes[op(place.form)]??op(place.form)}</strong>
      <span class="grow"></span>
      <button class="link" onclick={()=>adding?adding=false:addHere(place!)}>{adding?"Close":"＋ Add here"}</button>
    </div>
    {#if message}<div class="build-error" role="alert">{message}<button onclick={()=>message=""}>Dismiss</button></div>{/if}
    {#if draft.issues[0]?.severity==="error"}
      <button class="build-error" onclick={()=>reveal(draft.issues[0],true)}>{draft.issues[0].message} ↗</button>
    {/if}
    <div class="property-body" bind:this={panelBody}>
      {#if adding}
        <input type="search" aria-label="Find a control" placeholder="Find a control…" bind:value={query} bind:this={find}
          onkeydown={e=>{if(e.key==="Escape"){adding=false;focus()}else if(e.key==="Enter" && additions.length) insert(additions[0].kind)}}/>
        {#each additions as item,i}
          {#if i===0 || additions[i-1].section!==item.section}<div class="section-label">{item.section}</div>{/if}
          <button class="add-option" data-add={item.kind} onclick={()=>insert(item.kind)}>
            <b>{item.label}</b><small>{item.help}</small>
          </button>
        {:else}<p>No matching controls at this level.</p>{/each}
      {:else if moving}
        <div class="bar"><strong>Choose a new parent</strong><button onclick={()=>{moving=false;focus()}}>Cancel</button></div>
        <p class="help">Move to the end of the selected level’s {step(place.form)?"steps":"branches"}. The new parent supplies its own records and inherited rules.</p>
        {#each destinations(index,place) as target}
          <button class="add-option" data-parent={target.form.from} onclick={()=>relocate(target)}>
            <b>{label(target.form)} · line {index.doc.text.slice(0,target.form.from).split("\n").length}</b>
            <small>{ancestors(index,target).map(p=>label(p.form)).join(" › ")}</small>
          </button>
        {:else}<p>No other parent available.</p>{/each}
      {:else if confirm}
        <p>Delete {label(place.form)||describes[op(place.form)]} and everything inside it?</p>
        <div class="bar">
          <button class="danger" onclick={()=>action("delete")}>Confirm delete</button>
          <button onclick={()=>{confirm=false;focus()}}>Keep</button>
        </div>
      {:else}
        {#key place.form.from+":"+op(place.form)+":"+revision}
          <Properties {tools} {place} {select} add={insert}/>
        {/key}
        {#if reference.get(op(place.form))}<p class="help">{reference.get(op(place.form))?.info}</p>{/if}
      {/if}
    </div>
    {#if !adding && !confirm && !moving}
      <section class="sample" aria-label="Result sample">
        <small>{hits?hits.count.toLocaleString()+" occurrences · "+(sample?"sample":"no results"):"Waiting for current preview"}</small>
        {#if counts}
          <div class="units">Sample group · {counts.occurrences} occurrences · {counts.records} records{counts.objects.map(([alias,n])=>" · "+n+" "+alias+" objects").join("")}</div>
        {/if}
        {#if sample}
          <div class="mixed">{#if sample[4]?.display}<Rich value={sample[4].display} menu={[]} enabled={false}/>{:else}{sample[3]}{/if}</div>
        {/if}
      </section>
    {/if}
  {:else}
    <div class="property-body">
      <strong>Visual editing paused</strong>
      <p class="help">{parsed.error}</p>
      <button class="primary" onclick={()=>reveal(draft.issues[0]??{from:0,to:0},true)}>Repair in Source</button>
    </div>
  {/if}
</section>
{@render divider("properties")}
{/if}
