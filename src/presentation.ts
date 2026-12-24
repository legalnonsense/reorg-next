/** Portable display data. All strings are literal text, including action labels. */
export const tones = ["default","subdued","accent","warning","danger","success"] as const
type Tone = typeof tones[number]
export type Style = {
  tone?: Tone, background?: Tone, weight?: "normal" | "bold", scale?: number,
  italic?: boolean, underline?: boolean, strike?: boolean, border?: boolean
}
export type Inline = string | { kind:"span", style:Style, children:Inline[] } |
  { kind:"action", command:string, label:string }
export type Flex = { kind:"flex", weight:number, minimum:number }
export type Cell = {
  kind:"cell", width:number | Flex, align:"left" | "center" | "right",
  overflow:"clip" | "ellipsis" | "wrap", children:Inline[]
}
export type Presentation = Inline | { kind:"line", children:Inline[] } |
  { kind:"row", children:Cell[] } | { kind:"lines", children:Presentation[] }
export type Display = { text:string, presentation?:Presentation }
export type Run = { text:string, style:Style, command?:string }

/** Logical reading order, independent of viewport. Inner declarations override
 * individual attributes, including explicit false, normal weight and scale. */
export function* runs(value:Presentation | Cell, style:Style={}): Generator<Run> {
  if (typeof value==="string") { yield {text:value,style}; return }
  if (value.kind==="action") { yield {text:value.label,style,command:value.command}; return }
  if (value.kind==="span") style={...style,...value.style}
  const gap=value.kind==="lines" ? "\n" : value.kind==="row" ? " " : ""
  for (let i=0;i<value.children.length;i++) {
    if (i && gap) yield {text:gap,style}
    yield* runs(value.children[i],style)
  }
}
export function plainText(value:Presentation | Cell) {
  return Array.from(runs(value),r=>r.text).join("")
}

const segmenter=new Intl.Segmenter("und",{granularity:"grapheme"})
export function* graphemes(s:string) {
  for (const part of segmenter.segment(s)) yield part.segment
}

// Deterministic headless preview. One extended grapheme per column. Keep the
// original tree for consumers that measure physical glyph advances.
const maxUnits=262144
function fit(cell:Cell,width:number,maxLines:number) {
  const lines:string[]=[]
  for (const line of plainText(cell).split(/\r\n?|\n/u)) {
    if (lines.length>=maxLines) throw new RangeError("Layout too large")
    const chars=Array.from(graphemes(line))
    if (cell.overflow==="wrap" && width) {
      if (lines.length+Math.ceil(chars.length/width)>maxLines) throw new RangeError("Layout too large")
      for (let i=0;i+width<chars.length;i+=width) lines.push(chars.slice(i,i+width).join(""))
      if (chars.length) chars.splice(0,Math.floor((chars.length-1)/width)*width)
    } else if (chars.length>width) {
      chars.length=width
      if (width && cell.overflow==="ellipsis") chars[width-1]="…"
    }
    const pad=width-chars.length
    const left=cell.align==="right" ? pad : cell.align==="center" ? Math.floor(pad/2) : 0
    lines.push(" ".repeat(left)+chars.join("")+" ".repeat(pad-left))
  }
  return lines
}

export function layout(value:Presentation, available:number):string[] {
  if (!Number.isSafeInteger(available) || available<0 || available>maxUnits) throw new RangeError("Invalid width")
  let remaining=maxUnits
  const reserve=(n:number)=>{
    if ((remaining-=n)<0) throw new RangeError("Layout too large")
  }
  function block(v:Presentation):string[] {
    if (typeof v==="string" || v.kind!=="row" && v.kind!=="lines") {
      const text=plainText(v)
      reserve(Math.max(1,text.length))
      return text.split(/\r\n?|\n/u)
    }
    if (v.kind==="lines") return v.children.flatMap(block)
    const cells=v.children
    let weight=0, minimum=Math.max(0,cells.length-1)
    const widths=cells.map(({width})=>{
      if (typeof width==="number") { minimum+=width; return width }
      minimum+=width.minimum
      weight+=width.weight
      return width.minimum
    })
    const spare=Math.max(0,available-minimum)
    let residual=spare
    cells.forEach(({width},i)=>{
      if (typeof width!=="number") {
        const share=Math.floor(spare*width.weight/weight)
        widths[i]+=share
        residual-=share
      }
    })
    // Reject a wide, tall row before constructing any padded strings.
    const total=Math.max(1,minimum+(weight?spare:0))
    const maxLines=Math.floor(remaining/total)
    let height=1
    const columns=cells.map((cell,i)=>{
      if (typeof cell.width!=="number" && residual>0) { widths[i]++; residual-- }
      const lines=fit(cell,widths[i],maxLines)
      height=Math.max(lines.length,height)
      return lines
    })
    reserve(height*total)
    return Array.from({length:height},(_,i)=>columns.map((lines,j)=>lines[i]??" ".repeat(widths[j])).join(" "))
  }
  return block(value)
}
