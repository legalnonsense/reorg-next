#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parseDocument } from './dist/index.js'
import { compileReorg, projectReorg } from './dist/language/index.js'
import { readOrg } from './dist/org/index.js'
import { outline } from './demo.mjs'

const read = path => new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(readFileSync(path))
const studio = new URL('./examples/workspace/', import.meta.url)
async function demoSnapshots(output) {
  const manifest = parseDocument(read(new URL('workspace.json', studio)))
  const inputs = Object.fromEntries(Object.entries(manifest.org).map(([alias,{file,settings}]) =>
    [alias,{file:fileURLToPath(new URL(file,studio)),settings}]))
  const {snapshots,warnings} = await readOrg(inputs,{emacs:process.env.EMACS})
  for (const warning of warnings) output.error(JSON.stringify(warning))
  return snapshots
}

export async function main(args, output=console) {
  if (args.length !== 2) {
    output.error('Usage: node language-demo.mjs sources.json|--studio template.reorg')
    return 2
  }
  const [source, file] = args
  try {
    const program = compileReorg(read(file))
    const inputs = source === '--studio' ? await demoSnapshots(output) : parseDocument(read(source))
    const {tree,warnings} = projectReorg(inputs,program)
    for (const warning of warnings) output.error(JSON.stringify(warning))
    outline(tree,output)
    return 0
  } catch (error) {
    const d = error.diagnostic
    if (d?.line) output.error(file+':'+d.line+':'+d.column+' '+d.code+' '+d.message+' '+d.suggestion)
    else output.error(d ? JSON.stringify(d) : String(error))
    return 1
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2))
