#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { dirname, matchesGlob, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseDocument } from './dist/index.js'
import {studioFiles} from './examples/samples.mjs'
import { Worker } from 'node:worker_threads'
import { readOrg, orgLibraryInputs } from './dist/org/index.js'

const read = path => new TextDecoder('utf-8', {fatal:true, ignoreBOM:true}).decode(readFileSync(path))
const studio = new URL('./examples/workspace/', import.meta.url)
const cases = new URL('./examples/proposed/cases/',import.meta.url)
const libraries = {'studio-tools':{text:read(new URL('./examples/proposed/studio-tools.reorg',import.meta.url)),revision:'1'},
  org:{text:read(new URL('./libraries/org.reorg',import.meta.url)),revision:'1'}}
// Headless examples can select only the synthetic Org files in their batch.
// Resolve against the template location without searching the filesystem.
function selectFixtures(template,groups,inputs) {
  const paths=new Map(Object.entries(inputs).map(([alias,{file}])=>[file,alias]))
  function match({adapter,pattern}) {
    const target=resolve(dirname(template),pattern)
    const matches=[...paths.keys()].filter(file=>adapter==='org' &&
      (file===target || dirname(file)===target || matchesGlob(file,target)))
    if(!matches.length)throw Error('No authorized demo file matches '+pattern)
    return matches.sort().map(file=>paths.get(file))
  }
  return groups.map(group=>[...new Set(group.flatMap(match))])
}

async function demoSnapshots(output,source,template,groups=[]) {
  if (source==='--cases') {
    const expected=parseDocument(read(new URL('expected.json',cases)))
    const settings=parseDocument(read(new URL(expected.settings,cases)))
    const request=Object.fromEntries(expected.files.map(([alias,file])=>
      [alias,{file:fileURLToPath(new URL(file,cases)),settings}]))
    const batch=await readOrg(request,{emacs:process.env.EMACS})
    for (const issue of batch.warnings) output.error(JSON.stringify(issue))
    return {...orgLibraryInputs(batch,Object.fromEntries(expected.files),expected.today),today:expected.today,params:expected.params,
      fileGroups:selectFixtures(template,groups,request)}
  }
  if (source!=='--studio') return {snapshots:parseDocument(read(source))}
  const files = studioFiles()
  const inputs = Object.fromEntries(Object.entries(files).map(([alias,{file,settings}]) =>
    [alias,{file:fileURLToPath(new URL(file,studio)),settings}]))
  const batch = await readOrg(inputs,{emacs:process.env.EMACS})
  for (const warning of batch.warnings) output.error(JSON.stringify(warning))
  return {...orgLibraryInputs(batch,Object.fromEntries(Object.entries(files).map(([alias,v])=>[alias,v.file]))),
    fileGroups:selectFixtures(template,groups,inputs)}
}

export async function render(text,load,timeoutMs=15000) {
  const worker=new Worker(new URL('./language-worker.mjs',import.meta.url),{
    workerData:{text,libraries},resourceLimits:{maxOldGenerationSizeMb:768}
  })
  let timer
  try {
    return await new Promise((resolve,reject)=>{
      const start=()=>setTimeout(()=>reject(new Error('Language worker timeout')),timeoutMs)
      timer=start()
      worker.once('error',reject)
      worker.once('exit',code=>reject(new Error('Language worker exited '+code)))
      worker.on('message',async result=>{
        clearTimeout(timer)
        if (result.failure) reject(Object.assign(new Error(result.failure),{diagnostic:result.diagnostic}))
        else if (result.ready) {
          try {
            const batch=await load(result.fileGroups)
            timer=start()
            worker.postMessage(batch)
          } catch(e) { reject(e) }
        } else resolve(result)
      })
    })
  } finally {
    clearTimeout(timer)
    await worker.terminate()
  }
}

export async function main(args, output=console) {
  if (args.length !== 2) {
    output.error('Usage: node language-demo.mjs sources.json|--studio|--cases template.reorg')
    return 2
  }
  const [source, file] = args
  try {
    const {logs,errors}=await render(read(file),groups=>demoSnapshots(output,source,file,groups))
    for (const message of errors) output.error(message)
    for (const line of logs) output.log(line)
    return 0
  } catch (error) {
    const d = error.diagnostic
    if (d?.line) output.error((d.module??file)+':'+d.line+':'+d.column+' '+d.code+' '+d.message+' '+d.suggestion)
    else output.error(d ? JSON.stringify(d) : String(error))
    return 1
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2))
