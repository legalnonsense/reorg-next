import type {Expression} from "acorn"
import {parseJS,problem,skipTrivia,type JS} from "./javascript.js"

// Adjacent expressions form a single cell. Only top-level commas separate
// cells. Acorn consumes any delimiters inside a JavaScript expression first.
const clauses=new Set(["from","append","sources","use","style","function","field","param","state","command","navigate",
  "let","const","expand","group","section","branch","scope","resetSort","drill","bind","bindHeading","prefer","observe","measure","where","sort","order","format","heading","keepEmpty","hide"])
const inlineStyles=new Map([
  ["bold",":weight bold"],["italic",":italic true"],["underline",":underline true"],["strike",":strike true"],
  ["blue",":tone accent"],["red",":tone danger"],["gray",":tone subdued"],["green",":tone success"]
])
const flexible="(flex 1 1)"
const rich=/^\((line|lines|span|row|action)\b/

// Keep explicit arrays, column(), and inline presentation expressions working.
export function displayExpression(n:Expression,js:JS) {
  if(n.type==="ArrayExpression"){
    const cells=n.elements.map(v=>{
      if(!v || v.type==="SpreadElement")problem(n.start,"Expected columns")
      const x=js.expr(v)
      return x.startsWith("(cell ")?x:"(cell "+flexible+" left wrap (js-display "+x+"))"
    })
    return "(row "+cells.join(" ")+")"
  }
  const s=js.expr(n)
  return rich.test(s) || s.startsWith("(if ") && /\((line|lines|span|row|action)\b/.test(s)?s:"(js-display "+s+")"
}

export function readFormat(text:string,start:number,js:JS,named:Set<string>) {
  const cells:string[]=[]
  let i=start
  const word=/[A-Za-z_]\w*/y
  const peek=(at:number)=>{
    word.lastIndex=at
    return word.exec(text)?.[0]??""
  }
  function piece(){
    const {ast,end}=parseJS(text,i,js.opts)
    i=end
    return displayExpression(ast,js)
  }
  for(;;){
    const parts=[piece()]
    let width="",align="",overflow="",style="",condition=""
    const pairs:string[]=[]
    for(;;){
      const pos=skipTrivia(text,i)
      const token=peek(pos)
      if(!text[pos] || ",};".includes(text[pos]) || clauses.has(token))break
      if(text[pos]===":"){
        if(width)problem(pos,"Only one width per column")
        const at=skipTrivia(text,pos+1)
        const digits=/\d+\b/y
        digits.lastIndex=at
        const value=digits.exec(text)?.[0]
        if(!value || text[digits.lastIndex]==="." || +value<1 || +value>262144)
          problem(at,"Expected a column width between 1 and 262144")
        width=String(+value)
        i=digits.lastIndex
        continue
      }
      if(pos===i)problem(pos,"Separate format values with whitespace or a comma")
      i=pos+token.length
      if(["left","center","right"].includes(token)){
        if(align)problem(pos,"Only one alignment per column")
        align=token
      }else if(["wrap","clip","ellipsis"].includes(token)){
        if(overflow)problem(pos,"Only one overflow rule per column")
        overflow=token
      }else if(token==="when"){
        if(!style && !pairs.length)problem(pos,"Use when after a style")
        const test=parseJS(text,skipTrivia(text,i))
        condition="(js-truth "+js.expr(test.ast)+")"
        i=test.end
        break
      }else if(named.has(token)){
        if(style)problem(pos,"Only one named style per column")
        style=token
      }else if(inlineStyles.has(token)){
        pairs.push(inlineStyles.get(token)!)
      }else{
        if(width || align || overflow || style || pairs.length)
          problem(pos,"Expected a format modifier, a comma or the next clause")
        i=pos
        parts.push(piece())
      }
    }
    // Keep text as text for plain rows. Inline actions and spans retain
    // their own presentation and command identity.
    const inline=parts.length>1 && parts.some(p=>!p.startsWith("(js-display "))
    let content=parts.length===1?parts[0]:inline?parts.join(" "):
      "(concat "+parts.map(p=>'(coalesce '+p+' "")').join(" ")+")"
    function styled(name:string){
      const selected=condition?"(if "+condition+" "+name+" normal)":name
      return "(span "+selected+" "+content+")"
    }
    if(pairs.length)content=styled(js.opts.style!(pairs.join(" ")))
    if(style)content=styled(style)
    const next=skipTrivia(text,i)
    if(!cells.length && text[next]!=="," && !width && !align && !overflow){
      if(inline && !style && !pairs.length)content="(line "+content+")"
      return {code:content,end:i}
    }
    cells.push("(cell "+(width||flexible)+" "+(align||"left")+" "+(overflow||"wrap")+" "+content+")")
    if(text[next]!==",")return {code:"(row "+cells.join(" ")+")",end:i}
    i=skipTrivia(text,next+1)
    if(!text[i] || ",};".includes(text[i]) || clauses.has(peek(i)))problem(i,"Expected a column after the comma")
  }
}
