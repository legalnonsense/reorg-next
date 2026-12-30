import {readPlan} from './dist/language/reader.js'
import {readReorg} from './dist/language/index.js'
import {readFileSync,writeFileSync} from 'node:fs'
// One-way, offline migration. Never evaluate the input or load imported modules.
const q=JSON.stringify
const id=n=>n.replace(/-([a-z])/g,(_,c)=>c.toUpperCase()).replace(/\?$/,'Q')
const ref=(s)=>{
 if(s==='missing')return 'undefined'
 if(s.includes('/') && s!=='/'){
  const [lib,f]=s.split('/')
  return id(lib)+(/^[a-zA-Z_]\w*$/.test(f)?'.'+f:'['+q(f)+']')
 }
 return s.split('.').map((n,i)=>!i?id(n):/^\d+$/.test(n)?'['+n+']':/^\w+$/.test(n)?'.'+n:'['+q(n)+']').join('')
}
const op=n=>n?.items?.[0]?.value
const list=n=>n.items.map(expression).join(', ')
function pairs(n,fn){
 const a=[]
 for(let i=0;i<n.length;i+=2)a.push(fn(n[i],n[i+1]))
 return a
}
function statements(n,indent=''){
 if(op(n)==='let')return pairs(n.items[1].items,(k,v)=>indent+'const '+expression(k)+' = '+expression(v)).join('\n')+'\n'+statements(n.items[2],indent)
 return indent+'return '+expression(n)
}
function expression(n){
 if(n.kind==='literal')return q(n.value)
 if(n.kind==='symbol')return ref(n.value)
 if(n.kind==='vector')return '['+list(n)+']'
 if(n.kind==='map')return '{'+pairs(n.items,(k,v)=>expression(k)+': '+expression(v)).join(', ')+'}'
 const [head,...args]=n.items, x=op(n)
 const A=args.map(expression),[a,b,c]=A
 const ops={'=':'===','!=':'!==','and':'&&','or':'||','mod':'%','in?':'in'}
 if(['+','-','/','*','<','>','<=','>=',...Object.keys(ops)].includes(x))return '('+(args.length===1?x+a:A.join(' '+(ops[x]??x)+' '))+')'
 if(x==='if')return '('+a+' ? '+b+' : '+c+')'
 if(x==='not')return '!'+a
 if(x==='fn')return '('+list(args[0])+') => '+(op(args[1])==='let'?'{\n'+statements(args[1],'    ')+'\n  }':b)
 if(x==='let')return '(() => {\n'+statements(n,'    ')+'\n  })()'
 if(x==='at')return a+'['+b+']'
 const alias={'any?':'some','all?':'every','starts?':'startsWith','missing?':'missing','null?':'isNull'}
 return (alias[x]??expression(head))+'('+A.join(', ')+')'
}
// A section used its name as the key even when its label was computed
// or styled. Keep that key separate from the displayed heading.
function groupBlock(items,indent,section){
 const partition=items.find(n=>op(n)==='group')
 const inner=indent+'  '
 let header='group',heading=''
 if(section){
  const [,name,label]=section.items
  const key=q(name.value),caption=expression(label)
  header+=' '+key+' as '+id(name.value)
  if(caption!==key)heading=inner+'heading '+caption
 }else if(partition){
  const [,name,value]=partition.items
  header+=' '+expression(value)+' as '+id(name.value)
 }
 const rules=section && partition?groupBlock(items,inner):body(items.filter(n=>n!==partition),inner)
 const content=[heading,rules].filter(Boolean).join('\n')
 return indent+header+(content?' {\n'+content+'\n'+indent+'}':' {}')
}

function body(items,indent){
 const out=[]
 const add=line=>out.push(indent+line.replaceAll('\n','\n'+indent))
 for(const n of items){
  const [h,...args]=n.items,x=h.value
  const [k,v,t,...rest]=args
  const key=k?.kind==='symbol'?id(k.value):null
  switch(x){
  case 'export':add('export { '+args.map(a=>id(a.value)+(id(a.value)===a.value?'':' as '+q(a.value))).join(', ')+' }');break
  case 'use':add('use '+q(k.value)+' as '+expression(t));break
  case 'prefer':case 'observe':case 'hide':case 'keep-empty':case 'reset-sort':add(id(x)+(k?' '+key:''));break
  case 'section':out.push(groupBlock(args.slice(2),indent,n));break
  case 'branch':out.push(groupBlock(args,indent));break
  case 'style': add('style '+key+' = {'+pairs(args.slice(1),(k,v)=>k.value.slice(1)+': '+q(v.value)).join(', ')+'}');break
  case 'bind':case 'bind-heading':add(id(x)+' '+expression(k)+' '+expression(v));break
  case 'param':case 'state':add(x+' '+key+': '+(op(v)==='Nullable'?expression(v.items[1])+'?':expression(v))+(t?' = '+expression(t):''));break
  case 'command':{
   const guard=op(t)==='when'
   add('command '+key+' '+expression(v)+(guard?' when '+expression(t.items[1]):'')+' { '+args.slice(guard?3:2).map(w=>expression(w.items[1])+' = '+expression(w.items[2])).join('; ')+' }')
   break
  }
  case 'defn':add('function '+key+'('+list(v)+') {\n'+statements(args.at(-1),'  ')+'\n}'+(rest.length?' description '+expression(t):''));break
  case 'field':add('field '+key+(t?': '+t.value:'')+' = '+v.value+(rest[0]?' description '+expression(rest[0]):''));break
  case 'def':case 'measure':case 'expand':add((x==='def'?'const':x)+' '+key+' = '+expression(v));break
  case 'drill':add('drill '+key+' '+expression(v)+' = '+expression(t)+(rest.length?' by '+expression(rest[0]):''));break
  case 'group':throw Error('Conflicting group clauses')
  case 'scope':add('scope '+q(k.value));break
  case 'compute':{
   if(k.items.length===2)add('let '+expression(k.items[0])+' = '+expression(k.items[1]))
   else add('let {\n  '+pairs(k.items,(name,val)=>expression(name)+': '+expression(val)).join(',\n  ')+'\n}')
   break
  }
  case 'order':case 'sort':add((x==='order'?'sort groups':'sort')+' '+args.map((f,i)=>{
   const implicit=x==='order' && i===0
   const prefix=value=>implicit && value==='key'?'':value+' '
   if(op(f)==='using')return prefix(expression(f.items[2]))+'using '+expression(f.items[1])
   if(op(f)==='desc'||op(f)==='asc')return prefix(expression(f.items[1]))+(op(f)==='desc'?'descending':'ascending')
   const value=expression(f)
   return implicit && value==='key'?'ascending':value
  }).join(', '));break
  case 'heading':case 'format':case 'from':case 'append':case 'where':add(x+' '+expression(k));break
  default:throw Error('Unsupported clause '+x)
  }
 }
 return out.join('\n')
}

export function convertTemplate(text){
  const plan=readPlan(text)
  if(plan.diagnostics.length)throw Error(plan.diagnostics[0].message)
  const [root]=plan.forms
  if(plan.forms.length!==1 || !['view','library'].includes(op(root)))throw Error('Expected one old view or library')
  const items=root.items.slice(2)
  let rules
  if(op(root)==='view' && items.some(n=>op(n)==='group')){
    // Keep definitions and input preparation outside the first group.
    const outer=new Set(['use','prefer','observe','style','param','state','command','def','defn','field','from','where','expand','compute'])
    rules=[body(items.filter(n=>outer.has(op(n))),'  '),
      groupBlock(items.filter(n=>!outer.has(op(n))),'  ')].filter(Boolean).join('\n')
  }else rules=body(items,'  ')
  const source=op(root)+' '+q(root.items[1].value)+' {\n'+rules+'\n}\n'
  const result=readReorg(source)
  if(result.diagnostics.length)throw Error('Cannot convert automatically. '+result.diagnostics[0].message)
  return source
}

if(import.meta.main){
  try{
    const [input,output,...extra]=process.argv.slice(2)
    if(!input || !output || extra.length)throw Error('Usage: node convert-template.mjs old.reorg new.reorg')
    const result=convertTemplate(readFileSync(input,'utf8'))
    writeFileSync(output,result,{flag:'wx',mode:0o600})
  }catch(error){
    console.error(error.message)
    process.exitCode=1
  }
}
