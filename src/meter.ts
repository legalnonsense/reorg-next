import type { Site } from "./model.js"

/** Optional traversal accounting supplied by the host. */
export interface Meter {
  work(n?: number, site?: Site): void
  allocate(n: number): void
  string(value: string): void
  bucket(site: Site): void
  output(site: Site, value: string, leaf: boolean): void
}
