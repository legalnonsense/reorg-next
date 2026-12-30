<script lang="ts">
  import { tick, onMount } from "svelte"
  import type { Outline, Bookmark, Branch } from "../src/workspace/outline.js"
  import type { Command } from "./commands.js"
  import { Heights } from "../src/workspace/heights.js"
  import Rich from "./Rich.svelte"
  import type {Action} from "../src/language/session.js"
  import { shortcut } from "./commands.js"

  let {model, marks, mark, label, bookmark, dispatch, status,bound,activate,enabled,pick,highlight,following=false,empty="This view has no entries."}:{
    marks:Set<number>,mark:(i:number)=>void,following?:boolean,empty?:string,model:Outline, label:string, bookmark?:Bookmark, dispatch:(action:Command)=>void,
    status:(position:number,total:number)=>void
    pick?:(row:number)=>void,highlight?:{from:number,to:number}
    bound:(event:KeyboardEvent)=>void,activate:(action:Action)=>void,enabled:boolean
  }=$props()
  let viewport:HTMLDivElement
  let height=$state(0), size=$state(24), top=$state(0), version=$state(0)
  const mixed=$derived(!!model.table.native?.rich)
  let heights:Heights|undefined
  let observer:ResizeObserver|undefined
  const measured=new Map<number,number>()
  function reset(clear=false){
    if(!mixed) return
    if(clear) measured.clear()
    heights=new Heights(model.visible.length,size)
    for(const [i,h] of measured) heights.set(model.rank[i],h)
  }
  function offset(rank:number){return heights?.top(rank)??rank*size}
  function rankAt(y:number){return heights?.at(y)??Math.floor(y/size)}
  const frame=$derived.by(()=>{
    const first=rankAt(top)
    return {version,selected:model.selected, length:offset(model.visible.length),
      nodes:model.window(first-8,rankAt(height+top)+9)}
  })
  function y(i:number,_version:number){return offset(model.rank[i])}
  function measure(el:HTMLElement) {
    if(!mixed) return
    // Mount actions can precede the viewport's onMount.
    void tick().then(()=>{if(el.isConnected) observer?.observe(el)})
    return ()=>observer?.unobserve(el)
  }
  export function save() {
    const mark=model.bookmark(viewport.scrollTop,viewport.scrollLeft,viewport.clientHeight,size,heights)
    return mark
  }
  export function focus() { viewport.focus({preventScroll:true}) }
  // Keep a keyboard reveal in view as estimates turn into measurements.
  // Manual scrolling releases it so a distant selection cannot pull us back.
  let keepInView=false
  function scrolled(event:Event) {
    const y=(event.currentTarget as HTMLElement).scrollTop
    if(Math.abs(top-y)>1) keepInView=false
    top=y
  }
  function update(reveal=true) {
    keepInView=reveal
    if(reveal && model.selected>=0){
      const rank=model.rank[model.selected]
      top=Math.max(0,Math.min(offset(rank),Math.max(top,offset(rank+1)-viewport.clientHeight)))
    }
    version++
    status(model.selected<0 ? 0 : model.rank[model.selected]+1,model.visible.length)
    const current=version
    void tick().then(()=>{
      if(!viewport || current!==version) return
      viewport.scrollTop=top
      if(reveal && model.selected>=0){
        const inset=(model.depth[model.selected]-1)*18
        if(inset<viewport.scrollLeft || inset+60>viewport.scrollLeft+viewport.clientWidth)
          viewport.scrollLeft=Math.max(0,inset-18)
      }
    })
  }
  onMount(()=>{
    size=parseFloat(getComputedStyle(viewport).lineHeight)
    reset()
    if(bookmark){
      top=offset(model.restoredTop)+bookmark.offset
      viewport.scrollLeft=bookmark.left
    }
    update(bookmark?.inView ?? true)
    if(!mixed) return
    let width=viewport.clientWidth, previousHeight=viewport.clientHeight
    let pending=0
    const changes=new Map<number,number>()
    observer=new ResizeObserver(entries=>{
      for(const e of entries) changes.set(Number((e.target as HTMLElement).dataset.row),e.borderBoxSize[0]?.blockSize??e.target.getBoundingClientRect().height)
      if(pending) return
      pending=requestAnimationFrame(()=>{
        pending=0
        const first=rankAt(top),delta=top-offset(first)
        for(const [i,h] of changes) if(h>0) { measured.set(i,h);heights?.set(model.rank[i],h) }
        changes.clear()
        top=offset(first)+delta
        update(keepInView)
      })
    })
    const resize=new ResizeObserver(()=>{
      const line=parseFloat(getComputedStyle(viewport).lineHeight)
      if(width===viewport.clientWidth && size===line) {
        if(previousHeight!==viewport.clientHeight) update(keepInView)
        previousHeight=viewport.clientHeight
        return
      }
      previousHeight=viewport.clientHeight
      width=viewport.clientWidth
      const first=rankAt(top),delta=top-offset(first)
      size=line
      changes.clear()
      reset(true)
      top=offset(first)+delta
      observer?.disconnect()
      for(const el of viewport.querySelectorAll<HTMLElement>("[data-row]")) observer?.observe(el)
      update(keepInView)
    })
    resize.observe(viewport)
    return ()=>{resize.disconnect();observer?.disconnect();cancelAnimationFrame(pending)}
  })
  export function jump(i:number) {model.reveal(i);reset();update()}
  export function act(action:Command) {
    const before=model.visible
    const page=Math.max(1,Math.floor(height/size)-1)
    const rank=model.rank[model.selected]
    const byPage=(dir:number)=>model.move(!heights?dir*page:
      dir*Math.max(1,Math.abs(rankAt(offset(rank)+dir*Math.max(size,height-size))-rank)))
    switch(action){
      case "up":model.move(-1);break
      case "down":model.move(1);break
      case "back":byPage(-1);break
      case "forward":byPage(1);break
      case "first":model.move(-Infinity);break
      case "last":model.move(Infinity);break
      case "left":case "right":model.arrow(action==="right");break
      case "toggle":if(model.selected>=0) model.fold(!model.folded(model.selected));break
      case "close":case "open":model.fold(action==="close","subtree");break
      case "collapse":case "expand":model.fold(action==="collapse","all");break
      case "siblings":model.fold(false,"siblings");break
      default:return
    }
    if(model.visible!==before) reset()
    update()
  }
  function linked(i:number) {
    const owner=model.table.native?.owners[i]
    return owner!==undefined && highlight && owner>=highlight.from && owner<highlight.to
  }
  function key(event:KeyboardEvent) {
    if(event.isComposing) return
    bound(event)
    if(event.defaultPrevented) return
    const cmd=shortcut(event)
    if(cmd && cmd!=="help" && cmd!=="cancel") {
      event.preventDefault()
      dispatch(cmd)
      // Template switching clears the previous model synchronously.
      if(["up","down","first","last","back","forward","left","right"].includes(cmd) && model?.selected>=0)
        pick?.(model.selected)
    }
  }
  function context(event:MouseEvent) {
    const item=(event.target as Element).closest<HTMLElement>("[data-row]")
    if(!item) return
    const i=Number(item.dataset.row)
    if(!model.rows[i][4]?.editable) return
    event.preventDefault()
    focus()
    model.selected=i
    update()
    dispatch("taskActions")
  }
  function click(event:MouseEvent) {
    const target=event.target as Element
    const item=target.closest<HTMLElement>("[data-row]")
    if(!item) return
    focus()
    const i=Number(item.dataset.row)
    model.selected=i
    pick?.(i)
    const command=target.closest<HTMLElement>("[data-action]")?.dataset.action
    if(!command && event.shiftKey && model.rows[i][4]?.record!==undefined){
      update()
      mark(i)
      return
    }
    if(!command && model.branch(i) && (target.closest(".marker") || event.detail===2)){
      model.fold(!model.folded(i),event.shiftKey?"subtree":"one")
      reset()
    }
    update()
    if(!command && event.detail===2 && model.rows[i][4]?.kind==="leaf") dispatch(model.rows[i][4]?.editable?"editEntry":"details")
    if(command){
      const action=model.table.native?.menus[model.rows[i][4]?.menu??-1]?.find(a=>a.command===command && a.scope==="inline")
      if(action) activate(action)
    }
  }
</script>

{#snippet item(node:Branch)}
  {const i=$derived(node.index)}
  {const row=$derived(model.rows[i])}
  {const parent=$derived(model.parent(i))}
  {const branch=$derived(model.branch(i))}
  {const heading=$derived(row[4]?.kind==="heading" || branch)}
  <div role="treeitem" id={"row-"+i} aria-level={model.depth[i]}
    aria-posinset={model.position[i]} aria-setsize={model.count[parent+1]}
    aria-selected={frame.selected===i} aria-expanded={branch ? !model.folded(node.index) : undefined}
    aria-label={(marks.has(i)?"Marked for copying. ":"")+(row[3] || (heading?"Empty heading":"Empty entry"))}>
    <div class={["row",{branch,heading,mixed,related:following && i!==frame.selected && row[4]?.record!==undefined && row[4].record===model.rows[frame.selected]?.[4]?.record,linked:linked(i),chosen:frame.selected===i}]} data-row={i} {@attach measure}
      style:top={y(node.index,frame.version)+"px"} style:padding-left={12+(model.depth[i]-1)*18+"px"}
      title={row[3]}>
      <span class="marker" aria-hidden="true">
        {#if branch}<svg width="12" height="12" viewBox="0 0 12 12"><path fill="currentColor" d={model.folded(node.index)?"M4 2l6 4-6 4z":"M2 4h8l-4 6z"}/></svg>
        {:else if marks.has(i)}<strong>✓</strong>{:else}<span class="dot"></span>{/if}
      </span>
      <span class="row-text">{#if row[4]?.display}
        <Rich value={row[4].display} menu={model.table.native?.menus[row[4]?.menu??-1]??[]} {enabled}/>
      {:else}{row[3]}{/if}</span>
    </div>
    {#if node.children.length}
      <div role="group">{#each node.children as child (child.index)}{@render item(child)}{/each}</div>
    {/if}
  </div>
{/snippet}

<div class="tree" role="tree" aria-label={label} tabindex="0" bind:this={viewport} bind:clientHeight={height}
  aria-activedescendant={frame.selected>=0?"row-"+frame.selected:undefined}
  onscroll={scrolled} onkeydown={key} oncontextmenu={context} onclick={click}>
  <div class="canvas" style:height={frame.length+"px"}>
    {#each frame.nodes as node (node.index)}{@render item(node)}{/each}
  </div>
  {#if !frame.length}<p class="blank">{model.filtered?"No entries match these filters.":empty}</p>{/if}
</div>
