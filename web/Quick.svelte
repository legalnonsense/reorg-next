<script lang="ts" module>
  export type CaptureDraft={title:string,type:"task"|"event"|"note",file:string,keyword:string,day:string,time:string}
  export type DailyMode="quick"|"taskActions"|"completeTask"|"reschedule"|"defer"|"prioritize"|"refile"
</script>
<script lang="ts">
  import {onMount,tick,untrack} from "svelte"
  import type {OpenEntry,EntryOp,CaptureKind,OrgResult,Destination} from "../src/org/entry-model.js"
  import type {State} from "../src/workspace/protocol.js"
  import {fields} from "../src/workspace/entry-fields.js"
  import {commands} from "./commands.js"
  import type {Client} from "./client.js"
  let {initial,entry,workspace,client,done,close,reload,remember,seed}:{
    initial:DailyMode,entry?:OpenEntry,workspace:State,client:Client,done:(result:OrgResult)=>void,
    close:()=>void,reload:()=>void,remember:(draft:CaptureDraft)=>void,seed?:CaptureDraft
  }=$props()
  const modes:DailyMode[]=["completeTask","reschedule","defer","prioritize","refile"]
  const restored=untrack(()=>seed)
  const today=untrack(()=>workspace.today!)
  const current=untrack(()=>entry?fields(entry.form):undefined)
  const files=untrack(()=>workspace.sources.filter(s=>s.editable))
  const fallback=files.find(s=>s.filename?.toLowerCase()==="inbox.org")??files[0]
  const origin=files.find(s=>s.alias===untrack(()=>entry?.alias))
  const form=untrack(()=>entry?.form)
  const types:CaptureKind[]=["task","event","note"]
  const typesLabel={task:"Task",event:"Event",note:"Note"}
  let expanded=$state(!!restored)
  let mode=$state(untrack(()=>initial)),dialog:HTMLDialogElement
  let title=$state(untrack(()=>seed?.title??"")),type=$state<CaptureKind>("task")
  let file=$state(""),keyword=$state(""),day=$state(today),time=$state("")
  let placement=$state<Destination["where"]>("end"),anchor=$state("")
  let busy=$state(false),error=$state(""),role=$state("scheduled")
  let priority=$state(current?.priority??""),terminal=$state(form?.terminals[0]??"")
  const preferred=$derived(workspace.capture?.[type])
  const target=$derived(files.find(f=>f.alias===file))
  const moveTo=$derived(entry?.files.find(f=>f.alias===file))
  const choices=$derived(target?.openKeywords??[])
  const parent=$derived(preferred?.alias===file?preferred.parentId:undefined)
  const existing=$derived(!role?undefined:role==="scheduled"?form?.scheduled:role==="deadline"?form?.deadline:form?.active[Number(role)])
  const priorities=form && form.priorities.every(v=>v.length===1)?Array.from({length:Math.min(64,form.priorities[1].charCodeAt(0)-form.priorities[0].charCodeAt(0)+1)},(_,i)=>String.fromCharCode(form.priorities[0].charCodeAt(0)+i)):[]
  const unavailable=$derived(origin?.externalCompletion?"This file requires completion hooks in Emacs.":
    !form?.terminals.length?"No unambiguous open TODO sequence for this entry.":"")
  function shift(date:string,n:number){return new Date(Date.parse(date)+86400000*n).toISOString().slice(0,10)}
  function delay(n:number){day=shift(existing?.day && existing.day>today?existing.day:today,n)}
  function changeType(next:CaptureKind,alias?:string){
    type=next
    file=alias??preferred?.alias??fallback.alias
    keyword=preferred?.alias===file && preferred.keyword?preferred.keyword:type==="task"?choices[0]??"":""
    if(type!=="note" && !day)day=today
    error=""
  }
  function selectRole(next:string){
    role=next
    if(mode==="defer") delay(1)
    else day=existing?.day??today
  }
  function choose(next:DailyMode){
    mode=next
    error=""
    if(next==="quick"){
      if(restored)({type,file,keyword,day,time}=restored)
      else changeType("task")
    }
    else if(next==="refile")file=files.find(s=>s.alias!==entry?.alias)?.alias??files[0].alias
    else if(next==="defer" || next==="reschedule")
      selectRole(form && (Number(!!form.scheduled)+Number(!!form.deadline)+form.active.length)>1?"":
        form?.scheduled?"scheduled":form?.active.length?"0":form?.deadline?"deadline":"scheduled")
    void tick().then(()=>dialog?.querySelector<HTMLElement>("[data-first]:enabled")?.focus())
  }
  $effect(()=>{
    if(mode==="quick" && file)remember({title,type,file,keyword,day,time})
  })
  function cancel(){
    if(busy)return
    if(mode!=="quick" && mode!=="taskActions" && initial==="taskActions") choose("taskActions")
    else close()
  }
  function key(e:KeyboardEvent){
    if(busy || e.isComposing)return
    if(mode==="taskActions"){
      const found=modes.find(x=>commands[x][0]===e.key)
      if(found){e.preventDefault();choose(found)}
    } else if(e.ctrlKey && (e.key==="s" || e.key==="Enter")){e.preventDefault();void submit()}
  }
  async function submit(){
    if(busy || mode==="taskActions")return
    busy=true
    error=""
    try{
      const {generation}=workspace
      const selected=entry??await client.captureTicket(generation,file)
      let op:EntryOp
      if(mode==="quick"){
        if(!title.trim())throw Error("Enter a title.")
        if(!target)throw Error("Choose a capture file.")
        const id=parent?JSON.stringify(["id",parent]):undefined
        op={kind:"capture",title:title.trim(),type,keyword:type==="note"?"":keyword,day:type==="note"?"":day,time:type==="note"?"":time,
          to:{alias:file,revision:target.revision,where:id?"child":"end",anchor:id}}
      } else if(mode==="refile"){
        op={kind:"move",to:{alias:file,revision:moveTo!.revision,where:placement,anchor:placement==="end"?undefined:anchor}}
      } else if(mode==="completeTask"){
        if(unavailable)throw Error(unavailable)
        op={kind:"task",action:"complete",value:terminal}
      } else if(mode==="prioritize")op={kind:"task",action:"priority",value:priority}
      else if(!role)throw Error("Choose the timestamp you intend to change.")
      else op=role==="scheduled" || role==="deadline"?{kind:"task",action:role,value:day}:
        {kind:"task",action:"active",value:day,index:Number(role)}
      done(await client.saveEntry({generation,token:selected.token,op}))
    }catch(e){error=e instanceof Error?e.message:"Could not save the entry"}
    finally{busy=false}
  }
  onMount(()=>{
    dialog.showModal()
    choose(initial)
    return ()=>dialog.close()
  })
</script>

<dialog class="daily-dialog" aria-label={commands[mode][1]} bind:this={dialog}
  oncancel={e=>{e.preventDefault();cancel()}} onkeydown={key}>
  <div class="line">
    <strong>{commands[mode][1]}</strong>
    <span class="grow"></span>
    <button aria-label="Close task panel" disabled={busy} onclick={cancel}>×</button>
  </div>
  {#if entry}
    <div class="daily-subject">{current?.title || "(untitled)"}
      <small>{entry.alias} · line {form?.line} {current?.todo?" · "+current.todo:""}</small>
    </div>
  {/if}
  {#if mode==="taskActions"}
    {#each modes as action,i}
      <button data-first={i===0?true:undefined} class="daily-option" onclick={()=>choose(action)}
        disabled={action==="completeTask" && !!unavailable}>
        {commands[action][1]}<span class="grow"></span><kbd>{commands[action][0]}</kbd>
      </button>
    {/each}
    {#if unavailable}<small>{unavailable}</small>{/if}
  {:else}
    <form onsubmit={e=>{e.preventDefault();void submit()}}>
      <fieldset disabled={busy}>
        {#if mode==="quick"}
          <div class="daily-types line">{#each types as kind}
            <button type="button" aria-pressed={type===kind} onclick={()=>{changeType(kind);dialog.querySelector("input")?.focus()}}>{typesLabel[kind]}</button>
          {/each}</div>
          <input data-first aria-label="Capture title" value={title} oninput={e=>title=e.currentTarget.value} required placeholder={typesLabel[type]+" title"} maxlength="4096"/>
          <div class="daily-destination">
            <small>{target?.filename??file}{type==="task" && day?" · Scheduled "+day+(time?" at "+time:""):""}</small>
            <button type="button" hidden={type==="event"} class="link" aria-expanded={expanded} onclick={()=>expanded=!expanded}>
              {expanded?"Fewer options":"File and scheduling"}
            </button>
          </div>
          <div class="daily-fields" hidden={!expanded && type!=="event"}>
            <label>File<select aria-label="Capture file" value={file} onchange={e=>changeType(type,e.currentTarget.value)}>
              {#each files as f}<option value={f.alias}>{f.filename} · {f.alias}</option>{/each}
            </select></label>
            {#if type!=="note"}
              <label>Keyword<select aria-label="Capture keyword" bind:value={keyword}>
                {#if type==="event"}<option value="">None</option>{/if}
                {#each choices as option}<option>{option}</option>{/each}
              </select></label>
              <label>{type==="task"?"Scheduled":"Event date"}<input aria-label="Capture day" type="date" bind:value={day} required={type==="event"}/></label>
              <label>Time<input aria-label="Capture time" type="time" bind:value={time}/></label>
            {/if}
          </div>
          {#if parent}<small>Under Org ID {parent}</small>{/if}
          {#if type!=="note" && keyword && !choices.includes(keyword)}<small>Configured keyword unavailable. Choose another.</small>{/if}
        {:else if mode==="completeTask"}
          {#if unavailable}<div role="alert">{unavailable}</div>
          {:else}
            <label>Complete as<select aria-label="Complete as" bind:value={terminal}>
              {#each form?.terminals??[] as option}<option>{option}</option>{/each}
            </select></label>
            {#if form?.recurring}<p>Recurring entry. Org may advance multiple timestamps, reset the state and record a repeat.</p>{/if}
            <small>Uses Org in isolated Emacs. Personal hooks are unavailable. If your workflow needs them, cancel and finish in Emacs.</small>
          {/if}
        {:else if mode==="refile"}
          <label>Destination<select data-first aria-label="Refile destination" value={file} onchange={e=>{file=e.currentTarget.value;anchor=""}}>
            {#each entry?.files??[] as f}<option value={f.alias}>{f.name} · {f.alias}</option>{/each}
          </select></label>
          <label>Placement<select aria-label="Refile placement" bind:value={placement}>
            <option value="end">End of file</option><option value="child">Last child of</option>
            <option value="before">Before</option><option value="after">After subtree</option>
          </select></label>
          {#if placement!=="end"}
            <select aria-label="Refile under" required bind:value={anchor}><option value="">Select heading…</option>
              {#each moveTo?.choices??[] as choice}
                <option value={choice.id} disabled={file===entry?.alias && choice.id===entry?.ref?.id}>{choice.line} · {choice.title}</option>
              {/each}
            </select>
          {/if}
          <small>Moves this heading and {entry?.children} descendants. Inheritance may change.</small>
        {:else if mode==="prioritize"}
          {#if !priorities.length}<small>Use Emacs for multi-digit priorities.</small>{/if}
          <label>Priority<select data-first aria-label="Task priority" bind:value={priority}>
            <option value="">Default</option>{#each priorities as p}<option>{p}</option>{/each}
          </select></label>
        {:else}
          <label>Change<select required aria-label="Timestamp" value={role} onchange={e=>selectRole(e.currentTarget.value)}>
            <option value="">Choose the timestamp to change…</option>
            <option value="scheduled">Scheduled {form?.scheduled?.stamp??"· add date"}</option>
            <option value="deadline">Deadline {form?.deadline?.stamp??"· add date"}</option>
            {#each form?.active??[] as stamp,i}<option value={String(i)}>Active {i+1} · {stamp.stamp}</option>{/each}
          </select></label>
          <label>New date<input data-first aria-label="New date" type="date" required bind:value={day}/></label>
          <div class="line daily-offsets">
            <button type="button" onclick={()=>day=today}>Today</button>
            <button type="button" onclick={()=>day=shift(today,1)}>Tomorrow</button>
            <button type="button" onclick={()=>delay(1)}>+1 day</button>
            <button type="button" onclick={()=>delay(7)}>+1 week</button>
          </div>
          {#if mode==="defer"}<small>Offsets start from today or the selected date, whichever is later.</small>{/if}
        {/if}
      </fieldset>
      {#if error}<div class="daily-error" role="alert">{error}
        {#if /changed|expired|conflict|uncertain|locked/i.test(error)}
          <button type="button" onclick={reload}>Reload sources</button>
        {/if}
      </div>{/if}
      <div class="line daily-buttons">
        <button type="button" disabled={busy} onclick={cancel}>Cancel</button>
        <span class="grow"></span>
        <button data-first class="primary" disabled={busy || mode==="completeTask" && !!unavailable ||
          mode==="quick" && !title.trim() || (mode==="reschedule" || mode==="defer") && !role || mode==="refile" && placement!=="end" && !anchor}>
          {busy?"Saving…":mode==="quick"?"Capture":mode==="completeTask"?"Complete with Org":mode==="refile"?"Refile":"Apply"}
        </button>
      </div>
    </form>
  {/if}
</dialog>
