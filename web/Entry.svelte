<script lang="ts">
  import {onMount,tick,untrack} from "svelte"
  import type {OpenEntry,Destination,EntryOp,EntryChange,OrgResult} from "../src/org/entry-model.js"
  import {fields,renderFields,verifyFields} from "../src/workspace/entry-fields.js"
  import {orgCode} from "./org-code.js"
  import type {Client} from "./client.js"

  let {entry,client,close,done,reload,prior,remember}:{
    entry:OpenEntry,client:Client,close:()=>void,done:(r:OrgResult)=>void,
    reload:(draft:string)=>void,prior?:string,remember:(dirty:boolean,text:string)=>void
  }=$props()
  const initial=untrack(()=>entry.form)
  let form=$state.raw(initial),values=$state(fields(initial)),raw=$state(initial.text)
  let host:HTMLDivElement,dialog:HTMLDialogElement,heading:HTMLInputElement
  let cm:ReturnType<typeof orgCode>
  let issue=$state(""),status=$state(""),checking=$state(false),saving=$state(false),stale=$state(false)
  let invalid=$state(false),mode=$state<"edit"|"move"|"delete"|"discard">("edit")
  let alias=$state(untrack(()=>entry.alias)),anchor=$state(""),where=$state<Destination["where"]>("end")
  let timer:ReturnType<typeof setTimeout>|undefined,checkingPromise:Promise<void>|undefined,version=0,alive=true
  const create=$derived(!entry.ref)
  const destination=$derived(entry.files.find(f=>f.alias===alias)!)
  const original=$derived(entry.files.find(f=>f.alias===entry.alias)!)
  const dirty=$derived(raw!==initial.text || invalid || create)
  const placement=$derived(create || mode==="move")
  const conflict=$derived(/file changed|path changed|session changed|locked|expired|conflict|uncertain/i.test(issue))
  const priorities=$derived.by(()=>{
    const [first,last]=form.priorities
    if(first?.length!==1 || last?.length!==1) return []
    return Array.from({length:Math.min(64,last.charCodeAt(0)-first.charCodeAt(0)+1)},(_,i)=>String.fromCharCode(first.charCodeAt(0)+i))
  })
  function error(e:unknown){return e instanceof Error?e.message:"Entry operation failed"}
  function change(op:EntryOp):EntryChange{return {token:entry.token,generation:entry.generation,op}}
  function operation():EntryOp {
    const to:Destination={alias,revision:destination.revision,where,...(where==="end"?{}:{anchor})}
    if(mode==="delete") return {kind:"delete"}
    if(mode==="move") return {kind:"move",to}
    return create?{kind:"create",to,text:raw}:{kind:"update",text:raw}
  }
  function updated(text:string,visual:boolean) {
    version++
    raw=text
    issue=status=""
    invalid=false
    clearTimeout(timer)
    if(!visual) {
      stale=true
      timer=setTimeout(()=>void check(),240)
    }
    remember(dirty,raw)
  }
  function visual(key:string) {
    if(stale || saving) return
    try {
      const next=renderFields(form,values)
      invalid=false
      issue=status=""
      cm.apply(next,key)
    } catch(e) {invalid=true;issue=error(e)}
    remember(dirty,raw)
  }
  function check():Promise<void> {
    if(checkingPromise) return checkingPromise
    const v=version
    checking=true
    checkingPromise=client.checkEntry(change(operation())).then(next=>{
      if(!alive || v!==version) return
      if(stale) {
        form={...next,text:raw}
        values=fields(form)
        stale=false
      } else verifyFields(values,next)
      issue=""
      status="Checked by Emacs"
    }).catch(e=>{if(alive && v===version) issue=error(e)}).finally(()=>{
      checking=false
      checkingPromise=undefined
      if(alive && v!==version && stale && !saving) void check()
    })
    return checkingPromise
  }
  async function save() {
    if(saving || mode==="discard" || invalid || (placement && where!=="end" && !anchor)) return
    const action=operation()
    saving=true
    clearTimeout(timer)
    issue=""
    try {
      if(action.kind==="update" || action.kind==="create") {
        if(!dirty) {close();return}
        await checkingPromise
        if(!alive) return
        if(stale || !status) await check()
        if(issue || stale || !alive) return
      }
      const response=await client.saveEntry(change(action))
      if(alive) done(response)
    } catch(e) {issue=error(e)}
    finally {saving=false}
  }
  function cancel() {
    if(saving) return
    if(mode!=="edit") mode="edit"
    else if(dirty) mode="discard"
    else close()
  }
  function key(e:KeyboardEvent) {
    if(e.isComposing) return
    const k=e.key.toLowerCase()
    if(e.ctrlKey && k==="s") {
      e.preventDefault()
      if(mode==="edit") void save()
    } else if(e.ctrlKey && (k==="z" || k==="y") && !saving && mode==="edit" && !e.defaultPrevented) {
      e.preventDefault()
      cm.view.focus()
      if(k==="y" || e.shiftKey) cm.redo()
      else cm.undo()
    } else if(e.key==="F6") {
      e.preventDefault()
      if(cm.view.hasFocus) heading.focus()
      else cm.view.focus()
    }
  }
  onMount(()=>{
    cm=orgCode(host,raw,updated)
    dialog.showModal()
    heading.focus()
    heading.select()
    remember(dirty,raw)
    return ()=>{alive=false;clearTimeout(timer);cm.view.destroy();dialog.close()}
  })
</script>

<dialog class="entry-edit" aria-label={create?"New Org entry":"Edit Org entry"} bind:this={dialog}
  oncancel={e=>{e.preventDefault();cancel()}} onkeydown={key}>
  <div class="entry-title line">
    <strong>{create?"New Org entry":"Edit Org entry"}{dirty?" •":""}</strong>
    <span>{original.name}{create?"":" · line "+initial.line} · {original.alias}</span>
    <span class="grow"></span>
    {#if mode==="edit"}
      <button disabled={saving} onclick={()=>cm.undo()} title="Undo draft change (Ctrl+Z)">↶ Undo</button>
      <button disabled={saving} onclick={()=>cm.redo()} title="Redo draft change (Ctrl+Shift+Z)">↷ Redo</button>
      {#if !create}
        <button disabled={dirty || saving} onclick={()=>mode="move"}>Move…</button>
        <button disabled={dirty || saving} class="entry-danger" onclick={()=>mode="delete"}>Delete…</button>
      {/if}
    {/if}
    <button aria-label="Close entry" onclick={cancel} disabled={saving}>×</button>
  </div>
  {#if mode==="delete" || mode==="discard"}
    <div class="entry-confirm line">
      <strong>{mode==="discard"?"Discard this draft?":"Delete “"+values.title+"” and "+entry.children+" descendants from "+original.name+"?"}</strong>
      <span class="grow"></span>
      <button disabled={saving} onclick={cancel}>Keep editing</button>
      <button disabled={saving} class="entry-danger" onclick={()=>mode==="delete"?save():close()}>{mode==="delete"?"Confirm deletion":"Discard"}</button>
    </div>
  {/if}
  {#if placement}
    <div class="entry-destination line">
      {#if mode==="move"}
        <strong>Move subtree · {entry.children} descendants</strong>
        <select aria-label="Destination file" value={alias} disabled={saving} onchange={e=>{alias=e.currentTarget.value;anchor=""}}>
          {#each entry.files as file}<option value={file.alias}>{file.name} · {file.alias}</option>{/each}
        </select>
      {:else}<strong>Insert</strong>{/if}
      <select aria-label="Placement" bind:value={where} disabled={saving}>
        <option value="end">At end of file</option><option value="child">As last child of</option>
        <option value="before">Before</option><option value="after">After subtree</option>
      </select>
      {#if where!=="end"}
        <select aria-label="Destination heading" bind:value={anchor} disabled={saving}>
          <option value="">Choose a heading…</option>
          {#each destination.choices as item}
            <option value={item.id} disabled={alias===entry.alias && item.id===entry.ref?.id}>
              Line {item.line} · {"· ".repeat(Math.min(10,item.level-1))}{item.title || "(untitled)"}
            </option>
          {/each}
        </select>
      {/if}
    </div>
  {/if}
  {#if prior!==undefined}
    <details class="entry-prior"><summary>Draft kept from before reload · compare and copy manually</summary>
      <pre>{prior}</pre>
    </details>
  {/if}
  <div class="entry-panes">
    <section class="entry-left" aria-label="Entry fields">
      <div class="entry-label line"><strong>Local fields</strong><span class="grow"></span>
        {#if stale}Waiting for a valid entry{:else}Level {form.level} · {entry.children} descendants{/if}
      </div>
      <fieldset disabled={saving || stale || mode!=="edit"}>
        <label>Heading<input aria-label="Heading" bind:this={heading} value={values.title}
          oninput={e=>{values.title=e.currentTarget.value;visual("title")}}/></label>
        <div class="entry-pair">
          <label>TODO<select aria-label="TODO" value={values.todo} onchange={e=>{values.todo=e.currentTarget.value;visual("todo")}}>
            <option value="">None</option>{#each form.todos as word}<option>{word}</option>{/each}
          </select></label>
          <label>Priority<select aria-label="Priority" value={values.priority} onchange={e=>{values.priority=e.currentTarget.value;visual("priority")}}>
            <option value="">Default</option>{#each priorities as letter}<option>{letter}</option>{/each}
          </select></label>
        </div>
        {#if initial.terminals.length && !create}
          <small>To complete this task with Org logging and repeat handling, use <kbd>x</kbd> in the outline.</small>
        {/if}
        <label>Local tags<input aria-label="Local tags" placeholder="Separate with spaces" value={values.tags}
          oninput={e=>{values.tags=e.currentTarget.value;visual("tags")}}/></label>
        {#if form.inheritedTags.length}<small>Inherited tags · {form.inheritedTags.join(", ")}</small>{/if}
        <div class="entry-pair">
          {#each ["scheduled","deadline"] as kind}
            {const k=$derived(kind as "scheduled"|"deadline")}
            {const name=$derived(k==="scheduled"?"Scheduled":"Deadline")}
            <label>{name}
              <input type="date" aria-label={name} value={values[k]} disabled={form.ambiguous}
                onchange={e=>{values[k]=e.currentTarget.value;visual(k)}}/>
              {#if form[k]}<small>Original · {form[k]?.stamp}</small>{/if}
            </label>
          {/each}
        </div>
        {#if form.ambiguous}<small>Multiple or incomplete planning timestamps. Review them in source.</small>{/if}
        <div class="line"><strong>Properties</strong><span class="grow"></span>
          <button class="entry-link" onclick={()=>{values.properties.push({name:"",value:"",remove:false});void tick().then(()=>Array.from(dialog.querySelectorAll<HTMLInputElement>('[aria-label="New property name"]')).at(-1)?.focus())}}>＋ Property</button>
        </div>
        {#each values.properties as p,i}
          {const existing=$derived(form.properties[i])}
          <div class={["entry-props",{removed:p.remove}]}>
            {#if existing}<span title={p.name}>{p.name}</span>
            {:else}<input aria-label="New property name" placeholder="Name" value={p.name} disabled={p.remove}
              oninput={e=>{p.name=e.currentTarget.value;visual("key"+i)}}/>{/if}
            <input aria-label={"Value of "+(p.name||"property")} value={p.value} disabled={p.remove || existing?.name.toUpperCase()==="ID"}
              oninput={e=>{p.value=e.currentTarget.value;visual("prop"+i)}}/>
            {#if existing?.name.toUpperCase()!=="ID"}
              <button aria-label={(p.remove?"Restore ":"Remove ")+p.name} onclick={()=>{p.remove=!p.remove;visual("remove"+i)}}>{p.remove?"Restore":"×"}</button>
            {/if}
          </div>
        {/each}
        {#each Object.entries(form.inherited) as [name,value]}<small>Inherited · {name} = {value}</small>{/each}
        {#each values.bodies as value,i}
          <label>{values.bodies.length>1?"Body · part "+(i+1):"Body"}
            <textarea aria-label={"Body "+(i+1)} rows={Math.min(12,Math.max(4,value.split("\n").length+1))}
              value={value} oninput={e=>{values.bodies[i]=e.currentTarget.value;visual("body"+i)}}></textarea>
          </label>
        {/each}
        <small>Drawers stay in place between body parts. Edit their contents in source.</small>
      </fieldset>
    </section>
    <section class="entry-right">
      <div class="entry-label line"><strong>Org source</strong><span class="grow"></span>Direct entry · F6 switches focus</div>
      <div class="code" bind:this={host} inert={saving || mode!=="edit"}></div>
    </section>
  </div>
  {#if issue}
    <div role="alert" class="entry-issue line">{issue}
      {#if conflict}<button disabled={saving} onclick={()=>reload(raw)}>Reload and keep draft</button>{/if}
    </div>
  {/if}
  <div class="entry-footer line">
    <span role="status">{saving?"Saving…":checking?"Checking with Emacs…":status || (dirty?"Unsaved changes":"Saved version · "+original.revision.slice(0,9))}</span>
    <span class="grow"></span>
    {#if mode==="edit"}
      <button disabled={checking || saving || invalid} onclick={()=>check()}>Check</button>
      <button disabled={saving} onclick={cancel}>Cancel</button>
      <button class="primary" disabled={saving || invalid || !dirty || (create && where!=="end" && !anchor)} onclick={save}>Save entry <kbd>Ctrl+S</kbd></button>
    {:else if mode==="move"}
      <button disabled={saving} onclick={cancel}>Cancel</button>
      <button class="primary" disabled={saving || (where!=="end" && !anchor)} onclick={save}>Move subtree</button>
    {/if}
  </div>
</dialog>
