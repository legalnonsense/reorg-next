import type {Expression} from "acorn"
import {problem} from "./javascript.js"

// Infer only when the default identifies a type without evaluating user code.
// A quoted date is still a String unless explicitly annotated or wrapped in Date().
export function inferredType(n:Expression,known:Map<string,string>):string|undefined {
  switch(n.type){
    case "Identifier":return known.get(n.name)
    case "Literal":
      if(typeof n.value==="boolean")return "Bool"
      if(typeof n.value==="number")return "Number"
      if(typeof n.value==="string")return "String"
      break
    case "TemplateLiteral":return "String"
    case "ArrayExpression":
      if(n.elements.every(x=>x?.type==="Literal" && typeof x.value==="string"))return "Strings"
      break
    case "UnaryExpression":return n.operator==="!"?"Bool":"Number"
    case "BinaryExpression":
      if(["<",">","<=",">=","==","!=","===","!==","in","not in"].includes(n.operator))return "Bool"
      if(n.operator==="+"){
        if(n.left.type==="PrivateIdentifier")break
        const a=inferredType(n.left,known),b=inferredType(n.right,known)
        if(a==="String" || b==="String")return "String"
        if(!a || !b)break
      }
      return "Number"
    case "ConditionalExpression":{
      const yes=inferredType(n.consequent,known)
      return yes===inferredType(n.alternate,known)?yes:undefined
    }
    case "CallExpression":{
      if(n.callee.type==="Identifier"){
        const name=n.callee.name
        if(["Date","today","addDays"].includes(name))return "Date"
        if(name==="sources")return "Sources"
        if(name==="String" || name==="Number")return name
        if(name==="Boolean")return "Bool"
      }
      if(n.callee.type==="MemberExpression" && n.callee.property.type==="Identifier" &&
        ["addDays","addMonths"].includes(n.callee.property.name))return "Date"
    }
  }
}

export function inputType(n:Expression,known:Map<string,string>) {
  return inferredType(n,known)??problem(n.start,"Cannot infer the input type. Add an explicit type such as : Date or : String")
}
