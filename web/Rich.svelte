<script lang="ts">
  import {runs,type Cell,type Presentation,type Style} from "../src/presentation.js"
  import type {Action} from "../src/language/session.js"

  let {value,menu,enabled}:{value:Presentation,menu:Action[],enabled:boolean}=$props()

  // Native CSS lays out grapheme runs using the actual font and pane width.
  // Reserve fixed tracks, minima and gaps before distributing positive space.
  function tracks(cells:Cell[]) {
    let minimum=cells.length-1,weight=0
    for(const {width} of cells) {
      if(typeof width==="number") minimum+=width
      else {minimum+=width.minimum;weight+=width.weight}
    }
    return cells.map(({width})=>typeof width==="number"?width+"ch":
      "calc("+width.minimum+"ch + max(0px, 100% - "+minimum+"ch) * "+(width.weight/weight)+")").join(" ")
  }
  function color(token:Style["tone"]) {
    return token?"var(--tone-"+token+")":undefined
  }
</script>

{#snippet inline(v:Presentation|Cell)}
  {#each runs(v) as part}
    {const s=$derived(part.style)}
    <span class={["fragment",{border:s.border}]}
      style:color={color(s.tone)} style:background-color={s.background?"color-mix(in srgb, "+color(s.background)+" 22%, var(--paper))":undefined}
      style:font-weight={s.weight} style:font-style={s.italic?"italic":s.italic===false?"normal":undefined}
      style:font-size={s.scale?s.scale+"em":undefined}
      style:text-decoration-line={[s.underline?"underline":"",s.strike?"line-through":""].join(" ").trim()||undefined}
    >{#if part.command}<button class="inline-action" tabindex="-1" data-action={part.command}
        disabled={!enabled || !menu.some(a=>a.command===part.command && a.enabled)}>{part.text}</button>{:else}{part.text}{/if}</span>
  {/each}
{/snippet}

{#snippet block(v:Presentation)}
  {#if typeof v!=="string" && v.kind==="lines"}
    {#each v.children as child}{@render block(child)}{/each}
  {:else if typeof v!=="string" && v.kind==="row"}
    <span class="columns" style:grid-template-columns={tracks(v.children)}>
      {#each v.children as cell}
        <span class={["cell",cell.overflow]} style:text-align={cell.align}>{@render inline(cell)}</span>
      {/each}
    </span>
  {:else}
    <span class="logical-line">{@render inline(v)}</span>
  {/if}
{/snippet}
{@render block(value)}
