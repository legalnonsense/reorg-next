import type { PureFunction, Value } from "./model.js"

const component = (index:number): PureFunction => ({
  description:"ISO date component",args:["string"],returns:"number",
  run:value=>Number(String(value).split("-")[index])
})
const dateLabel = new Intl.DateTimeFormat("en-GB",{weekday:"long",day:"numeric",month:"long",year:"numeric",timeZone:"UTC"})
const monthName = new Intl.DateTimeFormat("en-GB",{month:"long",timeZone:"UTC"})
export const functions: Record<string,PureFunction> = {
  "dateLabel@1": {description:"ISO date with weekday",args:["string"],returns:"string",
    run:value=>dateLabel.format(new Date(String(value)+"T00:00:00Z"))},
  "monthName@1": {description:"English month",args:["number"],returns:"string",
    run:value=>monthName.format(Date.UTC(2000,Number(value)-1,1))},
  "include@1": {description:"Active or planned",args:["string"],returns:"boolean",
    run:value=>["active","range","scheduled","deadline"].includes(String(value))},
  "year@1":component(0), "month@1":component(1), "day@1":component(2),
  "duration@1": {description:"Minutes as hours and minutes",args:["number"],returns:"string",
    run:(value:Value) => Math.floor(Number(value)/60)+"h "+String(Number(value)%60).padStart(2,"0")+"m"}
}
