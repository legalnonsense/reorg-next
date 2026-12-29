import {fromArgs,launch,usage} from "./cli.js"

try {
  const args=process.argv.slice(2)
  if(args.includes("--help"))console.log(usage)
  else await launch(await fromArgs(args))
} catch(e) {
  console.error("Could not start Reorg.",e instanceof Error?e.message:String(e))
  process.exitCode=1
}
