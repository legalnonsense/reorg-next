<script lang="ts">
  import {tick,untrack,type Snippet} from "svelte"
  import {readReorg,compileReorg,type Span} from "../src/language/index.js"
  import type {ScriptClause as Clause} from "../src/language/script.js"
  import {paths,insertScriptClause} from "../src/workspace/script-tools.js"
  import {normalized,type Draft,type Edit} from "../src/workspace/drafts.js"
  import type {Language} from "../src/workspace/protocol.js"
  type Panel="structure"|"properties"
  let {draft,language,pos=$bindable(0),apply,reveal,link,visible,bar,divider,showProps,fields}:{
    draft:Draft,language:Language,pos:number,apply:(expected:string,edits:Edit[],focus:number)=>void,
    reveal:(span:Span,focus:boolean)=>void,link:(span?:Span)=>void,visible:(panel:Panel)=>boolean,
    bar:Snippet<[panel:Panel]>,divider:Snippet<[panel:Panel]>,showProps:()=>void,fields:()=>void
  }=$props()
  const text=$derived(normalized(draft.text))
  const doc=$derived(readReorg(text))
  const keys=$derived(paths(language,doc))
  type Item={c:Clause,owner:Clause,depth:number}
  const list=$derived.by(()=>{
    const out:Item[]=[]
    function walk(c:Clause,parent:Clause,depth:number){
      out.push({c,owner:c.children?c:parent,depth})
      c.children?.forEach(child=>walk(child,c,depth+1))
    }
    if(doc.script)walk(doc.script,doc.script,0)
    return out
  })
  const item=$derived(list.findLast(({c})=>c.from<=pos && c.to>=pos)??list[0])
  const c=$derived(item?.c)
  const owner=$derived(item?.owner)
  const content=(clause:Clause)=>text.slice(clause.value,clause.end)
  let host=$state.raw<HTMLDivElement>(),message=$state(""),kind=$state(""),raw=$state(""),confirm=$state(false)
  let key=$state(".title"),mode=$state("value"),op=$state("==="),value=$state(""),descending=$state(false)
  let aliases=$state<string[]>([])
  const labels:Record<string,string>={view:"View",from:"Sources",sources:"Source collection",append:"Append sources",where:"Filter",group:"Group",sort:"Sort",
    format:"Display",section:"Section",branch:"Branch",field:"Field",heading:"Heading",order:"Sort groups",navigate:"Navigate by day",keepEmpty:"Keep empty",expand:"Expand",measure:"Total"}
  const selected=$derived(kind||c?.kind)
  const pinned=$derived(language.sources.filter(s=>!s.selectedByPath))
  const grouped=$derived(owner?.kind==="group" && !!content(owner) || owner?.children?.some(n=>n.kind==="group" && !n.children))
  const additions=$derived([
    ...(owner?.kind!=="view" && !owner?.children?.some(n=>["from","append"].includes(n.kind))?["from","append"]:[]),
    "where","group","sort","format",...(grouped?["heading","order","keepEmpty"]:[])
  ])
  const snippet=$derived.by(()=>{
    if(selected==="where"){
      const val=/^(true|false|null|-?\d+(\.\d+)?)$/.test(value)?value:JSON.stringify(value)
      if(op==="in" || op==="not in")return key+" "+op+" "+value
      return op==="has"?key+".includes("+val+")":op==="exists"?"!missing("+key+")":key+" "+op+" "+val
    }
    if(selected==="group")return mode==="fixed"?JSON.stringify(value):mode==="none"?"":mode==="each"?".@"+key.slice(1):mode==="drill"?".!"+key.slice(1):key
    if(selected==="sort")return key+(mode==="first"?"[0]":"")+(descending?" descending":"")
    if(selected==="order")return (kind || text.startsWith("sort",c.from)?"":"key ")+(descending?"descending":"ascending")
    if(selected==="format")return key
    if(selected==="from" || selected==="append")return JSON.stringify(aliases)
    return raw
  })
  function reset(clause:Clause){
    kind="";confirm=false;message=""
    raw=content(clause)
    const field=raw.replace(/^\.[@!]/,".").replace(/\[0\](?=\s*(?:desc|asc)?$)/,"")
    key=keys.filter(k=>field.startsWith(k)).sort((a,b)=>b.length-a.length)[0]??(keys.includes(".title")?".title":keys[0]??"meta.id")
    mode=raw.startsWith(".@")?"each":raw.startsWith(".!")?"drill":raw.startsWith(key+"[0]")?"first":"value"
    descending=/(?:^|\s)desc(ending)?$/.test(raw);value="";op="==="
    if(clause.kind==="where"){
      const tail=raw.slice(key.length).trim()
      const membership=/^(not in|in)\s+(.+)$/.exec(tail)
      if(membership){op=membership[1];value=membership[2]}
      const compare=/^(===|!==|<|>)\s*(.+)$/.exec(tail)
      const includes=/^\.includes\((.+)\)$/.exec(tail)
      if(compare||includes){
        op=compare?.[1]??"has"
        try{value=String(JSON.parse(compare?.[2]??includes![1]))}catch{value=""}
      }
    }
    if(clause.kind==="group" && !raw)mode="none"
    try{
      const arr=JSON.parse(raw)
      if(clause.kind==="group" && typeof arr==="string"){mode="fixed";value=arr}
      aliases=Array.isArray(arr)?arr:[]
    }catch{aliases=pinned.filter(s=>raw==="all"||raw==="org"&&s.adapter==="org").map(s=>s.alias)}
  }
  $effect(()=>{const clause=c;if(clause)untrack(()=>reset(clause));link(owner)})
  export function focus(){host?.querySelector<HTMLElement>('[aria-current=true]')?.focus()}
  export function sync(n:number){pos=n;void tick().then(()=>host?.querySelector('[aria-current=true]')?.scrollIntoView({block:"nearest"}))}
  function choose(item:Item){
    pos=item.c.from
    reset(item.c)
    reveal(item.c,false)
    showProps()
  }
  function add(k:string){
    reset(c)
    mode="value";descending=false;value="";op="==="
    kind=k
    raw=k==="from"||k==="append"?'org("*.org")':k==="heading"?"key":k==="order"?"ascending":key
    showProps()
  }
  function patch(edit:Edit,anchor=edit.from){
    try{
      compileReorg(text.slice(0,edit.from)+edit.insert+text.slice(edit.to),{libraries:language.libraries})
      apply(text,[edit],anchor)
      pos=anchor
      message="";kind="";confirm=false
    }catch(e){message=String(e)}
  }
  function commit(payload:string){
    if(!kind){
      if(c.bare && !payload)payload="{}"
      const gap=c.kind==="group" && c.children && !content(c) && payload?" ":""
      return patch({from:c.value,to:c.end,insert:payload+gap},c.from)
    }
    const edit=insertScriptClause(text,owner,kind,payload)
    patch(edit,edit.from+Math.max(0,edit.insert.indexOf(kind==="order"?"sort groups":kind)))
  }
</script>
{#if visible("structure")}
<section class="builder structure" aria-label="Template structure">
  {@render bar("structure")}
  <div class="structure-list script-list" bind:this={host}>
    {#each list as node}
      <button aria-current={node.c===c} style:padding-left={10+node.depth*14+"px"} onclick={()=>choose(node)}>
        <b>{labels[node.c.kind]??node.c.kind}</b><code>{content(node.c)}</code>
      </button>
    {/each}
  </div>
  <div class="structure-actions"><button class="link" onclick={fields}>Browse fields <kbd>F7</kbd></button></div>
</section>
{@render divider("structure")}
{/if}
{#if visible("properties")}
<section class="builder properties" aria-label="Properties">
  {@render bar("properties")}
  <div class="property-body">
    {#if c}
      <div class="bar"><strong>{kind?"Add ":""}{labels[selected]??selected}</strong><span class="grow"></span>
        {#if kind}<button onclick={()=>reset(c)}>Cancel</button>{:else}<button class="link" onclick={()=>reveal(c,true)}>Edit source ↗</button>{/if}
      </div>
      {#if !kind}<pre>{text.slice(c.from,c.end)}</pre>{/if}
      {#if ["where","group","sort","order","format"].includes(selected)}
        {#if selected!=="order" && (selected!=="group" || !["fixed","none"].includes(mode))}
          <label class="stack">Record field<select bind:value={key}>{#each keys as k}<option>{k}</option>{/each}</select></label>
        {/if}
        {#if selected==="where"}
          <label class="stack">Condition<select bind:value={op}>
            <option value="===">Equals</option><option value="!==">Does not equal</option>
            <option value="in">In list</option><option value="not in">Not in list</option>
            <option value="has">Contains</option><option value="exists">Is present</option>
            <option value="<">Before or less than</option><option value=">">After or greater than</option>
          </select></label>
          {#if op==="in" || op==="not in"}<small>Use a list such as ["TASK", "WAITING"] or a variable name.</small>{/if}
          {#if op!=="exists"}<label class="stack">Value<input bind:value/></label>{/if}
        {:else if selected==="group"}
          <label class="stack">Group by<select bind:value={mode}>
            <option value="value">One value</option><option value="each">Each item in a list</option>
            <option value="drill">Each level of a path</option>
            <option value="fixed">Fixed heading</option>
            {#if kind || c.children}<option value="none">No heading</option>{/if}
          </select></label>
          {#if mode==="fixed"}<label class="stack">Heading text<input bind:value/></label>{/if}
        {:else if selected==="order"}
          <label class="check"><input type="checkbox" bind:checked={descending}/> Descending</label>
        {:else if selected==="sort"}
          <label class="stack">Sort by<select bind:value={mode}><option value="value">Value</option><option value="first">First item in a list</option></select></label>
          <label class="check"><input type="checkbox" bind:checked={descending}/> Descending</label>
        {/if}
        {#if !kind && raw!==snippet}<small>Using Replace changes the entire {selected} expression. To keep other terms, edit the expression below.</small>{/if}
        <pre>{selected==="order" && (kind || text.startsWith("sort",c.from))?"sort groups":selected} {snippet}{selected==="group" && (kind || c.children)?" { … }":""}</pre>
        <button class="primary" onclick={()=>commit(snippet)}>{kind?"Add":"Replace"} {labels[selected].toLowerCase()}</button>
      {:else if selected==="from" || selected==="append"}
        <p>{selected==="append"?"Add files to inherited rows.":"Select files for this group."} Use <code>org("*.org")</code> or <code>json("items.json")</code> below.</p>
        {#each pinned as s}<label class="check"><input type="checkbox" value={s.alias} bind:group={aliases}/>{s.alias}</label>{/each}
        {#if pinned.length}<button class="primary" onclick={()=>commit(snippet)}>Set sources</button>{/if}
      {:else if selected==="keepEmpty" && kind}
        <button class="primary" onclick={()=>commit("")}>Keep empty heading</button>
      {:else if selected==="field"}<button onclick={fields}>Open Fields</button>
      {/if}
      {#if !["branch","field","keepEmpty","hide"].includes(selected)}
        <label class="stack">Custom {selected}<textarea rows="3" bind:value={raw}></textarea></label>
        {#if selected==="format" || selected==="heading"}
          <small>Quote separators and use commas for columns. Try <code>{selected==="format"?'.todo:10 bold, .title':'"Group " key bold'}</code>.</small>
        {/if}
        <button onclick={()=>commit(raw)}>Apply expression</button>
      {/if}
      {#if !kind && selected!=="view" && (selected!=="from" || owner.kind!=="view")}
        <button class="danger" onclick={()=>confirm?patch({from:c.from,to:c.to,insert:""},owner.from):confirm=true}>{confirm?"Confirm delete":"Delete"}</button>
      {/if}
      {#if message}<p role="alert">{message}</p>{/if}
      <p class="section-label">Add to {owner.kind}</p>
      <div class="bar">
        {#each additions as k}
          {#if ["where","group"].includes(k)||!owner.children?.some(n=>n.kind===k)}
            <button class="link" onclick={()=>add(k)}>＋ {labels[k]}</button>
          {/if}
        {/each}
      </div>
    {:else}
      <p>Fix the syntax in Source to resume building.</p>
      <button onclick={()=>reveal(doc.diagnostics[0]??{from:0,to:0},true)}>Open Source</button>
    {/if}
    {#if draft.issues.length}<button class="build-error" onclick={()=>reveal(draft.issues[0],true)}>{draft.issues[0].message}</button>{/if}
  </div>
</section>
{@render divider("properties")}
{/if}
