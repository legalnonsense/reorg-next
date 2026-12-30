import type { Diagnostic, Fields } from "../index.js"
import type { Action, Issue, Library } from "../language/index.js"
import type { Presentation } from "../presentation.js"

export type Format = "json" | "reorg"
export type InputSpec = {choices?:string[],name:string, type:string, nullable:boolean, state:boolean}
export type Configuration = {params?:Fields, state?:Fields, schema?:string, defaults?:Fields}
export type Target = {base:string, row:number, key:string}
export type Interaction = Target & ({command:string} | {cursor:number, end:number, sample?:{alias:string,index:number}})
export type Detail = {kind:"heading"|"leaf", display?:Presentation, menu?:number,editable?:boolean,source?:string,taskState?:string,record?:number}
export type Row = [key:string,parent:number,end:number,text:string,detail?:Detail]
export type Native = {
  // Normalized source offsets address only this successful draft. Hidden
  // groups remain part of the logical ancestry even when rows are promoted.
  empty?:Record<string,{count:number,example?:string}>
  owners:number[]
  counts:Record<number,{row:number,records:number,occurrences:number,objects:[string,number][]}>
  config:Configuration, inputs:InputSpec[], values:Fields, menus:Action[][], root:number, issues:Issue[], rich:boolean
}
export type Table = { rows: Row[], occurrences: number, warnings: string[], diagnostics?:Diagnostic[], native?:Native, probe?:string }
export type SourceInfo = { selectedByPath?:boolean, filename?:string,keywords?:string[],openKeywords?:string[],externalCompletion?:boolean,alias: string, adapter: string, editable?:boolean, revision: string, count: number, fields:string[][] }
export type Saved = { id:string, name:string, text:string, revision:string, format?:Format }
export type DraftInput = { id:string, text:string, version:number, format?:Format, config?:Configuration }
export type Mutation = {
  action:"save"|"rename"|"delete"|"revert", id:string, revision:string, name:string,
  job?:string, version?:number
}
type FieldSpec=import("../language/fields.js").FieldSpec
export type { FieldSpec }
export type FieldRequest={
  generation:number,revision:string,mode:"inspect"|"preview"|"save",defs?:FieldSpec[],alias?:string,
  index?:number,target?:Target,template?:string
}
export type FieldReport={alias:string,index:number,samples:Fields[],warning?:string}
export type FieldJob=FieldRequest & {id?:string|number,today?:string}
export type Language = {
  fieldDefinitions?:FieldSpec[],fieldRevision?:string
  sources:SourceInfo[], functions:{name:string, signature:string, description:string}[]
  libraries?:Record<string,Library>, today?:string
}
export type FolderReport={folders:string[],paths:string[],editable:string[]}
export type State = Language & {
  roots?:string[], libraryFolder?:string
  capture?:import("../org/entry-model.js").CaptureSettings
  orgReceipt?:{request:string,result:import("../org/entry-model.js").OrgResult}
  history?:import("../org/entry-model.js").EntryHistory
  name: string, templates: Saved[], generation: number, warnings: string[]
}
export type Operation = "reload" | "view"
export type Ticket = { job: string }
export type Status = { selection?:Pick<State,"sources"|"warnings">,generation: number, state: "pending" | "ready" | "cancelled" | "error", message?: string, diagnostic?:Diagnostic, issue?:Issue }
export type Session = { token: string, idleMs: number }
