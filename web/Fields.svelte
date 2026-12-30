<script lang="ts">
  import {onMount,tick} from "svelte"
  import type {Client} from "./client.js"
  import type {State,FieldReport,FieldSpec,Target} from "../src/workspace/protocol.js"
  import {readReorg} from "../src/language/reader.js"
  import {applies,fieldTypes,checkedFields} from "../src/language/fields.js"
  import {parseJS} from "../src/language/javascript.js"
  import {fieldPatch,paths,safeLocal,fieldPath} from "../src/workspace/script-tools.js"
  import type {Edit} from "../src/workspace/drafts.js"
  let {workspace,client,target,template,close,refresh,apply,insert}:{
    workspace:State,client:Client,target?:Target,template?:string,close:()=>void,refresh:()=>Promise<void>,
    apply:(text:string,edit:Edit)=>Promise<void>,insert?:(path:string)=>Promise<void>
  }=$props()
  let dialog:HTMLDialogElement
  let report=$state.raw<FieldReport>(),preview=$state.raw<FieldReport>()
  let query=$state(""),path=$state(".title"),problem=$state(""),waiting=$state(false),saving=$state(false)
  let saveError=$state("")
  let form=$state(false),original=$state(""),scope=$state("workspace"),name=$state(""),type=$state("Any"),description=$state("")
  let recipe=$state("Extract pattern"),source=$state(".title"),pattern=$state("#([\\w-]+)"),group=$state(1),all=$state(true)
  let delimiter=$state(","),start=$state(0),end=$state(5),op=$state("*"),amount=$state(2),convert=$state("Number")
  let expression=$state(""),lookup=$state('{"A": "High", "B": "Normal", "C": "Low"}'),deleting=$state(false)
  const doc=$derived(readReorg(template??""))
  const locals=$derived(safeLocal(doc))
  let label=$state(""),display=$state("")
  const defs=$derived(workspace.fieldDefinitions??[])
  const current=$derived(workspace.sources.find(s=>s.alias===report?.alias))
  const keys=$derived(paths(workspace,doc,report?.alias))
  const common=[".title",".todo",".priority",".tags",".scheduled.day",".deadline.day",".category",".properties",
    ".body",".archived",".clockedMinutes",".outlinePath",".file.name"]
  const groups=$derived.by(()=>{
    const search=query.trim().toLowerCase()
    const visible=keys.filter(k=>k.toLowerCase().includes(search))
    const custom=new Set([...locals,...defs].map(d=>"."+d.name))
    const featured=common.filter(k=>visible.includes(k))
    const other=visible.filter(k=>!custom.has(k)&&!featured.includes(k))
    return [
      {title:"Common fields",items:featured.filter(k=>!custom.has(k))},
      {title:"Custom fields",items:visible.filter(k=>custom.has(k))},
      {title:"Record",items:other.filter(k=>/^\.\w+$/.test(k))},
      {title:"Nested values",items:other.filter(k=>!/^\.\w+$/.test(k))}
    ].filter(g=>g.items.length)
  })
  const selected=$derived([...locals,...defs.filter(d=>current&&applies(d,current))].find(d=>"."+d.name===path))
  const origin=$derived(locals.some(d=>"."+d.name===path)?"Template":selected?"Workspace":"Source")
  const base=$derived({generation:workspace.generation,revision:workspace.fieldRevision??""})
  let serial=0
  async function inspect(alias?:string,index=0,select?:Target){
    const token=++serial
    waiting=true;problem=""
    try{
      const sample=await client.fields({...base,mode:"inspect",alias,index,target:select,template})
      if(token===serial){
        const initial=!report
        report=sample
        await tick()
        if(!keys.includes(path))path=groups[0]?.items[0]??""
        if(initial)dialog.querySelector<HTMLInputElement>('input[type="search"]')?.focus()
      }
    }catch(e){
      if(token===serial){
        problem=String(e)
      }
    }finally{if(token===serial)waiting=false}
  }
  onMount(()=>{
    dialog.showModal()
    void inspect(workspace.sources[0]?.alias,0,target)
    return ()=>{serial++}
  })
  function read(obj:unknown,key:string) {
    for(const m of key.matchAll(/\.([A-Za-z_]\w*)|\[(\d+|"(?:\\.|[^"\\])*")\]/g)){
      const k=m[1]??JSON.parse(m[2])
      if(!obj || typeof obj!=="object" || !Object.hasOwn(obj,k))return
      obj=(obj as Record<string,unknown>)[k]
    }
    return obj
  }
  const valueType=(v:unknown):string=>v===undefined?"Missing":v===null?"null":Array.isArray(v)?
    (v.length?valueType(v[0])+"[]":"Array"):typeof v==="object"?"Object":typeof v==="number"?"Number":typeof v==="boolean"?"Boolean":"String"
  const value=(v:unknown)=>v===undefined?"Missing":typeof v==="string" && v?v:JSON.stringify(v)
  const help:Record<string,string>={
    ".title":"Heading text without the TODO keyword, priority and trailing Org tags. Inline hashtags remain part of the title.",
    ".properties":"Effective values from the properties drawer and configured inheritance. Values are strings.",
    ".localProperties":"Properties written on this heading, without inherited values.",
    ".inheritedProperties":"Values supplied by ancestors under the source’s inheritance settings.",
    ".tags":"Effective Org tags, including inherited tags. Use .localTags for tags written on this heading.",
    ".todo":"The actual keyword from this file’s workflow. Use .todoType for the workflow classification.",
    ".todoType":"The value is todo for open entries, done for completed entries and Missing for plain headings.",
    ".events":"Time-related events in file order. Use [0] for the first event.",
    ".scheduled":"The first scheduled timestamp. Read .scheduled.day or .scheduled.time for its parts.",
    ".deadline":"The first deadline timestamp, with the written time and date if present.",
    ".clockedMinutes":"Completed clock minutes for this record. Descendants are counted separately.",
    ".outlinePath":"Ancestor titles in order, starting with the top level. Group by .!outlinePath to follow those levels."
  }
  const examples=$derived((report?.samples??[]).map(row=>read(row,path)))
  const q=JSON.stringify
  const expr=$derived.by(()=>{
    switch(recipe){
      case "Extract pattern":{
        const call="capture("+source+", /"+pattern+"/"+(all?"g":"")+", "+group+")"
        return all?call:call+"[0]"
      }
      case "Split":return source+".split("+q(delimiter)+")"
      case "Substring":return source+".slice("+start+", "+end+")"
      case "Convert":return convert+"("+source+")"
      case "Calculate":return "Number("+source+") "+op+" "+amount
      case "Lookup":return "lookup("+source+", "+lookup+")"
      default:return expression
    }
  })
  function begin(edit=false){
    original=edit?path.slice(1):""
    name=edit?original:keys.includes(".hashtags")?"":"hashtags"
    const spec=defs.find(d=>d.name===original)
    scope=edit?(origin==="Template"?"template":spec?.source?"source":spec?.adapter?"adapter":"workspace"):"workspace"
    saveError=""
    source=keys.includes(path)?path:".title"
    recipe=edit?"Expression":"Extract pattern"
    expression=edit?selected!.expr:source
    type=edit?selected!.type??"Any":"String[]"
    all=true
    if(edit){
      // Reopen a generated recipe only if it reproduces the exact expression.
      // Custom expressions always remain available in the source control.
      const extract=/^capture\(([^,]+), \/(.*)\/(g?), (\d+)\)(?:\[0\])?$/.exec(expression)
      const split=/^(.+)\.split\(("(?:\\.|[^"\\])*")\)$/.exec(expression)
      const slice=/^(.+)\.slice\((-?\d+), (-?\d+)\)$/.exec(expression)
      const cast=/^(Number|String|Boolean|Date)\((.+)\)$/.exec(expression)
      const calc=/^Number\((.+)\) ([+*/-]) (-?[\d.]+)$/.exec(expression)
      const map=/^lookup\(([^,]+), (.+)\)$/s.exec(expression)
      if(extract){recipe="Extract pattern";source=extract[1];pattern=extract[2];all=!!extract[3];group=+extract[4]}
      else if(split){recipe="Split";source=split[1];delimiter=JSON.parse(split[2])}
      else if(slice){recipe="Substring";source=slice[1];start=+slice[2];end=+slice[3]}
      else if(cast){recipe="Convert";convert=cast[1];source=cast[2]}
      else if(calc){recipe="Calculate";source=calc[1];op=calc[2];amount=+calc[3]}
      else if(map){recipe="Lookup";source=map[1];lookup=map[2]}
      if(!keys.includes(source) || expr!==expression)recipe="Expression"
    }
    label=edit?selected!.label??"":""
    display=edit?selected!.display??"":""
    description=edit?selected!.description??"":""
    form=true;problem="";deleting=false
    void tick().then(()=>dialog.querySelector<HTMLInputElement>("[name=field-name]")?.select())
  }
  function candidate(remove=false){
    let field:FieldSpec|undefined
    if(!remove){
      field={name,expr:expr.trim(),type,description,...(label.trim()?{label:label.trim()}:{}),...(display?{display}:{}),...(scope==="source"?{source:report!.alias}:scope==="adapter"?{adapter:current!.adapter}:{})}
      checkedFields([field])
      if(parseJS(field.expr).next!==field.expr.length)throw Error("Expected a single expression")
      if(current?.fields.some(p=>p[0]===name))throw Error("."+name+" already exists on this source")
    }
    const local=scope==="template"
    const edit=local?fieldPatch(template!,original,field):undefined
    const text=edit?template!.slice(0,edit.from)+edit.insert+template!.slice(edit.to):template
    const next=local?defs:defs.filter(d=>d.name!==original).concat(field?[field]:[])
    if(!remove && (local?defs:locals).some(d=>d.name===name))throw Error("That field name is already used")
    return {edit,text:local?text:undefined,next}
  }
  $effect(()=>{
    if(!form || !report || saving || deleting)return
    const token=++serial
    preview=undefined;problem=""
    try{
      const {text,next}=candidate()
      const request={...base,alias:report.alias,index:report.index,template:text,defs:next}
      waiting=true
      const timer=setTimeout(async()=>{
        try{
          const result=await client.fields({...request,mode:"preview"})
          if(serial===token)preview=result
        }catch(e){if(serial===token)problem=String(e)}
        finally{if(serial===token)waiting=false}
      },240)
      return ()=>{clearTimeout(timer);serial++}
    }catch(e){problem=String(e);waiting=false}
  })
  async function save(remove=false){
    if(!report || saving || (!remove && (waiting || !preview)))return
    const {alias,index}=report
    saving=true;saveError=""
    try{
      const {edit,next}=candidate(remove)
      if(edit)await apply(template!,edit)
      else{
        await client.fields({...base,alias,index,mode:"save",defs:next})
        await refresh()
      }
      close()
    }catch(e){saveError=String(e)}
    finally{saving=false}
  }
  function cancel(){
    if(saving)return
    if(form){form=false;waiting=false;problem="";serial++}
    else close()
  }
</script>

<dialog class="fields" aria-label="Record fields" bind:this={dialog} oncancel={e=>{e.preventDefault();cancel()}}>
  <div class="menu-head">
    <strong>{form?(original?"Edit field":"New field"):"Record fields"}</strong>
    {#if current && report}
      <select aria-label="Sample source" disabled={form||waiting} value={report.alias} onchange={e=>inspect(e.currentTarget.value)}>
        {#each workspace.sources as s}<option value={s.alias}>{s.alias} ({s.count})</option>{/each}
      </select>
      {#if !form}
        <button disabled={waiting||!report.index} aria-label="Previous record" onclick={()=>inspect(current?.alias,report!.index-1)}>‹</button>
        <span>{current.count?report.index+1:0} / {current.count}</span>
        <button disabled={waiting||report.index+1>=current.count} aria-label="Next record" onclick={()=>inspect(current?.alias,report!.index+1)}>›</button>
      {/if}
    {/if}
    <span class="grow"></span>
    <button disabled={saving} onclick={cancel}>{form?"Cancel":"Close"} <kbd>Esc</kbd></button>
  </div>
  {#if form && saveError}<p class="field-error" role="alert">{saveError}</p>{/if}
  {#if problem || report?.warning && !form}<p class="field-error" role="alert">{problem||report?.warning}</p>{/if}
  {#if form && report}
    <div class="field-grid">
      <div class="field-form">
        <label>Field name<input name="field-name" readonly={!!original} bind:value={name}/></label>
        <div class="line">
          <label>Available in<select bind:value={scope} disabled={!!original}>
            <option value="workspace">Workspace</option><option value="adapter">All {current?.adapter} sources</option><option value="source">Only {report.alias}</option>
            {#if template && !doc.diagnostics.length}<option value="template">This template</option>{/if}
          </select></label>
          <label>Result type<select bind:value={type}>{#each fieldTypes as t}<option>{t}</option>{/each}</select></label>
        </div>
        <label>Method<select value={recipe} onchange={e=>{
          const previous=expr
          recipe=e.currentTarget.value
          if(recipe==="Expression")expression=previous
          if(recipe==="Function")expression="((text) => {\n  return text.trim().toLowerCase()\n})("+source+")"
          type=recipe==="Extract pattern"?(all?"String[]":"String"):recipe==="Split"?"String[]":recipe==="Substring"?"String":recipe==="Calculate"?"Number":"Any"
        }}>
          {#each ["Extract pattern","Split","Substring","Convert","Calculate","Lookup","Expression","Function"] as method}<option>{method}</option>{/each}
        </select></label>
        {#if !["Expression","Function"].includes(recipe)}
          <label>Read from<select bind:value={source}>{#each keys as k}<option>{k}</option>{/each}</select></label>
        {/if}
        {#if recipe==="Extract pattern"}
          <label>Regular expression<input bind:value={pattern}/></label>
          <div class="line">
            <label>Capture group<input type="number" min="0" max="32" bind:value={group}/></label>
            <label>Matches<select bind:value={all} onchange={e=>type=e.currentTarget.selectedIndex?"String":"String[]"}>
              <option value={true}>All matches</option><option value={false}>First only</option>
            </select></label>
          </div>
          <small>Group 0 keeps the whole match. Group 1 keeps the first pair of parentheses.</small>
        {:else if recipe==="Split"}<label>Separator<input bind:value={delimiter}/></label>
        {:else if recipe==="Substring"}
          <div class="line"><label>Start at 0<input type="number" bind:value={start}/></label><label>Stop before<input type="number" bind:value={end}/></label></div>
        {:else if recipe==="Convert"}<label>Convert to<select bind:value={convert}>{#each ["Number","String","Boolean","Date"] as t}<option>{t}</option>{/each}</select></label>
        {:else if recipe==="Calculate"}
          <div class="line"><label>Operation<select bind:value={op}>{#each ["*","/","+","-"] as t}<option>{t}</option>{/each}</select></label>
            <label>Amount<input type="number" step="any" bind:value={amount}/></label></div>
        {:else if recipe==="Lookup"}<label>Key to value map<textarea rows="4" bind:value={lookup}></textarea></label>
        {:else}<label>JavaScript expression<textarea rows="5" bind:value={expression}></textarea></label>{/if}
        <label>Field label<input placeholder="Friendly name in Builder" bind:value={label}/></label>
        <label>Default display<select bind:value={display}>
          <option value="">As stored</option><option value="duration">Minutes as hours and minutes</option>
          <option value="decimal">Two decimal places</option><option value="percent">Fraction as percent</option>
          <option value="yesNo">Yes or No</option>
        </select></label>
        <label>Description<input placeholder="What does this field mean?" bind:value={description}/></label>
      </div>
      <div class="field-sample">
        <strong>Preview · .{name}</strong>
        <pre>{expr}</pre>
        {#if waiting}<p>Checking…</p>{:else if preview}
          {#each preview.samples as record,i}
            <small>{value(record.title??"Record "+(i+1))}</small>
            <pre>{value(read(record,fieldPath([name])))}</pre>
          {:else}<p>No records in this source.</p>{/each}
        {/if}
        <small>{scope==="template"?"Applies to the draft. Save the template to keep this field.":"Validated across the workspace when saved. Original files stay unchanged."}</small>
      </div>
    </div>
    {#if deleting}<p class="field-error">Removing .{original} can leave other fields or templates with missing values.</p>{/if}
    <div class="field-actions">
      {#if original}<button class="danger" disabled={saving} onclick={()=>{if(deleting)void save(true);else deleting=true}}>{deleting?"Confirm removal":"Remove field"}</button>{/if}
      <span class="grow"></span>
      <button class="primary" disabled={saving||waiting||!preview||deleting} onclick={()=>save()}>{scope==="template"?"Apply to template":"Save field"}</button>
    </div>
  {:else if report}
    <div class="field-grid">
      <div class="field-list">
        <input type="search" aria-label="Find a field" placeholder="Find a field or property…" bind:value={query}
          onkeydown={e=>{if(e.key==="Enter" && groups.length)path=groups[0].items[0]}}/>
        <div class="field-scroll">
          {#each groups as section}
            <div class="field-label">{section.title}</div>
            {#each section.items.slice(0,500) as k}
              <button aria-pressed={path===k} onclick={()=>path=k}>
                <code>{k}</code><small>{valueType(read(report.samples[0],k))}</small>
              </button>
            {/each}
            {#if section.items.length>500}<small>Refine the search for more results.</small>{/if}
          {:else}No matching fields.{/each}
        </div>
      </div>
      <div class="field-sample">
        <div class="line"><strong>{path}</strong><small>{origin} · {selected?.type??valueType(examples[0])}</small></div>
        {#if selected?.description || help[path]}<p>{selected?.description||help[path]}</p>{/if}
        {#if selected}<pre>{selected.expr}</pre>{/if}
        <p>{examples.filter(v=>v!==undefined).length} of {examples.length} sampled records have a value. Missing means the field is absent.</p>
        {#each examples as v,i}
          <small>{i===0?"Selected · ":""}{value(report.samples[i].title??"Record "+(i+1))}</small><pre>{value(v)}</pre>
        {/each}
        {#if !examples.length}<p>No records in this source.</p>{/if}
      </div>
    </div>
    <div class="field-actions">
      <button class="primary" onclick={()=>begin()}>＋ New field</button>
      {#if selected}<button onclick={()=>begin(true)}>Edit field</button>{/if}
      <span class="grow"></span>
      <button disabled={!path} onclick={()=>navigator.clipboard.writeText(path).catch(()=>problem="Copy unavailable. Select the field path above.")}>Copy path</button>
      {#if insert}<button onclick={()=>insert?.(path)}>Insert into template</button>{/if}
    </div>
  {:else if waiting}<p>Reading the selected record…</p>{/if}
</dialog>
