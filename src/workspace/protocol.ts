import type { Diagnostic } from "../index.js"

export type Row = [key: string, parent: number, end: number, text: string]
export type Table = { rows: Row[], occurrences: number, warnings: string[], diagnostics?:Diagnostic[] }
export type SourceInfo = { alias: string, adapter: string, revision: string, count: number, fields:string[][] }
export type Saved = { id:string, name:string, text:string, revision:string }
export type DraftInput = { id:string, text:string, version:number }
export type Mutation = {
  action:"save"|"rename"|"delete"|"revert", id:string, revision:string, name:string,
  job?:string, version?:number
}
export type Language = {
  sources:SourceInfo[], functions:{name:string, signature:string, description:string}[]
}
export type State = Language & {
  name: string, templates: Saved[], generation: number, warnings: string[]
}
export type Operation = "reload" | "view"
export type Ticket = { job: string }
export type Status = { generation: number, state: "pending" | "ready" | "cancelled" | "error", message?: string, diagnostic?:Diagnostic }
export type Session = { token: string, idleMs: number }
