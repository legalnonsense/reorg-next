import assert from 'node:assert/strict'
import {project} from '../../dist/index.js'
import {compileReorg,projectReorg} from '../../dist/language/index.js'
import {snapshot,record,freeze} from '../helpers.mjs'

const programs=[
  ['direct','view bench { from ["s"] format .title }',
    {id:'$scope',format:['get','r','title']}],
  ['grouped',`view bench { function display(r) { return concat(upper(r.status), " ", r.title) }
    from ["s"] group .status as states sort groups ascending sort .title format display(record) }`,
    {id:'states',group:{by:['get','r','status'],sort:[[['get','g','states','key'],'asc']]},
      sort:[[['get','r','title'],'asc']],format:['call','concat@1',['call','upper@1',['get','r','status']],' ',['get','r','title']]}]
]
const median=a=>a.sort((x,y)=>x-y)[Math.floor(a.length/2)]
console.log(process.version,process.platform,process.arch,'milliseconds, median of 11 after 4 warmups')
for(const [name,text,root] of programs) {
  const native=compileReorg(text)
  const json=freeze({version:1,id:'v-bench',from:['s'],root})
  for(const n of [100,1000,10000]) {
    const inputs=freeze({s:snapshot(Array.from({length:n},(_,i)=>record(i,{
      title:'Heading '+(n-i),status:['open','waiting','closed'][i%3]})))})
    const run=[()=>project(inputs,json),()=>projectReorg(inputs,native)]
    assert.deepEqual(run[1](),run[0]())
    const times=[[],[]]
    for(let i=0;i<15;i++) for(const k of i%2?[0,1]:[1,0]) {
      const start=performance.now()
      run[k]()
      if (i>=4) times[k].push(performance.now()-start)
    }
    const [v1,language]=times.map(median)
    console.log(name,n,v1.toFixed(3),language.toFixed(3),(language/v1).toFixed(2)+'x')
  }
}
