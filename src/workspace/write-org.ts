import {spawnSync} from "node:child_process"
import {createHash} from "node:crypto"
import {fileURLToPath} from "node:url"
import type {Replacement} from "../org/index.js"
import {Problem,requireInput,type Inputs} from "./config.js"

export function writable(inputs:Inputs,alias:string) {
  const target=inputs.org.find(x=>x.alias===alias && x.editable)
  requireInput(target,"This file is not authorized for editing.")
  return target
}

// Keep the short commit synchronous. A cancellation, new session or new source
// generation cannot interleave the last capability check and the exchanges.
export function writeOrg(inputs:Inputs,changes:Replacement[]) {
  const paths=new Set<string>()
  const request=changes.map(({alias,before,after})=>{
    const file=writable(inputs,alias).file
    requireInput(file.path===file.canonical && !paths.has(file.canonical),"Ambiguous Org target")
    paths.add(file.canonical)
    return {path:file.canonical,expected:createHash("sha256").update(before).digest("hex"),
      after:Buffer.from(after).toString("base64")}
  })
  requireInput(request.length===1 || request.length===2)
  const helper=fileURLToPath(new URL("../../src/workspace/replace-org.py",import.meta.url))
  const result=spawnSync("/usr/bin/python3",["-I","-S",helper],{
    input:JSON.stringify(request)+"\n",encoding:"utf8",env:{LANG:"C.UTF-8"},maxBuffer:4096
  })
  if(result.error && "code" in result.error && result.error.code==="ENOENT") throw new Problem("Cannot start the Linux atomic writer. Check /usr/bin/python3.")
  switch(result.stdout?.trim()) {
    case "saved": return
    case "failed": throw new Problem("Write failed. Check permissions and filesystem support for atomic exchange.")
    case "conflict": throw new Problem("Conflict. A file changed or is locked. Reload sources and review your draft.")
    default: throw new Problem("Write outcome uncertain. Review both files and any .reorg- recovery files before reloading.")
  }
}
