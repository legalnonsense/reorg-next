// Unit tests for the internal form representation, including malformed
// plans the JavaScript front end can never emit. No file input here.
import {readPlan} from '../../dist/language/reader.js'
import {compileReorg,projectReorg} from '../../dist/language/index.js'

export function compilePlan(plan,options){
  return compileReorg(readPlan(plan),options)
}
export function projectPlan(data,plan,options){
  return projectReorg(data,typeof plan==="string"?compilePlan(plan,options):plan,options)
}
