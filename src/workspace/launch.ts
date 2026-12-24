import { library, Problem } from "./config.js"
import { serve } from "./server.js"

try {
  const config=await library(process.argv[2] ?? "examples/workspace/workspace.json")
  const app=await serve(config)
  console.log("Managed templates   "+config.store.dir)
  console.log("\nReorg   Open "+app.url+" in Firefox")
  const invite=()=>console.log("Pairing code (2 minutes)   "+app.pair())
  invite()
  console.log("Press Enter for a fresh code, or Ctrl+C to stop.\n")
  if (process.stdin.isTTY) process.stdin.on("data",invite)
  else process.on("SIGUSR1",invite)
  function stop() { process.stdin.pause(); app.close() }
  process.once("SIGINT",stop)
  process.once("SIGTERM",stop)
} catch(e) {
  console.error(e instanceof Problem ? e.message : "Could not open workspace. Check the manifest, paths and loopback access.")
  process.exitCode=1
}
