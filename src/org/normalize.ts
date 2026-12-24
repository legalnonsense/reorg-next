import type { Fields, Json, Origin, Snapshot } from "../index.js"
import { check, digest, fail, list, map, str } from "./wire.js"
import type { Input, Issue, Span } from "./wire.js"

type Path = Origin["path"]
type Budget = { remaining: number }
type Located = Origin & { spans: Span[] }
type Row = { id: string, fields: Fields, origins: Located[] }

// All offsets beyond this boundary address the original bytes, including
// BOM and CRLF. An owner can be an ancestor outside the current entry.
class Locations {
  readonly byPath = new Map<string, Located>()
  constructor(readonly source: Input, raw: Json, owners: Row[]) {
    for (const item of list(raw)) {
      const wire = map(item)
      const path = list(wire.path).map(k => {
        check(typeof k === "string" || typeof k === "number" && Number.isSafeInteger(k) && k >= 0, "Bad field path")
        return k
      })
      const spans = list(wire.ranges).map(source.span)
      const origin: Located = { path, spans }
      if (wire.derived !== undefined) {
        check(typeof wire.derived === "boolean", "Bad derived flag")
        origin.derived = wire.derived
      }
      if (wire.locator !== undefined) {
        const locator = map(wire.locator)
        if (locator.owners !== undefined) {
          const refs = list(locator.owners)
          check(refs.length === spans.length, "Incomplete ownership")
          locator.owners = refs.map(i => {
            if (i === "file") return i
            check(typeof i === "number" && Number.isInteger(i) && owners[i], "Invalid origin owner")
            return owners[i].id
          })
        }
        origin.locator = locator
      }
      this.add(origin)
    }
  }
  add(origin: Located) {
    const k = JSON.stringify(origin.path)
    check(!this.byPath.has(k), "Duplicate field origin")
    this.byPath.set(k, origin)
  }
  get(path: Path): Located {
    const origin = this.byPath.get(JSON.stringify(path))
    check(origin, "Missing origin for " + JSON.stringify(path))
    return origin
  }
  one(path: Path): Span {
    const spans = this.get(path).spans
    check(spans.length === 1, "Expected a single span")
    return spans[0]
  }
  verify(fields: Fields) {
    for (const {path,spans,derived} of this.byPath.values()) {
      let v: Json = fields
      for (const key of path) {
        check(v && typeof v === "object" && Array.isArray(v) === (typeof key === "number") &&
          Object.hasOwn(v,key), "Invalid field origin")
        v = (v as Fields)[key]
      }
      if (typeof v !== "string" || derived) continue
      const raw = spans.map(this.source.slice)
      const last = path.at(-1)
      if (last === "todoType" || last === "parentId") continue
      if (last === "priority" || last === "effectivePriority") {
        check(raw[0] === "[#" + v + "]", "Mismatched priority")
      } else if (last === "time" || last === "endTime") {
        check(raw[0].padStart(5,"0") === v, "Mismatched time")
      } else if (path.includes("properties") || path.includes("localProperties") || path.includes("inheritedProperties")) {
        check(raw.map(s => s.trim()).join(" ") === v.trim() || raw.join(" ") === v, "Mismatched property")
      } else check(raw.join("") === v, "Mismatched source slice at " + JSON.stringify(path))
    }
    return [...this.byPath.values()]
  }
}

const dayMs = 86_400_000
function dayNumber(s: string) {
  if (!/^\d{4}-\d\d-\d\d$/.test(s)) return NaN
  const n = Date.parse(s + "T00:00:00Z")
  return Number.isFinite(n) && new Date(n).toISOString().slice(0,10) === s ? n / dayMs : NaN
}
function minute(time: string) {
  return Number(time.slice(0,2)) * 60 + Number(time.slice(3))
}
function clock(event: Fields, tokens: Fields[], days: number[], path: Path, origins: Locations,
  warn: (code: string, message: string) => void) {
  const info = map(event.clock)
  str(info.nativeStatus)
  const written = info.durationRaw
  const match = written === undefined ? null : /^(\d+):([0-5]\d)$/.exec(str(written))
  const reported = match ? Number(match[1]) * 60 + Number(match[2]) : NaN
  const pair = tokens.length === 2 && tokens.every(t => typeof t.time === "string")
  const wall = pair ? (days[1] - days[0]) * 1440 + minute(str(tokens[1].time)) - minute(str(tokens[0].time)) : NaN
  const spans = origins.get(path).spans
  if (Number.isSafeInteger(wall)) {
    info.wallMinutes = wall
    origins.add({path:[...path,"clock","wallMinutes"], spans, derived:true})
  }
  const duration = Number.isSafeInteger(reported) ? origins.get([...path,"clock","durationRaw"]).spans : undefined
  if (duration) {
    info.reportedMinutes = reported
    origins.add({path:[...path,"clock","reportedMinutes"], spans:duration, derived:true})
  }
  if (!Number.isSafeInteger(wall) || wall < 0 || (written !== undefined && !duration)) {
    info.basis = "unknown"
    event.minutes = null
    warn(tokens.length === 1 && written === undefined ? "OPEN_CLOCK" : "INVALID_CLOCK", "No usable closed clock duration")
  } else {
    info.basis = duration ? "reported" : "civil"
    event.minutes = duration ? reported : wall
    origins.add({path:[...path,"minutes"], spans:duration ?? spans, derived:true})
    if (!duration) warn("INFERRED_CLOCK", "Inferred civil minutes from endpoints")
    else if (reported !== wall) warn("CLOCK_MISMATCH", "Recorded duration differs from civil minutes")
  }
}

const kinds = ["active","range","history","clock","state","scheduled","deadline","closed","diary","property","keyword"]
function events(fields: Fields, origins: Locations, revision: string, bounds: Span, budget: Budget, warnings: Issue[]) {
  let prior = bounds[0]
  for (const [i,item] of list(fields.events).entries()) {
    const event = map(item), path: Path = ["events",i]
    const tokens = list(event.tokens).map(map), form = str(event.form)
    check(kinds.includes(str(event.kind)) && ["point","pair","timeRange","diary"].includes(form) &&
      tokens.length === (form === "pair" ? 2 : 1), "Invalid event")
    check(["title","body","planning","preamble","property","keyword","drawer"].includes(str(map(event.context).place)), "Invalid context")
    if (event.kind === "state") {
      const state = map(event.state)
      str(state.from)
      str(state.to)
    }
    check(event.minutes === undefined && event.slots === undefined && event.id === undefined, "Unexpected derived fields")
    const origin = origins.get(path)
    const range = origins.one([...path,"raw"])
    check(range[0] >= prior && range[1] <= bounds[1] && range[0] < range[1] &&
      origin.spans.length === tokens.length && event.raw === tokens.map(t => str(t.raw)).join("--"), "Invalid temporal ownership")
    prior = range[1]
    check(origins.source.slice(range) === event.raw, "Event text does not match its source")
    const id = JSON.stringify(["event",revision,...range])
    event.id = origin.objectId = id
    origin.locator = {role:event.kind}
    const warn = (code: string, message: string) => warnings.push({code,message,key:origins.source.key,span:range})
    let cursor = range[0]
    const days = tokens.map((token,j) => {
      const sub = [...path,"tokens",j], target = origins.get(sub)
      const [start,end] = origins.one(sub)
      check(start === cursor && end > start && start === origin.spans[j][0] && end === origin.spans[j][1] &&
        token.active === str(token.raw).startsWith("<") && typeof token.active === "boolean", "Overlapping or invalid token")
      cursor = end + 2
      target.objectId = JSON.stringify(["token",revision,start,end])
      target.locator = {event:id}
      check(origins.source.slice([start,end]) === token.raw, "Token text does not match its source")
      for (const [k,cookie] of list(token.cookies).map(map).entries()) {
        const part = origins.one([...sub,"cookies",k])
        check(start < part[0] && part[1] < end && origins.source.slice(part) === str(cookie.raw), "Invalid cookie position")
        if (cookie.marker !== undefined) {
          check(["+","++",".+","-","--"].includes(str(cookie.marker)) && Number.isSafeInteger(cookie.value) &&
            /^[hdwmy]$/.test(str(cookie.unit)), "Invalid cookie")
          if (cookie.maximum !== undefined) {
            const max = map(cookie.maximum)
            check(Number.isSafeInteger(max.value) && /^[hdwmy]$/.test(str(max.unit)), "Invalid maximum interval")
          }
        }
      }
      if (form === "diary") return NaN
      const day = dayNumber(str(token.day))
      for (const k of ["day","time","endTime"]) {
        if (token[k] === undefined) continue
        const p = [...sub,k]
        const part = origins.one(p)
        check(start < part[0] && part[1] < end, "Component outside token")
        if (k === "day" ? !Number.isFinite(day) : !/^([01]\d|2[0-3]):[0-5]\d$/.test(str(token[k]))) {
          warn("INVALID_DATE", "Invalid civil date or time")
          delete token[k]
          origins.byPath.delete(JSON.stringify(p))
        }
      }
      if (token.endTime && token.time && token.endTime < token.time) warn("BACKWARDS_TIME", "Backwards inline range")
      return day
    })
    check(cursor - 2 === range[1], "Incomplete event range")
    const isClock = event.kind === "clock"
    if (isClock) clock(event,tokens,days,path,origins,warn)
    if (form === "diary") warn("DIARY", "Diary expression retained without evaluation")
    // UTC is only an integer Gregorian day scale. No timezone or current
    // date enters a snapshot, and clock intervals never multiply rows.
    const last = isClock ? days[0] : days.at(-1)!
    if (last < days[0]) warn("BACKWARDS_DATE", "Backwards date pair")
    const count = last >= days[0] ? last - days[0] + 1 : 0
    if (count > budget.remaining) fail("SLOT_LIMIT", "Calendar slot limit exceeded", origins.source.key,range)
    budget.remaining -= count
    const slots: Fields[] = []
    for (let j = 0; j < count; j++) {
      const endpoint = j === 0 ? 0 : j === count - 1 ? 1 : undefined
      const slot: Fields = { day:new Date((days[0]+j)*dayMs).toISOString().slice(0,10) }
      const p = [...path,"slots",j]
      const spans = endpoint === undefined ? origin.spans : [origin.spans[endpoint]]
      const target: Located = {path:p, spans, objectId:JSON.stringify(["slot",id,j]), locator:{event:id}}
      if (endpoint === undefined) target.derived = true
      origins.add(target)
      if (endpoint === undefined) origins.add({path:[...p,"day"],spans,derived:true,locator:{event:id}})
      else {
        const t = tokens[endpoint]
        if (t.time) slot.time = t.time
        for (const key of Object.keys(slot))
          origins.add({...origins.get([...path,"tokens",endpoint,key]), path:[...p,key]})
      }
      slots.push(slot)
    }
    event.slots = slots
  }
}

function validateFields(f: Fields) {
  for (const key of ["title","headingLine","sectionText","body","effectivePriority"]) str(f[key])
  for (const key of ["todo","priority","orgId"]) if (Object.hasOwn(f,key)) str(f[key])
  check(f.todo === undefined ? f.todoType === undefined : ["todo","done"].includes(str(f.todoType)), "Invalid TODO classification")
  check(typeof f.archived === "boolean" && typeof f.commented === "boolean", "Missing heading flags")
  list(f.localTags).forEach(str)
  list(f.tags).forEach(str)
  for (const key of ["localProperties","inheritedProperties","properties"]) Object.values(map(f[key])).forEach(str)
  for (const drawer of list(f.drawers).map(map)) { str(drawer.name); str(drawer.raw); str(drawer.content) }
  for (const p of list(f.propertyEntries).map(map)) {
    str(p.name); str(p.rawName); str(p.value)
    check(typeof p.append === "boolean", "Invalid property declaration")
  }
}

export function normalize(input: Input, result: Fields, backend: Fields, budget: Budget, warnings: Issue[]) {
  const {key,hash,settings} = input
  const revision = digest(JSON.stringify([hash,settings,"utf8-lf-v1",backend.emacs,backend.org,backend.reader]))
  const records: Row[] = []
  const stack: { row:Row, level:number, title:Span, subtree:Span }[] = []
  const seen = new Set<string>()
  let end = input.start
  const preamble = map(result.preamble)
  const pre = new Locations(input,preamble.origins,[])
  for (const [order,heading] of list(result.headings).map(map).entries()) {
    const fields = map(heading.fields)
    validateFields(fields)
    check(map(fields.file).key === key, "Inconsistent file key")
    const entry = list(heading.origins).map(map).find(o => list(o.path).length === 0)
    check(entry, "Missing entry origin")
    const bounds = input.span(list(entry.ranges)[0])
    const [start,stop] = bounds
    check((order === 0 || start === end) && stop > start, "Invalid entry bounds")
    const level = fields.level
    check(typeof level === "number" && level === /^\*+/.exec(str(fields.headingLine))?.[0].length, "Invalid level")
    while (stack.length && stack.at(-1)!.level >= level) stack.pop()!.subtree[1] = start
    const parent = stack.at(-1)
    check(heading.parentIndex === (parent?.row.fields.order ?? null), "Invalid heading parent")
    const id = JSON.stringify(fields.orgId ? ["id",fields.orgId] : ["at",revision,start])
    if (seen.has(id)) fail("DUPLICATE_ID","Duplicate local Org ID",key,bounds)
    seen.add(id)
    const row: Row = {id,fields,origins:[]}
    records.push(row)
    const loc = new Locations(input,heading.origins,records)
    const subtree: Span = [start,input.bytes.length]
    loc.get([]).locator = {subtree}
    const line = loc.one(["headingLine"])
    const section = loc.one(["sectionText"])
    const newline = line[1] < stop
    check(line[0] === start && section[1] === stop &&
      section[0] === line[1] + (newline ? input.bytes[line[1]] === 13 ? 2 : 1 : 0) &&
      input.slice(bounds) === fields.headingLine + (newline ? "\n" : "") + fields.sectionText,
      "Inconsistent direct section")
    fields.order = order
    fields.parentId = parent?.row.id ?? null
    fields.outlinePath = stack.map(({row,title},i) => {
      loc.add({path:["outlinePath",i], spans:[title], locator:{owners:[row.id]}})
      return str(row.fields.title)
    })
    events(fields,loc,revision,bounds,budget,warnings)
    row.origins = loc.verify(fields)
    stack.push({row,level,title:loc.one(["title"]),subtree})
    end = stop
  }
  check(!records.length || end === input.bytes.length, "Missing final entry")
  const prefix: Span = [input.start, records[0]?.origins.find(x => !x.path.length)?.spans[0][0] ?? input.bytes.length]
  events(preamble,pre,revision,prefix,budget,warnings)
  const snapshot: Snapshot = {adapter:"org",key,revision,records}
  const properties = map(result.properties)
  const publicProperties:Fields = {}
  for (const k of ["STATUS","CATEGORY"]) if (Object.hasOwn(properties,k)) publicProperties[k]=str(properties[k])
  return {snapshot, publicProperties, preamble:{text:input.slice(prefix),events:preamble.events,origins:pre.verify(preamble)}}
}
