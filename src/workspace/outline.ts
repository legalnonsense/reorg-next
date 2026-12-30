import {runs} from "../presentation.js"
import type { Heights } from "./heights.js"
import type { Table, Row } from "./protocol.js"

export type Bookmark = {
  closed:Set<string>, selection:string[], anchor:string[], offset:number, left:number, inView:boolean
}
export type RowFilter={query:string,source:string,state:string}
export type Branch = {index:number, children:Branch[]}

// All indices address the complete preorder table. Navigation uses ranks in
// the exposed subset. Neither folding nor windowing changes a row's identity.
export class Outline {
  readonly rows:Row[]
  readonly depth:Int32Array
  readonly position:Int32Array
  readonly count:Int32Array
  readonly rank:Int32Array
  closed = new Set<string>()
  visible:number[]=[]
  selected=-1
  restoredTop=0
  restored=false

  readonly appearances=new Map<number,number[]>()
  entryRows=0
  related(i:number){
    const id=this.rows[i]?.[4]?.record
    return id===undefined?[]:this.appearances.get(id)??[]
  }
  markedEntries(rows:Iterable<number>){
    const first=new Map<number,string>()
    for(const i of rows){
      const row=this.rows[i],id=row?.[4]?.record
      if(id!==undefined && !first.has(id))first.set(id,row[3])
    }
    return [...first.values()]
  }
  location(i:number) {
    const path:string[]=[]
    for(let p=this.parent(i);p>=0;p=this.parent(p)){
      const row=this.rows[p],display=row[4]?.display
      const label=display?[...runs(display)].filter(run=>!run.command).map(run=>run.text).join(""):row[3]
      if(label.trim())path.unshift(label.trim())
    }
    return path.join(" › ") || "Top level"
  }

  private included?:Uint8Array
  get filtered(){return !!this.included}
  constructor(readonly table: Table, bookmark?: Bookmark, filter?:RowFilter) {
    this.rows=table.rows
    const n=this.rows.length
    this.depth=new Int32Array(n)
    this.position=new Int32Array(n)
    this.count=new Int32Array(n+1)
    this.rank=new Int32Array(n)
    const keys=new Map<string,number>()
    // Keep job indices intact. Only expose matching leaves and their ancestry.
    if(filter && (filter.query.trim() || filter.source || filter.state)){
      const show=this.included=new Uint8Array(n)
      const q=filter.query.trim().toLowerCase()
      for(let i=n-1;i>=0;i--){
        const [,parent,,text,detail]=this.rows[i]
        if(detail?.kind==="leaf" && (!filter.source || filter.source===detail.source) &&
           (!filter.state || filter.state===detail.taskState) && text.toLowerCase().includes(q)) show[i]=1
        if(show[i] && parent>=0) show[parent]=1
      }
    }
    for(let i=0;i<n;i++){
      const [key,parent]=this.rows[i]
      if(this.included && !this.included[i]) continue
      const record=this.rows[i][4]?.record
      if(record!==undefined){
        this.entryRows++
        const indices=this.appearances.get(record)
        if(indices)indices.push(i)
        else this.appearances.set(record,[i])
      }
      keys.set(key,i)
      this.position[i]=++this.count[parent+1]
      this.depth[i]=parent<0 ? 1 : this.depth[parent]+1
    }
    this.closed=new Set(this.included?[]:bookmark?.closed)
    this.rebuild()
    const find=(candidates:string[])=>{
      for(const key of candidates){
        const i=keys.get(key)
        if(i!==undefined) return this.exposed(i)
      }
      return this.visible[0] ?? -1
    }
    this.selected=find(bookmark?.selection ?? [])
    if(this.included) this.selected=this.visible.find(i=>this.rows[i][4]?.kind==="leaf")??-1
    if(bookmark && this.selected>=0) {
      this.restored=this.rows[this.selected][0]===bookmark.selection[0]
      this.restoredTop=this.rank[find(bookmark.anchor)]
    }
  }
  private candidates(i:number) {
    const keys:string[]=[]
    if(i>=0) {
      for(let j=i;j>=0;j=this.rows[j][1]) keys.push(this.rows[j][0])
      const at=this.rank[i]
      for(const neighbor of [this.visible[at+1],this.visible[at-1]])
        if(neighbor!==undefined) keys.push(this.rows[neighbor][0])
    }
    return keys
  }
  bookmark(top:number,left:number,height:number,size:number,heights?:Heights):Bookmark {
    const rank=this.rank[this.selected]
    const at=heights?.top(rank)??rank*size
    const index=heights?.at(top)??Math.floor(top/size)
    const first=this.visible[index] ?? this.visible[0] ?? -1
    return {closed:new Set(this.closed), selection:this.candidates(this.selected),anchor:this.candidates(first),
      offset:top-(heights?.top(index)??index*size),left,inView:(heights?.top(rank+1)??at+size)>top && at<top+height}
  }
  parent(i:number){ return this.rows[i][1] }
  branch(i:number){ return i>=0 && this.rows[i][2]>i+1 }
  folded(i:number){ return this.closed.has(this.rows[i][0]) }
  private exposed(i:number) {
    while(i>=0 && this.rank[i]<0) i=this.parent(i)
    return i
  }
  private rebuild() {
    this.rank.fill(-1)
    this.visible=[]
    for(let i=0;i<this.rows.length;){
      if(this.included && !this.included[i]) {i++;continue}
      this.rank[i]=this.visible.push(i)-1
      i=this.folded(i) ? this.rows[i][2] : i+1
    }
    this.selected=this.exposed(this.selected)
  }
  move(delta:number) {
    const at=this.rank[this.selected]+delta
    this.selected=this.visible[Math.min(this.visible.length-1,Math.max(0,at))] ?? -1
  }
  fold(close:boolean, scope:"one"|"subtree"|"all"|"siblings"="one", i=this.selected) {
    if(i<0) return
    const parent=this.parent(i)
    const first=scope==="all"?0:scope==="siblings"?parent+1:i
    const end=scope==="all"?this.rows.length:scope==="siblings"?
      (parent<0?this.rows.length:this.rows[parent][2]):scope==="subtree"?this.rows[i][2]:i+1
    for(let j=first;j<end;j++){
      if(!this.branch(j) || (scope==="siblings" && this.parent(j)!==parent)) continue
      const key=this.rows[j][0]
      if(close) this.closed.add(key)
      else this.closed.delete(key)
    }
    this.rebuild()
  }
  arrow(right:boolean) {
    const i=this.selected
    if(i<0) return
    if(this.branch(i) && this.folded(i)===right) this.fold(!right)
    else if(right && this.branch(i)) this.move(1)
    else if(!right && this.parent(i)>=0) this.selected=this.parent(i)
  }
  matches(query:string) {
    const q=query.trim().toLowerCase()
    const result:number[]=[]
    if(q) this.rows.forEach((row,i)=>{if((!this.included || this.included[i]) && row[3].toLowerCase().includes(q)) result.push(i)})
    return result
  }
  reveal(i:number) {
    if(this.rank[i]<0){
      for(let j=this.parent(i);j>=0;j=this.parent(j)) this.closed.delete(this.rows[j][0])
      this.rebuild()
    }
    this.selected=i
  }
  // Preserve ARIA tree ownership, even when a parent is above the viewport.
  window(start:number,end:number) {
    const roots:Branch[]=[]
    const mounted=new Map<number,Branch>()
    const ensure=(i:number):Branch=>{
      const old=mounted.get(i)
      if(old) return old
      const node={index:i,children:[]}
      const p=this.parent(i)
      const siblings=p<0?roots:ensure(p).children
      siblings.push(node)
      mounted.set(i,node)
      return node
    }
    if(this.selected>=0 && this.rank[this.selected]<start) ensure(this.selected)
    for(let j=Math.max(0,start);j<Math.min(this.visible.length,end);j++) ensure(this.visible[j])
    if(this.selected>=0) ensure(this.selected)
    return roots
  }
}
