<script lang="ts">
  import type {Form,Sequence} from "../src/language/reader.js"
  import {one,replace,append,wrap,op,items,source,swap,opaque,erase,protectedRegion} from "../src/workspace/builder.js"
  import type {Tools} from "../src/workspace/controls.js"
  import {catalog} from "../src/language/catalog.js"
  import {referenceNative} from "../src/workspace/native-language.js"
  import Picker from "./Picker.svelte"

  let {tools,form,title,display=false}:{tools:Tools,form:Form,title:string,display?:boolean}=$props()
  let picker=$state<number>(),removing=$state<number>()
  const doc=$derived(tools.index.doc)
  const refs=referenceNative()
  const raw=(x:Form)=>source(doc,x)
  const labels:Record<string,string>={
    and:"All of",or:"Any of",not:"Not",if:"If",line:"Inline",lines:"Lines",row:"Columns",cell:"Column",
    span:"Style",action:"Action","=":"Equals","!=":"Not equal","<":"Before / less",">":"After / greater",
    "<=":"At most",">=":"At least",coalesce:"First available",fn:"Function"
  }
  const names:Record<string,string[]>={
    if:["Condition","Then","Else"],rank:["Ranks","Key"],"pad-left":["Text","Width","Fill"],"pad-right":["Text","Width","Fill"],
    truncate:["Text","Limit","Suffix"],"add-days":["Date","Days"],"format-date":["Date","Pattern"],"format-time":["Time","Pattern"],
    span:["Style"],flex:["Weight","Minimum"],action:["Command","Label"],fn:["Parameters","Body"]
  }
  function partLabel(f:Sequence,i:number) {
    const k=op(f)
    return (Object.hasOwn(names,k)?names[k][i-1]:undefined)??(k==="span"?"Item "+(i-1):k==="cell"?"Content "+(i-3):k==="row"?"Column "+i:k==="lines"?"Line "+i:k==="and" || k==="or"?"Condition "+i:
      ["=","!=","<",">","<=",">="].includes(k)?i===1?"Left":"Right":catalog.get(k)?.inputs[i-1]??"Item "+(f.kind==="vector"?i+1:i))
  }
  type Context="value"|"content"|"style"
  function contextFor(parent:Sequence,i:number,context:Context):Context {
    const kind=op(parent)
    if(["span","cell","line","lines","row"].includes(kind)) return "content"
    if(kind==="if" && i>1 || kind==="coalesce") return context
    return "value"
  }
  function change(f:Form,v:string){tools.change(one(replace(f,v)))}
  function number(f:Form,value:string) {
    if(!value.trim() || !Number.isFinite(+value)) {tools.error("Enter a finite number.");return}
    change(f,String(+value))
  }
  function wrapWith(f:Form,before:string,after:string) {
    tools.change({edits:wrap(f,before,after)})
  }
  function add(f:Sequence,v:string){tools.change(one(append(f,v)))}
  function drop(f:Form) {
    if(protectedRegion(doc,f)) return tools.error("This item contains comments or custom code. Edit it in Source.")
    if(removing!==f.from) {removing=f.from;return}
    tools.change(one(erase(doc,f)))
    removing=undefined
  }
  function shift(f:Sequence,i:number,dir:number){
    const a=f.items[i],b=f.items[i+dir]
    tools.change(swap(tools.index,a,b))
  }
  function layout(f:Form,kind:string) {
    if(kind==="columns") {
      if(op(f)==="line") {
        tools.change({edits:[replace(items(f)[0],"row (cell (flex 1 12) left wrap"), ...wrap(f,"",")").slice(1)]})
      } else wrapWith(f,"(row (cell (flex 1 12) left wrap ","))")
    } else if(kind==="lines") wrapWith(f,"(lines ",' (line "New line"))')
    else if(kind==="line") wrapWith(f,"(line ",' " ")')
    else if(kind==="style") wrapWith(f,"(span emphasis ",")")
    else if(kind==="if") wrapWith(f,"(if true ",' "")')
    else if(kind==="pad") wrapWith(f,"(pad-right ",' 10 " ")')
    else if(kind==="truncate") wrapWith(f,"(truncate ",' 18 "…")')
  }
  const commands=$derived(tools.index.root.items.filter(x=>op(x)==="command").map(x=>raw(items(x)[1])))
  const styles=$derived(["normal","muted","emphasis","warning",...tools.index.root.items.filter(x=>op(x)==="style").map(x=>raw(items(x)[1]))])
  function variadic(f:Sequence) {
    return f.kind==="vector" || ["and","or","coalesce","concat","join-lists","line","lines","row","span","cell"].includes(op(f))
  }
  function start(f:Sequence){return f.kind==="vector"?0:op(f)==="cell"?4:op(f)==="span" || op(f)==="fn"?2:1}
  function min(f:Sequence){return start(f)+(["line","span","cell"].includes(op(f)) || f.kind==="vector"?0:1)}
</script>

{#snippet atom(f:Form,key:string)}
  {#if f.kind==="literal" && typeof f.value==="string"}
    <input aria-label={key+" text"} type="text" value={f.value} onchange={e=>change(f,JSON.stringify(e.currentTarget.value))}/>
  {:else if f.kind==="literal" && typeof f.value==="number"}
    <input aria-label={key+" number"} type="number" step="any" value={f.value} onchange={e=>number(f,e.currentTarget.value)}/>
  {:else if f.kind==="literal" && typeof f.value==="boolean"}
    <select aria-label={key+" boolean"} value={String(f.value)} onchange={e=>change(f,e.currentTarget.value)}>
      <option>true</option><option>false</option>
    </select>
  {:else if key==="Style" && styles.includes(raw(f)) || key==="Command" && commands.includes(raw(f))}
    <select aria-label={key} value={raw(f)} onchange={e=>change(f,e.currentTarget.value)}>
      {#each key==="Style"?styles:commands as s}<option>{s}</option>{/each}
    </select>
  {:else}
    <button class="token" title={raw(f)} onclick={()=>picker=f.from}>{raw(f)}</button>
  {/if}
{/snippet}

{#snippet column(f:Sequence)}
  {const width=$derived(f.items[1])}
  <div class="bar settings">
    {#if op(width)==="flex" && items(width).slice(1).every(x=>x.kind==="literal") || width.kind==="literal"}
      <select aria-label="Column sizing" value={op(width)==="flex"?"Flexible":"Fixed"}
        onchange={e=>change(width,e.currentTarget.value==="Fixed"?"12":"(flex 1 8)")}>
        <option>Fixed</option><option>Flexible</option>
      </select>
      {#if op(width)==="flex"}
        <label>Weight {@render atom(items(width)[1],"Weight")}</label><label>Min {@render atom(items(width)[2],"Minimum")}</label>
      {:else}<label>Width {@render atom(width,"Width")}</label>{/if}
    {:else}{@render part(width,"Width",1)}{/if}
    <select aria-label="Alignment" value={raw(f.items[2])} onchange={e=>change(f.items[2],e.currentTarget.value)}>
      {#each ["left","center","right"] as a}<option>{a}</option>{/each}
    </select>
    <select aria-label="Overflow" value={raw(f.items[3])} onchange={e=>change(f.items[3],e.currentTarget.value)}>
      {#each ["wrap","clip","ellipsis"] as a}<option>{a}</option>{/each}
    </select>
  </div>
{/snippet}

{#snippet part(f:Form,key:string,depth:number,context:Context="value")}
  {const kind=$derived(op(f))}
  {const native=$derived(opaque(f) || items(f).length>128)}
  <div class="expr" data-expr={kind || f.kind}>
    <div class="bar expr-head">
      <small>{key}</small>
      {#if "items" in f}
        <strong title={refs.get(kind)?.info}>{native?"Custom expression":f.kind==="vector"?"List":kind==="cell"?"":Object.hasOwn(labels,kind)?labels[kind]:kind}</strong>
      {:else}{@render atom(f,context==="style"?"Style":key)}{/if}
      <span class="grow"></span>
      <button class="link" aria-label={"Choose "+key} title="Choose a field, value or function" onclick={()=>picker=picker===f.from?undefined:f.from}>Choose</button>
      <button aria-label={"Sample "+key} title="Evaluate on the selected result" disabled={!tools.ready} onclick={()=>tools.probe(f)}>◉</button>
      <button aria-label={"Source for "+key} title="Edit this expression in Source" onclick={()=>tools.open(f)}>〈〉</button>
    </div>
    {#if picker===f.from}<Picker {tools} form={f} close={()=>picker=undefined}/>{/if}
    {#if native && kind!=="fn"}
      <button class="code-excerpt" onclick={()=>tools.open(f)}>{raw(f).slice(0,160)}</button>
    {:else if "items" in f}
      {#if kind==="cell"}{@render column(f)}{/if}
      {#if kind==="span"}
        {@render part(f.items[1],"Style",depth+1,"style")}
        {#if op(f.items[1])!=="if"}
          <button class="link" onclick={()=>wrapWith(f.items[1],"(if true "," normal)")}>Conditional style</button>
        {/if}
      {/if}
      {#if kind==="fn"}<small>Arguments {raw(f.items[1])} · edit names in Source</small>{/if}
      <div class="arguments">
        {#each f.items as x,i}
          {#if i>=start(f)}
            <div class="operand">
              {@render part(x,partLabel(f,i),depth+1,contextFor(f,i,context))}
              {#if variadic(f)}
                <div class="inline-controls">
                  {#if i>start(f)}<button aria-label={"Move "+partLabel(f,i)+" up"} onclick={()=>shift(f,i,-1)}>↑</button>{/if}
                  {#if i<f.items.length-1}<button aria-label={"Move "+partLabel(f,i)+" down"} onclick={()=>shift(f,i,1)}>↓</button>{/if}
                  {#if f.items.length>min(f)}
                    <button aria-label={"Remove "+partLabel(f,i)} onclick={()=>drop(x)}>{removing===x.from?"Confirm removal":"Remove"}</button>
                  {/if}
                </div>
              {/if}
            </div>
          {/if}
        {/each}
      </div>
      {#if variadic(f)}
        <div class="bar additions">
          {#if kind==="row"}
            <button onclick={()=>add(f,'(cell 12 left ellipsis "Column")')}>+ Column</button>
          {:else if kind==="lines"}
            <button onclick={()=>add(f,'(line "New line")')}>+ Line</button>
            <button onclick={()=>add(f,'(row (cell 12 left clip "Column"))')}>+ Row</button>
          {:else if kind==="and" || kind==="or"}
            <button onclick={()=>add(f,kind==="and"?"true":"false")}>+ Condition</button>
          {:else}
            <button onclick={()=>add(f,kind==="join-lists"?"[]":'""')}>+ {kind==="join-lists"?"List":"Text"}</button>
            {#if ["line","cell","span"].includes(kind)}
              <button onclick={()=>add(f,title==="Heading"?'(text key)':'(text meta.id)')}>+ Field</button>
              {#if commands.length}<button onclick={()=>add(f,'(action '+commands[0]+' "Action")')}>+ Action</button>{/if}
            {/if}
          {/if}
        </div>
      {/if}
    {/if}
    {#if kind==="sources" && "items" in f && f.items.length===1}
      <button class="link" onclick={()=>add(f,'"org"')}>Filter by adapter</button>
    {/if}
    {#if !depth && !display}
      <div class="bar additions">
        {#if title==="Filter" || title==="Guard"}
          <button onclick={()=>wrapWith(f,"(and "," true)")}>+ AND</button>
          <button onclick={()=>wrapWith(f,"(or "," false)")}>+ OR</button>
          <button onclick={()=>wrapWith(f,"(not ",")")}>NOT</button>
        {/if}
      </div>
    {/if}
    {#if context==="content" && !["row","lines","cell"].includes(kind) && (!depth || !kind || kind==="span")}
      <div class="bar additions">
        {#if !depth}
          <button onclick={()=>layout(f,"columns")}>Columns</button>
          <button onclick={()=>layout(f,"lines")}>Multiline</button>
          {#if kind!=="line"}<button onclick={()=>layout(f,"line")}>Inline text</button>{/if}
        {/if}
        {#if kind!=="line" && !["Style","Command","Weight","Minimum","Label"].includes(key)}
          <button onclick={()=>layout(f,"style")}>Style</button>
          <button onclick={()=>layout(f,"if")}>Conditional</button>
          <button onclick={()=>layout(f,"pad")}>Pad</button>
          <button onclick={()=>layout(f,"truncate")}>Truncate</button>
        {/if}
      </div>
    {:else if display && !depth && kind==="row"}
      <button class="link" onclick={()=>layout(f,"lines")}>Multiline</button>
    {/if}
  </div>
{/snippet}
{@render part(form,title,0,display?"content":"value")}
