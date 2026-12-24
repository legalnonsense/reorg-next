#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { project, parseDocument } from './dist/index.js'
import { readOrg } from './dist/org/index.js'
import { outline } from './demo.mjs'

const read = file => parseDocument(readFileSync(file, 'utf8'))
const functions = {
  'include@1': {
    args: ['string'], returns: 'boolean', description: 'Active or planned',
    run: kind => ['active','range','scheduled','deadline'].includes(kind)
  }
}

export async function main(args, output = console) {
  try {
    const templates = [], files = new Map()
    let settings
    for (const arg of args) {
      const i = arg.indexOf('=')
      if (arg.startsWith('--settings=')) settings = read(arg.slice(i+1))
      else if (i < 0) templates.push(read(arg))
      else {
        const name = arg.slice(0,i)
        if (files.has(name)) throw new Error('Duplicate source alias ' + name)
        files.set(name, arg.slice(i+1))
      }
    }
    if (!templates.length || !files.size) {
      output.error('Usage: node org-demo.mjs [--settings=settings.json] template.json [...] alias=file.org [...]')
      return 2
    }
    const request = Object.fromEntries(Array.from(files, ([alias,file]) => [alias,{file,settings}]))
    const result = await readOrg(request, {emacs:process.env.EMACS})
    for (const issue of result.warnings) output.error(JSON.stringify(issue))
    for (const t of templates) {
      const view = project(result.snapshots, t, {functions})
      if (templates.length > 1) output.log('[' + t.id + ']')
      for (const warning of view.warnings) output.error(JSON.stringify(warning))
      outline(view.tree, output)
    }
    return 0
  } catch (error) {
    output.error(error.diagnostic ? JSON.stringify(error.diagnostic) : String(error))
    return 1
  }
}

if (import.meta.main) process.exitCode = await main(process.argv.slice(2))
