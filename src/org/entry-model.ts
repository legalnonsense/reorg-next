// Positions here address a single direct entry in LF-normalized UTF-16.
// An entry capability is issued separately, for a specific source generation.
export type Range={from:number,to:number}
export type DateField={day:string,range:Range,whole:Range,stamp:string}
export type WrittenProperty={name:string,value:string,range:Range,line:Range}
export type EntryForm={
  text:string, line:number, level:number, title:Range, stars:Range, todo?:Range, priority?:Range, tags?:Range
  todos:string[], priorities:string[], inheritedTags:string[], inherited:Record<string,string>
  planning?:Range, scheduled?:DateField, deadline?:DateField, ambiguous:boolean
  properties:WrittenProperty[], propertyEnd?:number, bodies:Range[], newline:string
}
export type EntryRef={alias:string, key:string, revision:string, id:string}
export type Destination={alias:string,revision:string,where:"end"|"before"|"after"|"child",anchor?:string}
export type EntryOp={kind:"update",text:string}|{kind:"create",text:string,to:Destination}|
  {kind:"delete"}|{kind:"move",to:Destination}
export type EntryChoice={id:string,title:string,level:number,line:number}
export type EntryFile={alias:string,name:string,revision:string,choices:EntryChoice[]}
export type OpenEntry={token:string,generation:number,ref?:EntryRef,alias:string,form:EntryForm,children:number,files:EntryFile[]}
export type EntryChange={token:string,generation:number,op:EntryOp}
export type EntryHistory={undo?:string,redo?:string}
export type OrgResult={generation:number,history:EntryHistory,message:string}
