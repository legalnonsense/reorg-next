#!/usr/bin/env node
import { readFileSync } from 'node:fs'
import { parseDocument, project, ProjectionError } from './dist/index.js'

export function outline(nodes, output, debugTotals = true) {
  for (const node of nodes) {
    const indent = '  '.repeat(node.depth - 1)
    if (node.kind === 'leaf') {
      output.log(indent + '• ' + node.text)
      continue
    }
    const totals = Object.entries(debugTotals ? node.summary : {}).map(([name, n]) => name + '=' + n).join('  ')
    if (node.show) output.log(indent + node.label + (totals ? '  ' + totals : ''))
    else if (totals) output.log(indent + '[' + node.node + '] ' + totals)
    outline(node.children, output, debugTotals)
  }
}

export function main(args, output = console) {
  if (args.length !== 2) {
    output.error('Usage: node demo.mjs sources.json template.json')
    return 2
  }
  try {
    const [sources, template] = args.map(file => parseDocument(readFileSync(file, 'utf8')))
    const result = project(sources, template)
    for (const warning of result.warnings) output.error(JSON.stringify(warning))
    outline(result.tree, output)
    return 0
  } catch (error) {
    output.error(error instanceof ProjectionError ? JSON.stringify(error.diagnostic) : String(error))
    return 1
  }
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2))
