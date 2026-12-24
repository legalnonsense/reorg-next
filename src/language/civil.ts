import { blame, type Budget } from "./runtime.js"
import type { Value } from "../model.js"

const months="January February March April May June July August September October November December".split(" ")
const weekdays="Sunday Monday Tuesday Wednesday Thursday Friday Saturday".split(" ")
const pad=(n:number)=>String(n).padStart(2,"0")

// UTC is a proleptic Gregorian coordinate system here. No local date, zone,
// system clock or locale-dependent formatter participates in evaluation.
export function civil(b:Budget, op:string, args:Value[]):Value {
  const [first,second]=args
  const bad=():never=>blame(b.at,"DATE","Invalid civil value or directive for "+op)
  function date(value:Value|undefined) {
    if (typeof value!=="string" || !/^\d{4}-\d\d-\d\d$/.test(value) || value.startsWith("0000")) return bad()
    const d=new Date(value+"T00:00:00Z")
    if (!Number.isFinite(+d) || iso(d)!==value) bad()
    return d
  }
  function iso(d:Date) {
    if (!(d.getUTCFullYear()>=1 && d.getUTCFullYear()<=9999)) return bad()
    return d.toISOString().slice(0,10)
  }
  function integer(n:Value):number {
    return typeof n==="number" && Number.isSafeInteger(n) ? n : bad()
  }
  function format(directives: Record<string,string>) {
    if (typeof second!=="string") return bad()
    let s=""
    for (let i=0;i<second.length;i++) {
      if (second[i]!=="%") s+=second[i]
      else {
        let k=second[++i]
        if (k==="-") k+=second[++i]
        s+=k==="%" ? "%" : directives[k] ?? bad()
      }
      b.preflight(s.length)
    }
    return s
  }
  if (op==="today") return iso(date(b.options.today))
  if (op==="month-name") return months[integer(first)-1] ?? bad()
  if (["time","minutes-of-day","time-plus","format-time"].includes(op)) {
    if (typeof first!=="string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(first)) return bad()
    const [h,m]=first.split(":").map(Number)
    if (op==="time") return first
    if (op==="format-time") return format({H:pad(h),M:pad(m),"-l":String(h%12||12),p:h<12?"AM":"PM"})
    if (op==="minutes-of-day") return h*60+m
    const total=h*60+m+integer(second)
    if (!Number.isSafeInteger(total)) return bad()
    const minutes=(total%1440+1440)%1440
    b.allocate(2)
    return Object.freeze({time:pad(Math.floor(minutes/60))+":"+pad(minutes%60),offset:Math.floor(total/1440)})
  }
  const d=date(first), y=d.getUTCFullYear(), m=d.getUTCMonth(), n=d.getUTCDate(), w=d.getUTCDay()
  switch (op) {
    case "date": return first
    case "year": return y
    case "month": return m+1
    case "day": return n
    case "weekday": return w||7
    case "days-between": return (+d-+date(second))/86400000
    case "add-days": d.setUTCDate(n+integer(second)); return iso(d)
    case "add-months":
      d.setUTCMonth(m+integer(second)+1,0)
      d.setUTCDate(Math.min(d.getUTCDate(),n))
      return iso(d)
    case "date-label": return weekdays[w]+", "+n+" "+months[m]+" "+iso(d).slice(0,4)
    case "format-date": return format({Y:iso(d).slice(0,4),m:pad(m+1),d:pad(n),e:String(n).padStart(2),
      A:weekdays[w],a:weekdays[w].slice(0,3),B:months[m],b:months[m].slice(0,3)})
    default: return bad()
  }
}
