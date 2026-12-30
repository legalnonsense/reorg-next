export const commands = {
  picker:["t","Choose template"], previous:["[","Previous template"], next:["]","Next template"],
  find:["/","Find in outline"], sources:["f","List sources"], reload:["r","Reload sources"],
  quick:["q","Quick capture"], taskActions:["a","Task actions"], completeTask:["x","Complete task"],
  reschedule:["s","Reschedule"], defer:["j","Defer"], prioritize:["!","Set priority"], refile:["m","Refile subtree"],
  narrow:["\\","Filter entries"],details:["v","Show or hide entry details"],
  mark:["Shift+Space","Mark or unmark entry"],copyMarks:["","Copy marked entries"],
  nextCopy:["c","Next appearance"],previousCopy:["C","Previous appearance"],
  editEntry:["Enter","Edit Org entry"], newEntry:["i","New Org entry"],
  undoOrg:["Ctrl+z","Undo saved Org change"], redoOrg:["Ctrl+Shift+z","Redo saved Org change"],
  theme:["d","Switch theme"], help:["F8","Commands"],
  up:["ArrowUp","Previous row"], down:["ArrowDown","Next row"], first:["Home","First row"], last:["End","Last row"],
  back:["PageUp","Page up"], forward:["PageDown","Page down"],
  left:["ArrowLeft","Collapse or go to parent"], right:["ArrowRight","Expand or enter branch"],
  toggle:["Space","Toggle branch"], close:["Shift+ArrowLeft","Collapse subtree"], open:["Shift+ArrowRight","Expand subtree"],
  expand:["+","Expand all"], collapse:["-","Collapse all"], siblings:["*","Expand siblings"],
  edit:["F2","Edit view or return to outline"], run:["Ctrl+Enter","Run preview"], save:["Ctrl+Shift+Enter","Save template"],
  problem:["F4","Next problem"], prior:["Shift+F4","Previous problem"],
  editor:["","Maximize or restore editor"], preview:["","Maximize or restore preview"],
  focusEditor:["","Focus template editor"], focusTree:["","Focus outline"], layout:["","Restore equal panes"],
  fields:["F7","Browse record fields"],script:["","New JavaScript view"],
  build:["F3","Switch between Builder and Code"], visual:["","New view"],
  undo:["Ctrl+z","Undo edit"],redo:["Ctrl+Shift+z","Redo edit"],
  parameters:["","Template parameters"], evaluate:["","Evaluate expression"],
  definition:["","Go to definition"], create:["","New JSON template"], duplicate:["","Duplicate template"], rename:["","Rename template"],
  delete:["","Delete template"], revert:["","Revert to disk"], saveAs:["","Save As"],
  library:["","Manage templates"], copy:["","Copy draft"], reference:["","Template language"],
  emacs:["","Toggle Emacs keys in template editor"],
  pause:["","Pause or resume live preview"], complete:["Ctrl+Space","Complete at cursor"], replace:["Ctrl+F","Search and replace template"],
  cancel:["Escape","Cancel loading"]
} as const
export type Command=keyof typeof commands
export const actions=Object.keys(commands) as Command[]
export function shortcut(e:KeyboardEvent) {
  if(e.altKey || e.metaKey || e.isComposing) return
  if(e.shiftKey && !e.ctrlKey && e.key===" ")return "mark"
  const key=(e.ctrlKey?"Ctrl+":"")+(e.shiftKey && (e.key.startsWith("Arrow") || e.key==="F4" || e.key==="Enter")?"Shift+":"")+
    (e.key===" "?"Space":e.key)
  if(!key || e.ctrlKey && e.key!=="Enter") return
  return actions.find(c=>commands[c][0]===key)
}
