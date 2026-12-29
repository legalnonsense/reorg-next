import {launch} from '../dist/workspace/cli.js'
import {sample} from './samples.mjs'

await launch(await sample(process.argv[2]??'studio'))
