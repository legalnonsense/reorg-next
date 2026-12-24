export const commands = {
  picker:["t","Choose template"], previous:["[","Previous template"], next:["]","Next template"],
  find:["/","Find in outline"], sources:["f","List sources"], reload:["r","Reload sources"],
  theme:["d","Switch theme"], help:["F8","Commands"],
  up:["ArrowUp","Previous row"], down:["ArrowDown","Next row"], first:["Home","First row"], last:["End","Last row"],
  back:["PageUp","Page up"], forward:["PageDown","Page down"],
  left:["ArrowLeft","Collapse or go to parent"], right:["ArrowRight","Expand or enter branch"],
  toggle:["Space","Toggle branch"], close:["Shift+ArrowLeft","Collapse subtree"], open:["Shift+ArrowRight","Expand subtree"],
  expand:["+","Expand all"], collapse:["-","Collapse all"], siblings:["*","Expand siblings"],
  cancel:["Escape","Cancel loading"]
} as const
export type Command=keyof typeof commands
export const actions=Object.keys(commands) as Command[]
export function shortcut(e:KeyboardEvent) {
  if(e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return
  const key=e.key===" "?"Space":e.shiftKey && e.key.startsWith("Arrow")?"Shift+"+e.key:e.key
  return actions.find(c=>commands[c][0]===key)
}
