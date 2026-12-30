// Text and visual creation both start with editable JavaScript-style source.
export function starter(kind:string,aliases:string[],title:boolean,viewName="untitled",selection=JSON.stringify(aliases)){
  const field=title?".title":"meta.id"
  const lines=["from "+selection]
  switch(kind){
    case "files":
      lines.push("group .folder {","  sort groups ascending","  sort .name",'  format .name, .modifiedDay:12, .size:12 right',"}")
      break
    case "columns":
      lines.push("sort "+field,"format meta.source:14 right ellipsis muted, "+field)
      break
    case "grouped":
      lines.push("group meta.source {","  sort groups ascending",'  heading key "  ·  " count()',"  format "+field,"}")
      break
    case "daily":
      lines.unshift("param start = today()", "state day = start", "navigate day by day")
      lines.push("group dateLabel(day) {","  keepEmpty","  let slot = .@agendaSlots",
        "  where slot.on(day)","  sort slot.time, .title",'  format slot.time "  " .title',"}")
      break
    default:lines.push("format "+field)
  }
  return "view "+JSON.stringify(viewName)+" {\n  "+lines.join("\n  ")+"\n}\n"
}
