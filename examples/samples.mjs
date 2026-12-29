// Synthetic data and named starting views for the demos and their tests.
import {readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'

const views=files=>Object.entries(files).map(([file,name])=>({name,file}))
const inherit=property=>({inheritProperties:[property]})

export function studioFiles(prefix='') {
  return Object.fromEntries(['studio','events'].map(alias=>
    [alias,{file:prefix+alias+'.org',settings:inherit('CATEGORY')}]))
}

export function dailySample(){
  return {
    name:'Workshop',today:'2026-12-25',
    capture:{task:{alias:'inbox'},event:{alias:'events',keyword:'EVENT'},note:{alias:'inbox'}},
    org:{inbox:{file:'inbox.org',editable:true},
      studio:{file:'studio.org',editable:true,settings:inherit('AREA')},
      events:{file:'events.org',editable:true}},
    templates:views({'daily.reorg':'Daily','all.reorg':'All entries','inbox.reorg':'Inbox'})
  }
}

export function editingSample(){
  return {name:'Workshop · editable Org',settings:inherit('AREA'),
    org:{studio:{file:'studio.org',editable:true},events:{file:'events.org',editable:true}},
    templates:views({'agenda.reorg':'Studio agenda','entries.reorg':'All entries','calendar.reorg':'Calendar'})}
}

export function fieldsSample(){
  return {name:'Fields · Print studio',today:'2026-12-25',org:{studio:'studio.org'},settings:inherit('CLIENT'),
    fields:[{name:'rate',expr:'Number(.properties.RATE)',type:'Number',
      description:'Hourly rate from the local properties drawer.'}],
    templates:views({'tasks.reorg':'Open tasks','topics.reorg':'By hashtag',
      'day.reorg':'Day planner','outline.reorg':'Outline'})}
}

// Keep saves separate when multiple demonstrations share an input directory.
export async function sample(name,storage){
  const {openLibrary}=await import('../dist/workspace/config.js')
  const folder=['builder','fields'].includes(name)?name:'workspace'
  const base=fileURLToPath(new URL(folder+'/',import.meta.url))
  const open=options=>openLibrary(base,options,storage??join(base,'.reorg-'+name+'.templates'))
  switch(name){
    case 'fields':return open(fieldsSample())
    case 'builder':return open({name:'Visual builder · Open studio',today:'2026-09-17',
      org:studioFiles('../workspace/'),templates:views({
        'agenda.reorg':'Chronological','groups.reorg':'Task groups','calendar.reorg':'Calendar',
        'deadlines.reorg':'Overdue','clocks.reorg':'Clock report','nested.reorg':'Deep branches',
        'interactive.reorg':'Interactive agenda'})})
    case 'studio':return open({name:'Open studio',org:studioFiles(),templates:views({
      'agenda.json':'Chronological agenda','status.json':'Tasks by status','category.json':'Category and status',
      'calendar.json':'Yearly calendar','hours.json':'Clocked time by category','paths.json':'Project paths and tags',
      'briefing.json':'Briefing · computed fields and branches','tag-index.json':'Tag index · drill and fallback',
      '../proposed/work-list.reorg':'Work list · Reorg','../proposed/date-navigation.reorg':'Daybook · Reorg'})})
    case 'catalog':return open({name:'Reference collection',snapshots:['../items.json'],
      templates:views({'../catalog.json':'Catalog by label'})})
    case 'native':return open({name:'Native Reorg · agenda lab',today:'2025-01-10',
      settings:JSON.parse(readFileSync(new URL('org/workflow.json',import.meta.url),'utf8')),
      org:{a:'../proposed/cases/Acme, East.org',b:'../proposed/cases/Beta.org',x:'../proposed/cases/Paused.org'},
      snapshots:['../notes.json','../items.json'],templates:views({
        '../language/agenda-modern.reorg':'Agenda · modern','../proposed/agenda-cases.reorg':'Agenda · legacy',
        '../language/deadlines.reorg':'Deadlines','../language/date-range.reorg':'Date range',
        '../language/agenda-color.reorg':'Color agenda','../language/calendar-styled.reorg':'Calendar',
        '../language/time-report.reorg':'Time report','../language/catalog-styled.reorg':'Catalog',
        '../catalog.json':'Catalog · JSON','../language/agenda-script.reorg':'Agenda · JavaScript'})})
    default:throw Error('Choose studio, fields, builder, native or catalog')
  }
}
