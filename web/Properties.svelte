<script lang="ts">
  import type {Form,Sequence} from "../src/language/reader.js"
  import {tones} from "../src/presentation.js"
  import {ancestors,append,body,clause,describes,erase,groups,identifierText,inherited,insert,items,label,name,
    one,op,partition,protectedRegion,replace,source,swap,sym,unique,wrap,type Place} from "../src/workspace/builder.js"
  import {initial,types,type Tools} from "../src/workspace/controls.js"
  import Expression from "./Expression.svelte"

  let {tools,place,select,add}:{tools:Tools,place:Place,select:(f:Form)=>void,add:(kind:string)=>void}=$props()
  const index=$derived(tools.index),doc=$derived(index.doc),root=$derived(index.root)
  const f=$derived(place.form),node=$derived(place.owner),k=$derived(op(f)),args=$derived(f.items)
  const raw=(x:Form)=>source(doc,x)
  const info=$derived([...ancestors(index,place),place].map(p=>p.form))
  const bindings=$derived(info.flatMap(x=>x===node || x!==f?body(x).filter(y=>op(y)==="expand" || op(y)==="drill")
    .map(y=>op(y)==="drill"?sym(y.items[2]):name(y)):[]))
  const inputs=$derived(body(root).filter(x=>["state","param"].includes(op(x))).map(name))
  const commands=$derived(body(root).filter(x=>op(x)==="command").map(name))
  const attrs=["tone","background","weight","scale","italic","underline","strike","border"]
  const change=(x:Form,value:string)=>tools.change(one(replace(x,value)))
  const drop=(x:Form)=>{
    if(protectedRegion(doc,x)) return tools.error("This includes comments or custom code. Edit it in Source.")
    tools.change(one(erase(doc,x)))
  }
  let confirm=$state(""),sourceExpression=$state(false)
  function rename(x:Form,value:string) {
    try{change(x,identifierText(value.trim()))}catch(e){tools.error((e as Error).message)}
  }
  function toggle(kind:string){
    const existing=clause(node,kind)
    if(existing) drop(existing)
    else add(kind)
  }
  function setAttribute(attr:string,value:string) {
    const i=args.findIndex(x=>sym(x)===":"+attr)
    if(i<0) {if(value) tools.change(one(append(f,":"+attr+" "+value)))}
    else if(value) change(args[i+1],value)
    else tools.change({edits:[erase(doc,args[i]),erase(doc,args[i+1])]})
  }
  function setType(value:string) {
    const x=args[3]
    if(x && protectedRegion(doc,x)) return tools.error("Change this custom initializer in Source.")
    if(x && confirm!==value) {confirm=value;return}
    tools.change({edits:[replace(args[2],value),...(x?[replace(x,initial(value))]:[])]})
    confirm=""
  }
  function sortDirection(criterion:Form,direction:string) {
    const old=op(criterion)
    if(old==="using") return tools.error("Change custom comparators in Source.")
    if(old==="asc" || old==="desc") change(items(criterion)[0],direction)
    else if(direction==="desc") tools.change({edits:wrap(criterion,"(desc ",")")})
  }
  function switchReduction(reduction:Sequence,sum:boolean) {
    const [head,,amount]=reduction.items
    if(!sum && protectedRegion(doc,amount)) return tools.error("This amount includes custom code. Edit it in Source.")
    if(!sum && confirm!=="sum"){confirm="sum";return}
    tools.change({edits:[replace(head,sum?"sum":"count"),sum?append(reduction,"0"):erase(doc,amount)]})
    confirm=""
  }
  function removePart(x:Form) {
    if(confirm!==String(x.from)){confirm=String(x.from);return}
    drop(x)
    confirm=""
  }
  function matches(x:Form,value:string){return x.kind==="literal" && x.value===value}
</script>

{#snippet field(x:Form,title:string)}
  <label class="stack">{title}
    <input value={sym(x)} aria-label={title} onchange={e=>rename(x,e.currentTarget.value)}/>
  </label>
{/snippet}
{#snippet text(x:Form,title:string)}
  <label class="stack">{title}
    <input value={x.kind==="literal"?String(x.value):""} aria-label={title} onchange={e=>change(x,JSON.stringify(e.currentTarget.value))}/>
  </label>
{/snippet}
{#snippet choose(x:Form,title:string,values:string[])}
  <label class="stack">{title}
    <select aria-label={title} value={raw(x)} onchange={e=>change(x,e.currentTarget.value)}>
      {#each values as s}<option>{s}</option>{/each}
    </select>
  </label>
{/snippet}
{#snippet sources(x:Form)}
  {#if x.kind==="vector" && x.items.every(a=>a.kind==="literal")}
    <div class="section-label">Included sources</div>
    {#each tools.language.sources as src}
      {const current=$derived(x.items.find(a=>matches(a,src.alias)))}
      <label class="check">
        <input type="checkbox" checked={!!current} onchange={()=>current?drop(current):tools.change(one(append(x,JSON.stringify(src.alias))))}/>
        {src.alias}<span class="grow"></span><small>{src.adapter} · {src.count}</small>
      </label>
    {/each}
    <p class="help">Adding a source uses its retained records. An empty selection supplies no rows.</p>
    <button class="link" onclick={()=>sourceExpression=!sourceExpression}>{sourceExpression?"Close expression":"Choose by expression"}</button>
    {#if sourceExpression}<Expression {tools} form={x} title="Sources"/>{/if}
  {:else}
    <Expression {tools} form={x} title="Sources"/>
  {/if}
{/snippet}
{#snippet visibility()}
  {#if groups(node)}
    <div class="bar">
      <label class="check"><input type="checkbox" checked={!clause(node,"hide")} disabled={!!clause(node,"keep-empty")} onchange={()=>toggle("hide")}/>Show heading</label>
      {#if !clause(node,"drill")}
        <label class="check"><input type="checkbox" checked={!!clause(node,"keep-empty")} disabled={!!clause(node,"hide")} onchange={()=>toggle("keep-empty")}/>Keep empty</label>
      {/if}
    </div>
  {/if}
{/snippet}
{#snippet actions(kind:string,caption:string)}
  {const existing=$derived(clause(node,kind))}
  <button onclick={()=>existing?select(existing):add(kind)}>{existing?"":"＋ "}{caption}</button>
{/snippet}
{#snippet rules(kind:string)}
  {const local=$derived(clause(node,kind))}
  {const prior=$derived(inherited(index,node,kind))}
  <div class="rule-line">
    <small>{describes[kind]}</small>
    {#if local}<button class="link" onclick={()=>select(local)}>Local · edit</button>{/if}
    {#if prior.length && !(kind==="sort" && clause(node,"reset-sort"))}
      {#each (kind==="format"?prior.slice(-1):prior) as rule}
        <button title={raw(rule)} class="link" onclick={()=>select(rule)}>
          {kind==="format" && local?"Overrides":"Inherited from"} {label(index.places.find(p=>p.form===rule)!.owner)}
        </button>
      {/each}
    {:else if !local}<span>{kind==="sort"?"Input order":"Record ID"}</span>{/if}
    {#if !local}<button class="link" onclick={()=>add(kind)}>{prior.length?(kind==="sort"?"Extend":"Override"):"Add"}</button>{/if}
  </div>
{/snippet}
{#if f===node}
  {#if k==="view"}
    {@render field(args[1],"View name")}
    {@render sources(clause(f,"from")!.items[1])}
    <div class="bar additions">
      {#each Object.keys(tools.language.libraries??{}) as lib}
        {#if !body(root).some(x=>op(x)==="use" && name(x)===lib)}
          <button onclick={()=>add("use:"+lib)}>Import {lib}</button>
        {/if}
      {/each}
    </div>
  {:else if k==="section"}
    {@render field(args[1],"Section name")}
    <Expression {tools} form={args[2]} title="Heading" display/>
  {:else if partition(f)}
    <button class="link" onclick={()=>select(partition(f)!)}>Edit {describes[op(partition(f))].toLowerCase()} · {name(partition(f))}</button>
  {:else}
    <p class="help">This branch receives all rows from its parent. Its siblings process those rows independently.</p>
  {/if}
  {@render visibility()}
  <div class="section-label">Add to this level</div>
  <div class="bar additions">
    <button onclick={()=>add("where")}>＋ Filter</button><button onclick={()=>add("expand")}>＋ Expand</button>
    {#if !partition(f) && k!=="section"}{@render actions("group","Group")}{/if}
    <button onclick={()=>add("measure")}>＋ Measure</button>
    <button onclick={()=>add("branch")}>＋ Branch</button><button onclick={()=>add("section")}>＋ Section</button>
  </div>
  <div class="section-label">Effective rules</div>
  {@render rules("format")}{@render rules("sort")}
  {#if place.parent}<label class="check"><input type="checkbox" checked={!!clause(node,"reset-sort")} onchange={()=>toggle("reset-sort")}/>Ignore inherited sort</label>{/if}
{:else if k==="from" || k==="append"}
  {@render sources(args[1])}
{:else if k==="where"}
  <Expression {tools} form={args[1]} title="Filter"/>
  <p class="help">Only true keeps a row. Use Choose to compare fields, test a date or call a function.</p>
{:else if k==="compute"}
  {#each items(args[1]) as x,i}
    {#if !(i%2)}
      {@render field(x,"Calculated name")}
      <Expression {tools} form={items(args[1])[i+1]} title="Calculation"/>
    {/if}
  {/each}
  <button class="link" onclick={()=>tools.change(one(append(args[1] as Sequence,unique(doc,"value")+' ""')))}>＋ Calculation</button>
{:else if k==="group" || k==="expand" || k==="drill" || k==="scope"}
  {@render field(args[1],k==="expand"?"Binding name":"Group name")}
  {#if k==="drill"}{@render field(args[2],"Prefix name")}{/if}
  {#if k!=="scope"}
    <Expression {tools} form={args[k==="drill"?3:2]} title={k==="group"?"Group key":"Collection"}/>
  {/if}
  {#if k==="drill"}
    {#if args[4]}<Expression {tools} form={args[4]} title="Segment key"/>
    {:else}<button onclick={()=>tools.change(one(append(f,"segment")))}>＋ Segment key</button>{/if}
  {/if}
  {#if k==="group" || k==="drill"}
    {@render visibility()}
    <div class="bar additions">{@render actions("heading","Format heading")}{@render actions("order","Order headings")}</div>
  {/if}
{:else if k==="format" || k==="heading"}
  <Expression {tools} form={args[1]} title={k==="format"?"Result":"Heading"} display/>
  {#if k==="format"}{@render rules("format")}{:else}{@render visibility()}{/if}
{:else if k==="sort" || k==="order"}
  {#each args.slice(1) as criterion,i}
    {const direction=$derived(op(criterion))}
    {const expr=$derived(["asc","desc","using"].includes(direction)?items(criterion).at(-1)!:criterion)}
    <div class="bar">
      <strong>Key {i+1}</strong>
      {#if direction==="using"}
        <button class="link" onclick={()=>tools.open(criterion)}>Comparator · {raw(items(criterion)[1])}</button>
      {:else}
        <select aria-label={"Direction "+(i+1)} value={direction==="desc"?"desc":"asc"} onchange={e=>sortDirection(criterion,e.currentTarget.value)}>
          <option value="asc">Ascending</option><option value="desc">Descending</option>
        </select>
      {/if}
      <span class="grow"></span>
      {#if i>0}<button aria-label="Move criterion up" onclick={()=>tools.change(swap(index,args[i],criterion))}>↑</button>{/if}
      {#if args.length>2}<button onclick={()=>removePart(criterion)}>{confirm===String(criterion.from)?"Confirm":"Remove"}</button>{/if}
    </div>
    <Expression {tools} form={expr} title={"Sort key "+(i+1)}/>
    {#if op(expr)!=="rank"}<button class="link" onclick={()=>tools.change({edits:wrap(expr,'(rank ["NEXT" "TODO" "WAITING"] ',')')})}>Use explicit ranks</button>{/if}
  {/each}
  <button class="link" onclick={()=>tools.change(one(append(f,k==="order"?"key":"meta.id")))}>＋ Sort key</button>
  {#if k==="sort"}{@render rules("sort")}{/if}
{:else if k==="measure"}
  {const reduction=$derived(args[2] as Sequence)}
  {const basis=$derived(reduction.items[1])}
  {@render field(args[1],"Summary name")}
  <div class="bar">
    <select aria-label="Reduction" value={op(reduction)} onchange={e=>switchReduction(reduction,e.currentTarget.value==="sum")}>
      <option value="count">Count</option><option value="sum">Sum</option>
    </select>
    <select aria-label="Count by" value={raw(basis)} onchange={e=>change(basis,e.currentTarget.value)}>
      <option value="rows">Each occurrence</option><option value="records">Original records</option>
      {#each bindings as binding}<option value={"(objects "+binding+")"}>Distinct {binding} objects</option>{/each}
    </select>
  </div>
  {#if confirm==="sum"}<button class="danger" onclick={()=>switchReduction(reduction,false)}>Remove amount and count instead</button>{/if}
  {#if op(reduction)==="sum"}<Expression {tools} form={reduction.items[2]} title="Amount"/>{/if}
  <p class="help">An occurrence counts every expansion. A record counts once per source ID in this bucket. An object counts one selected item even if another expansion repeats it.</p>
  <p>Use <code>total.{name(f)}</code> in a heading or result.</p>
  {#if groups(node) && op(node)!=="section"}{@render actions("heading","Format heading")}{/if}
{:else if k==="style"}
  {@render field(args[1],"Style name")}
  {#each attrs as attr}
    {const i=$derived(args.findIndex(x=>sym(x)===":"+attr))}
    <label class="property">{attr}
      <select aria-label={attr} value={i<0?"":raw(args[i+1])} onchange={e=>setAttribute(attr,e.currentTarget.value)}>
        <option value="">Inherit</option>
        {#each attr==="tone" || attr==="background"?tones:attr==="scale"?["0.75","1","1.25","1.5","1.75","2"]:attr==="weight"?["normal","bold"]:["true","false"] as v}
          <option>{v}</option>
        {/each}
      </select>
    </label>
  {/each}
{:else if k==="param" || k==="state"}
  {@render field(args[1],k==="param"?"Parameter name":"State name")}
  {const type=$derived(op(args[2])==="Nullable"?sym(items(args[2])[1]):sym(args[2]))}
  <div class="bar">
    <select aria-label="Input type" value={types.includes(confirm)?confirm:type} onchange={e=>{if(e.currentTarget.value===type) confirm="";else setType(e.currentTarget.value)}}>
      {#each types as value}<option>{value}</option>{/each}
    </select>
    <label class="check"><input type="checkbox" checked={op(args[2])==="Nullable"} onchange={e=>change(args[2],e.currentTarget.checked?"(Nullable "+type+")":type)}/>Allow null</label>
  </div>
  {#if types.includes(confirm)}
    <div class="bar">
      <button class="danger" onclick={()=>setType(confirm)}>Reset initial value and use {confirm}</button>
      <button onclick={()=>confirm=""}>Keep {type}</button>
    </div>
  {/if}
  {#if args[3]}<Expression {tools} form={args[3]} title="Initial value"/>
    {#if k==="param"}<button class="link" onclick={()=>removePart(args[3])}>{confirm===String(args[3].from)?"Confirm removal":"Remove default"}</button>{/if}
  {:else}<button class="link" onclick={()=>tools.change(one(append(f,initial(type))))}>＋ Default value</button>{/if}
{:else if k==="command"}
  {@render field(args[1],"Command name")}{@render text(args[2],"Menu label")}
  {#if op(args[3])!=="when"}
    <button class="link" onclick={()=>tools.change(one(insert(args[2].to," (when true)")))}>＋ Availability condition</button>
  {/if}
  {#each args.slice(3) as part}
    {#if op(part)==="when"}
      <Expression {tools} form={items(part)[1]} title="Guard"/>
    {:else}
      {@render choose(items(part)[1],"Update",inputs)}
      <Expression {tools} form={items(part)[2]} title="New value"/>
      {const input=$derived(body(root).find(x=>["state","param"].includes(op(x)) && name(x)===name(part)))}
      {#if !items(items(part)[2]).length}
      <div class="bar additions">
        {#if sym(input?.items[2])==="Date"}
        {#each [-1,1] as delta}
          <button onclick={()=>change(items(part)[2],"(add-days "+name(part)+" "+delta+")")}>{delta>0?"Next day":"Previous day"}</button>
        {/each}
        <button onclick={()=>change(items(part)[2],"(today)")}>Today</button>
        {:else if sym(input?.items[2])==="Bool"}
        <button onclick={()=>change(items(part)[2],"(not "+name(part)+")")}>Toggle</button>
        {/if}
      </div>
      {/if}
    {/if}
    {#if op(part)==="when" || args.filter(x=>op(x)==="set").length>1}
      <button onclick={()=>removePart(part)}>{confirm===String(part.from)?"Confirm removal":"Remove"}</button>
    {/if}
  {/each}
  {#each inputs.filter(s=>!args.some(x=>op(x)==="set" && name(x)===s)) as input}
    <button class="link" onclick={()=>tools.change(one(append(f,"(set "+input+" "+input+")")))}>＋ Update {input}</button>
  {/each}
{:else if k==="bind" || k==="bind-heading"}
  {@render text(args[1],"Shortcut key")}{@render choose(args[2],"Command",commands)}
  {#if groups(node)}
    <label class="check"><input type="checkbox" checked={k==="bind-heading"} onchange={e=>change(args[0],e.currentTarget.checked?"bind-heading":"bind")}/>Only on this heading</label>
  {/if}
  <p class="help">A shortcut applies to this branch and its descendants unless limited to the heading. Reserved shortcuts remain in F8.</p>
{:else if k==="def"}
  {@render field(args[1],"Constant name")}
  <Expression {tools} form={args[2]} title="Value"/>
{:else}
  <button class="code-excerpt" onclick={()=>tools.open(f)}>{raw(f).slice(0,280)}</button>
  <p class="help">Preserved in the native document. Open Source to edit this declaration.</p>
{/if}
