/**
 * Two hashes that say whether anything beyond a release update has changed.
 *
 * `data` covers every report and edge except the four fields a release check may
 * touch. `code` covers what the website is built from. Used by `releases.ts` (a
 * check may not alter anything else) and `publish.py` (an unattended publish may
 * not carry other work online).
 */
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { dependencies, reports } from '../../src/data/index'

const RELEASE_FIELDS = new Set(['url', '_url_original', 'last_updated', 'release_schedule'])
const root = join(import.meta.dirname, '../..')
const hash = (s: string) => createHash('sha256').update(s).digest('hex')

export function dataFingerprint(): string {
  const rows = [
    ...reports.map((r) => JSON.stringify(Object.entries(r).filter(([k]) => !RELEASE_FIELDS.has(k)).sort(([a], [b]) => a.localeCompare(b)))),
    ...dependencies.map((d) => JSON.stringify(Object.entries(d).sort(([a], [b]) => a.localeCompare(b)))),
  ]
  return hash(rows.sort().join('\n'))
}

export function codeFingerprint(): string {
  const files = ['index.html', 'vite.config.ts', 'package-lock.json']
  const walk = (d: string) => {
    for (const n of readdirSync(join(root, d))) {
      const p = join(d, n)
      if (statSync(join(root, p)).isDirectory()) walk(p)
      else files.push(p)
    }
  }
  walk('src')
  const rel = files.map((f) => relative('.', f).replaceAll('\\', '/'))
    // Report data is `dataFingerprint`'s job.
    .filter((f) => !f.startsWith('src/data/research/') && f !== 'src/data/reports.ts')
  return hash(rel.sort().map((f) => `${f} ${hash(readFileSync(join(root, f), 'utf8').replaceAll('\r\n', '\n'))}`).join('\n'))
}

if (process.argv[1]?.endsWith('fingerprint.ts'))
  console.log(JSON.stringify({ code: codeFingerprint(), data: dataFingerprint(), reports: reports.length, dependencies: dependencies.length }))
