import {scriptDocument,type ScriptClause} from "./script.js"
import { finite, type Diagnostic, type Scalar } from "../model.js"

export type Span = { from: number, to: number }
export type Issue = Span & {
  code: string, message: string, suggestion: string, line: number, column: number
  related?: Span, engine?: Diagnostic
  module?: string, calls?: (Span & {module?: string})[], limit?: {counter:string,limit:number,used:number}
}
export type Atom = Span & ({ kind: "symbol", value: string } | { kind: "literal", value: Scalar })
export type Sequence = Span & { kind: "list" | "vector" | "map", items: Form[], closed: boolean }
export type Form = Atom | Sequence
export type Token = Atom | (Span & { kind: "comment" | "space" | "open" | "close" | "error" })
export type FileSelector = {adapter:"org"|"json"|"files"|"collection",pattern:string}
export type Document = {
  fileGroups?:FileSelector[][]
  script?:ScriptClause, text: string, tokens: Token[], forms: Form[], diagnostics: Issue[], lines: number[]
}

export function issue(doc: Document, span: Span, code: string, message: string, suggestion: string): Issue {
  let start = 0, end = doc.lines.length
  while (end - start > 1) {
    const mid = (start + end) >> 1
    if (doc.lines[mid] <= span.from) start = mid
    else end = mid
  }
  return { from: span.from, to: span.to, line: start + 1, column: span.from - doc.lines[start] + 1,
    code, message, suggestion }
}

export const identifier = /^[A-Za-z_][A-Za-z0-9_-]*[?!]?$/
const operators = new Set(["+", "-", "*", "/", "=", "!=", "<", "<=", ">", ">="])
const number = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/
const trivia = /[ \t\r\n]/
const separator = /[ \t\r\n;()[\]{}"]/
const opens = "([{", closes = ")]}"

function symbol(word: string): boolean {
  if (operators.has(word) || /^:[a-z][a-z-]*$/.test(word)) return true
  const [head, ...tail] = word.split(".")
  const parts = head.split("/")
  if (!head ? !identifier.test(tail[0] ?? "") : parts.length > 2 || !parts.every(p => identifier.test(p)))
    return false
  return tail.every(p => identifier.test(p) || /^(0|[1-9]\d*)$/.test(p) && Number.isSafeInteger(+p))
}

function atom(raw: string, from: number, to: number): Atom | undefined {
  if (raw.startsWith('"') || number.test(raw) || ["null","true","false"].includes(raw)) {
    let value: Scalar
    try { value = JSON.parse(raw) } catch { return }
    if (typeof value === "number" && !finite(value)) return
    if (typeof value === "string" && /[\uD800-\uDFFF]/u.test(value)) return
    return { kind: "literal", value, from, to }
  }
  if (symbol(raw)) return { kind: "symbol", value: raw, from, to }
}

function tooLarge(text: string) {
  if (text.length > 1 << 20) return true
  let bytes = 0
  for (const ch of text) {
    const cp = ch.codePointAt(0)!
    bytes += cp < 128 ? 1 : cp < 2048 ? 2 : cp < 65536 ? 3 : 4
  }
  return bytes > 1 << 20
}

// Public documents use the JavaScript-style syntax for views and libraries.
export function readReorg(text:string):Document {
  return read(text,false)
}

// Private intermediate forms emitted by the JavaScript front end. Never
// choose this reader by sniffing user input or a file extension.
export function readPlan(text:string):Document {
  return read(text,true)
}

function read(text:string,plan:boolean):Document {
  const doc: Document = { text, tokens: [], forms: [], diagnostics: [], lines: [0] }
  const { tokens, forms, diagnostics } = doc
  const stack: Sequence[] = []
  function report(span: Span, code: string, message: string, suggestion: string) {
    if (diagnostics.length < 50) diagnostics.push(issue(doc, span, code, message, suggestion))
  }
  function limit(from: number, reason: string) {
    tokens.push({ kind: "error", from, to: text.length })
    diagnostics.unshift(issue(doc, { from, to: Math.min(text.length,from+1) }, "LIMIT", reason,
      "Reduce document size or nesting."))
    return doc
  }
  if (tooLarge(text)) return limit(0, "Document exceeds 1 MiB of UTF-8")
  for (const m of text.matchAll(/\r\n?|\n/g)) doc.lines.push(m.index! + m[0].length)
  const surrogate = /[\uD800-\uDFFF]/u.exec(text)
  if (surrogate) report({from:surrogate.index,to:surrogate.index+1}, "UNICODE", "Unpaired surrogate", "Use valid Unicode.")
  if(!plan) return scriptDocument(doc)
  function unclosed(to: number) {
    const form = stack.pop()!
    form.to = to
    report({ from: form.from, to: form.from + 1 }, "DELIMITER", "Unclosed " + form.kind,
      "Insert " + closes[opens.indexOf(text[form.from])] + " after its last item.")
  }
  for (let i = 0; i < text.length;) {
    const from = i, c = text[i++]
    const items = stack.at(-1)?.items ?? forms
    if (tokens.length >= 250_000) return limit(from,"Too many syntax tokens")
    if (trivia.test(c) || (from === 0 && c === "\uFEFF")) {
      while (i < text.length && trivia.test(text[i])) i++
      tokens.push({kind:"space",from,to:i})
    } else if (c === ";") {
      while (i < text.length && !/[\r\n]/.test(text[i])) i++
      tokens.push({kind:"comment",from,to:i})
    } else if (opens.includes(c)) {
      if (stack.length >= 256) return limit(from,"Syntax exceeds 256 levels")
      const form: Sequence = { kind: c === "(" ? "list" : c === "[" ? "vector" : "map",
        from, to: text.length, items: [], closed: false }
      items.push(form)
      stack.push(form)
      tokens.push({kind:"open",from,to:i})
    } else if (closes.includes(c)) {
      const open = opens[closes.indexOf(c)]
      let match = stack.length - 1
      while (match >= 0 && text[stack[match].from] !== open) match--
      if (match < 0) {
        report({from,to:i},"DELIMITER","Unmatched " + c,"Remove it or insert " + open + ".")
        tokens.push({kind:"error",from,to:i})
        continue
      }
      while (stack.length - 1 > match) unclosed(from)
      const seq = stack.pop()!
      seq.closed = true
      seq.to = i
      tokens.push({kind:"close",from,to:i})
    } else {
      if (c === '"') {
        while (i < text.length && !/[\n\r]/.test(text[i])) {
          const ch = text[i++]
          if (ch === '"') break
          if (ch === "\\" && i < text.length && !/[\r\n]/.test(text[i])) i++
        }
      } else while (i < text.length && !separator.test(text[i])) i++
      const token = atom(text.slice(from,i),from,i)
      if (token) {
        tokens.push(token)
        items.push(token)
      } else {
        tokens.push({kind:"error",from,to:i})
        report({from,to:i}, "TOKEN", "Invalid literal, name or path",
          "Use JSON literals, simple names or dotted fields with unsigned indices.")
      }
    }
  }
  while (stack.length) unclosed(text.length)
  if (forms.length > 1) report(forms[1],"DOCUMENT","Extra top-level form","Keep one view or library per file.")
  if (!forms.length && !diagnostics.length)
    report({from:0,to:0},"DOCUMENT","Empty document","Add a view or library.")
  return doc
}

export function printReorg(doc: Document): string {
  return doc.tokens.map(t => doc.text.slice(t.from,t.to)).join("")
}
