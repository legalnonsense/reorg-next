import { createHash } from "node:crypto"
import type { Compilation, Form } from "../language/index.js"

// The compiler numbers repeated names across the entire document. For UI
// restoration match sites within their own sibling list instead. Never
// silently transfer a selection between two indistinguishable branches.
export function restorationSites(program:Compilation) {
  type Node=Compilation["template"]["root"]
  const sites=new Map<string,string>()
  const forms=new Map<number,Form>()
  const digest=(v:unknown)=>createHash("sha256").update(JSON.stringify(v)).digest("base64url")
  const revision=digest(program.document.text)
  function index(f:Form) {
    if ("items" in f) {
      forms.set(f.from,f)
      f.items.forEach(index)
    }
  }
  program.document.forms.forEach(index)
  function canonical(f:Form):unknown {
    return [f.kind,"items" in f?f.items.map(canonical):f.value]
  }
  function name(node:Node) {
    const stem=node.id.replace(/\$\d+$/,"")
    if(stem!=="$scope") return stem
    const form=forms.get(program.sites.get(node.id)!.from)!
    if(form.kind!=="list") return stem
    // Ignore children and presentation. Changes to an anonymous selection
    // rule have no declared name to establish continuity.
    const local=form.items.filter(f=>f.kind==="list" && f.items[0]?.kind==="symbol" &&
      ["from","append","where","expand","compute"].includes(f.items[0].value))
    return stem+digest(local.map(canonical))
  }
  function walk(nodes:Node[],parent:string) {
    const names=nodes.map(name)
    const counts=new Map<string,number>()
    for(const key of names) counts.set(key,(counts.get(key)??0)+1)
    nodes.forEach((node,i)=>{
      const key=names[i]
      const id=digest([parent,key,counts.get(key)===1?null:[revision,i]])
      sites.set(node.id,id)
      if(node.children) walk(node.children,id)
    })
  }
  walk([program.template.root],program.template.id)
  return sites
}
