export class Problem extends Error {}
export function requireInput(ok: unknown, message = "Invalid workspace configuration"): asserts ok {
  if (!ok) throw new Problem(message)
}
