<script lang="ts">
  import { tick, onMount } from "svelte"
  import type { Outline, Bookmark, Branch } from "../src/workspace/outline.js"
  import type { Command } from "./commands.js"
  import { shortcut } from "./commands.js"

  let {model, label, bookmark, dispatch, status}:{
    model:Outline, label:string, bookmark?:Bookmark, dispatch:(action:Command)=>void,
    status:(position:number,total:number)=>void
  }=$props()
  let viewport:HTMLDivElement
  let height=$state(0), size=$state(24), top=$state(0), version=$state(0)
  const frame=$derived.by(()=>{
    const first=Math.floor(top/size)
    return {version,selected:model.selected, length:model.visible.length,
      nodes:model.window(first-8,Math.ceil((height+top)/size)+8)}
  })

  export function save() {
    return model.bookmark(viewport.scrollTop,viewport.scrollLeft,viewport.clientHeight,size)
  }
  export function focus() { viewport.focus({preventScroll:true}) }
  function update(reveal=true) {
    if(reveal && model.selected>=0){
      const y=model.rank[model.selected]*size
      top=Math.max(0,Math.min(y,Math.max(top,y+size-viewport.clientHeight)))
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
    if(bookmark){
      top=model.restoredTop*size+bookmark.offset
      viewport.scrollLeft=bookmark.left
    }
    update(bookmark?.inView ?? true)
  })
  export function jump(i:number) {model.reveal(i);update()}
  export function act(action:Command) {
    const page=Math.max(1,Math.floor(height/size)-1)
    switch(action){
      case "up":model.move(-1);break
      case "down":model.move(1);break
      case "back":model.move(-page);break
      case "forward":model.move(page);break
      case "first":model.move(-Infinity);break
      case "last":model.move(Infinity);break
      case "left":case "right":model.arrow(action==="right");break
      case "toggle":if(model.selected>=0) model.fold(!model.folded(model.selected));break
      case "close":case "open":model.fold(action==="close","subtree");break
      case "collapse":case "expand":model.fold(action==="collapse","all");break
      case "siblings":model.fold(false,"siblings");break
      default:return
    }
    update()
  }
  function key(event:KeyboardEvent) {
    const cmd=shortcut(event)
    if(cmd && cmd!=="help" && cmd!=="cancel") {
      event.preventDefault()
      dispatch(cmd)
    }
  }
  function click(event:MouseEvent) {
    const target=event.target as Element
    const item=target.closest<HTMLElement>("[data-row]")
    if(!item) return
    focus()
    const i=Number(item.dataset.row)
    model.selected=i
    if(model.branch(i) && (target.closest(".marker") || event.detail===2))
      model.fold(!model.folded(i),event.shiftKey?"subtree":"one")
    update()
  }
</script>

{#snippet item(node:Branch)}
  {const i=$derived(node.index)}
  {const row=$derived(model.rows[i])}
  {const parent=$derived(model.parent(i))}
  {const branch=$derived(model.branch(i))}
  <div role="treeitem" id={"row-"+i} aria-level={model.depth[i]}
    aria-posinset={model.position[i]} aria-setsize={model.count[parent+1]}
    aria-selected={frame.selected===i} aria-expanded={branch ? !model.folded(node.index) : undefined}
    aria-label={row[3] || (branch?"Empty heading":"Empty occurrence")}>
    <div class={["row",{branch,chosen:frame.selected===i}]} data-row={i}
      style:top={model.rank[node.index]*size+"px"} style:padding-left={12+(model.depth[i]-1)*18+"px"}
      title={row[3]}>
      <span class="marker" aria-hidden="true">
        {#if branch}<svg width="12" height="12" viewBox="0 0 12 12"><path fill="currentColor" d={model.folded(node.index)?"M4 2l6 4-6 4z":"M2 4h8l-4 6z"}/></svg>
        {:else}<span class="dot"></span>{/if}
      </span>
      <span class="row-text">{row[3]}</span>
    </div>
    {#if node.children.length}
      <div role="group">{#each node.children as child (child.index)}{@render item(child)}{/each}</div>
    {/if}
  </div>
{/snippet}

<div class="tree" role="tree" aria-label={label} tabindex="0" bind:this={viewport} bind:clientHeight={height}
  aria-activedescendant={frame.selected>=0?"row-"+frame.selected:undefined}
  onscroll={event=>{top=event.currentTarget.scrollTop}} onkeydown={key} onclick={click}>
  <div class="canvas" style:height={frame.length*size+"px"}>
    {#each frame.nodes as node (node.index)}{@render item(node)}{/each}
  </div>
  {#if !frame.length}<p class="blank">No occurrences in this view.</p>{/if}
</div>
