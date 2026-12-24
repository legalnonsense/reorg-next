// Only these presentation data cross the browser boundary.
export type Row = [key: string, parent: number, end: number, text: string]
export type Table = { rows: Row[], occurrences: number, warnings: string[] }
export type SourceInfo = { alias: string, adapter: string, revision: string, count: number }
export type State = {
  name: string, templates: string[], generation: number, sources: SourceInfo[], warnings: string[]
}
export type Operation = "reload" | "view"
export type Ticket = { job: string }
export type Status = { generation: number, state: "pending" | "ready" | "cancelled" | "error", message?: string }
export type Session = { token: string, idleMs: number }
