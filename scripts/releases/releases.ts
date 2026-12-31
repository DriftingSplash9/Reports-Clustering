/**
 * The release log: every report, its period, and when to look for its next
 * edition. Rules and the weekly routine: `playbook/release-checks.md`.
 *
 *   npm run releases -- list <tuesday>            what to check on that Tuesday
 *   npm run releases -- record <tuesday> <file>   apply the results
 *   npm run releases -- skip <id> <reason>        stop checking (Thomas's call)
 *   npm run releases -- resume <id>               start checking again
 *   npm run releases -- log <tuesday>             just rebuild the csv files
 *
 * `release-log/state.json` is the only thing here that cannot be rebuilt.
 */
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dependencies, reports } from '../../src/data/index'
import { isRealDate } from '../../src/lib/schedule'
import type { Report, ScheduledRelease } from '../../src/lib/types'
import { dataFingerprint } from './fingerprint'

/** Weekly tries for one missed release before it rests until the next period. */
const MAX_TRIES = 4
/** Reports with no upcoming date looked up in one monthly sweep. */
const SWEEP_SIZE = 30

interface Parked {
  covers: string
  expected: string
  tries: number
  periods_missed: number
  resting: boolean
  first_missed: string
  last_checked: string
  reason: string
}
interface State {
  /** Releases due on or before this date count as handled unless `through` says otherwise. */
  baseline: string
  through: Record<string, string>
  parked: Record<string, Parked>
  confirmed: Record<string, { covers: string; found_on: string; url?: string }>
  swept: Record<string, string>
  skipped: Record<string, string>
}
interface Item {
  id: string
  why: 'due' | 'parked' | 'sweep'
  title: string
  publisher: string
  expected?: string
  covers?: string
  tries?: number
  dependents: number
  url: string
  calendar?: string
}
const OUTCOMES = ['updated', 'released', 'dated', 'not-found', 'blocked'] as const
interface Result {
  id: string
  outcome: (typeof OUTCOMES)[number]
  /** The official page actually read. Required unless blocked or not found. */
  url?: string
  note?: string
}

const dir = process.env.RELEASE_LOG_DIR ?? join(import.meta.dirname, '../../release-log')
const at = (f: string) => join(dir, f)
const state: State = existsSync(at('state.json'))
  ? JSON.parse(readFileSync(at('state.json'), 'utf8'))
  : { baseline: '2026-12-28', through: {}, parked: {}, confirmed: {}, swept: {}, skipped: {} }

const byId = new Map(reports.map((r) => [r.id, r]))
const dependents = new Map<string, number>()
for (const d of dependencies)
  dependents.set(d.target_report_id, (dependents.get(d.target_report_id) ?? 0) + 1)

const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
const isTuesday = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay() === 2
/** The first Tuesday strictly after a date: a 3am run precedes that day's releases. */
const tuesdayAfter = (iso: string) => {
  let d = addDays(iso, 1)
  while (!isTuesday(d)) d = addDays(d, 1)
  return d
}

const entries = (r: Report): ScheduledRelease[] => r.release_schedule?.entries ?? []
const continuous = (r: Report) => (r.releases_per_year ?? 0) >= 52
const recurring = (r: Report) => r.releases_per_year !== undefined && !continuous(r)
const upcoming = (r: Report, today: string) => entries(r).find((e) => e.to >= today)
const overdue = (r: Report, today: string) =>
  entries(r).filter((e) => e.to < today && e.to > (state.through[r.id] ?? state.baseline))

function worklist(today: string): { items: Item[]; undated: number } {
  const items: Item[] = []
  const item = (r: Report, why: Item['why'], extra: Partial<Item> = {}): Item => ({
    id: r.id, why, title: r.title, publisher: r.publisher,
    dependents: dependents.get(r.id) ?? 0, url: r.url,
    calendar: r.release_schedule?.source_url, ...extra,
  })
  const active = reports.filter((r) => recurring(r) && !state.skipped[r.id])
  for (const r of active) {
    const late = overdue(r, today).at(-1)
    const p = state.parked[r.id]
    if (late) {
      items.push(item(r, 'due', { expected: late.to, covers: late.covers, tries: 0, calendar: late.evidence_url ?? r.release_schedule?.source_url }))
    } else if (p && !p.resting) {
      items.push(item(r, 'parked', { expected: p.expected, covers: p.covers, tries: p.tries }))
    }
  }
  const listed = new Set(items.map((i) => i.id))
  const undated = active.filter(
    (r) => !listed.has(r.id) && !upcoming(r, today) && r.release_schedule?.kind !== 'irregular',
  )
  // Highest use first; the first Tuesday of the month only.
  if (Number(today.slice(8)) <= 7) {
    undated.sort(
      (a, b) =>
        (state.swept[a.id] ?? '').localeCompare(state.swept[b.id] ?? '') ||
        Number(!!b.release_schedule) - Number(!!a.release_schedule) ||
        (dependents.get(b.id) ?? 0) - (dependents.get(a.id) ?? 0) ||
        a.id.localeCompare(b.id),
    )
    items.push(...undated.slice(0, SWEEP_SIZE).map((r) => item(r, 'sweep')))
  }
  const rank = { due: 0, parked: 1, sweep: 2 }
  items.sort((a, b) => rank[a.why] - rank[b.why] || b.dependents - a.dependents || a.id.localeCompare(b.id))
  return { items, undated: undated.length }
}

const csv = (rows: (string | number | undefined)[][]) =>
  rows.map((r) => r.map((v) => {
    let s = String(v ?? '')
    // Excel runs a cell that starts like a formula.
    if (/^[=+\-@]/.test(s)) s = `'${s}`
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }).join(',')).join('\r\n') + '\r\n'
const period = (n: number | undefined) =>
  n === undefined ? 'no set period' : n >= 200 ? 'daily' : n >= 52 ? 'weekly' : n === 12 ? 'monthly'
    : n === 4 ? 'quarterly' : n === 2 ? 'twice a year' : n === 1 ? 'yearly'
    : n < 1 ? `every ${Math.round(1 / n)} years` : `${n} a year`

function writeLog(today: string) {
  const rows = reports.map((r) => {
    const p = state.parked[r.id]
    const next = upcoming(r, today) ?? undefined
    const late = overdue(r, today).at(-1)
    let status: string
    let check = ''
    if (state.skipped[r.id]) status = 'skipped'
    else if (r.releases_per_year === undefined) status = 'no set period'
    else if (continuous(r)) status = 'continuous'
    else if (late) { status = 'due'; check = isTuesday(today) ? today : tuesdayAfter(today) }
    else if (p && !p.resting) { status = 'parked'; check = tuesdayAfter(today) }
    else if (next) { status = p ? 'parked until next period' : 'waiting'; check = tuesdayAfter(next.to) }
    else if (r.release_schedule?.kind === 'irregular') status = 'irregular'
    else { status = 'no date yet'; check = 'monthly sweep' }
    const c = state.confirmed[r.id]
    return [r.title, r.publisher, r.country, period(r.releases_per_year), status, check,
      next?.from, next?.to, next?.covers, next ? r.release_schedule?.kind : '', c?.covers, c?.found_on,
      p?.tries, p?.periods_missed, p?.reason ?? state.skipped[r.id], dependents.get(r.id) ?? 0, r.url,
      next?.evidence_url ?? r.release_schedule?.source_url, r.id]
  })
  rows.sort((a, b) => (String(a[5]) || 'zzz').localeCompare(String(b[5]) || 'zzz') || String(a[0]).localeCompare(String(b[0])))
  const head = ['Report', 'Publisher', 'Country', 'Period', 'Status', 'Next check', 'Expected from', 'Expected by', 'Covers', 'Date comes from',
    'Last confirmed', 'Confirmed on', 'Tries', 'Periods missed', 'Reason', 'Used by', 'Link', 'Calendar link', 'Id']
  writeFileSync(at('log.csv'), '\ufeff' + csv([head, ...rows]))
  const lot = Object.entries(state.parked).map(([id, p]) => [byId.get(id)?.title, byId.get(id)?.publisher, p.covers, p.expected, p.tries, p.periods_missed,
    p.resting ? 'waiting for next period' : 'checked every Tuesday', p.first_missed, p.last_checked, p.reason, byId.get(id)?.url, id])
  writeFileSync(at('parking-lot.csv'), '\ufeff' + csv([['Report', 'Publisher', 'Covers', 'Expected by', 'Tries', 'Periods missed', 'Now', 'First missed', 'Last checked', 'Reason', 'Link', 'Id'], ...lot]))
  const count: Record<string, number> = {}
  for (const r of rows) count[String(r[4])] = (count[String(r[4])] ?? 0) + 1
  return count
}

const save = () => writeFileSync(at('state.json'), JSON.stringify(state, null, 2) + '\n')
const fail = (m: string): never => { console.error(m); process.exit(1) }
const [cmd, a1, ...rest] = process.argv.slice(2)
const day = () => (a1 && isRealDate(a1) ? a1 : fail('give the date as YYYY-MM-DD'))

if (cmd === 'list') {
  const today = day()
  const { items, undated } = worklist(today)
  writeFileSync(at('this-week.json'), JSON.stringify({ date: today, before: dataFingerprint(), items }, null, 1) + '\n')
  const n = (w: string) => items.filter((i) => i.why === w).length
  console.log(`${today}: ${n('due')} due, ${n('parked')} parked, ${n('sweep')} in the monthly sweep (${undated} reports have no upcoming date)`)
} else if (cmd === 'record') {
  const today = day()
  const results: Result[] = JSON.parse(readFileSync(rest[0] ?? fail('give the results file'), 'utf8'))
  const { items } = worklist(today)
  const asked = new Map(items.map((i) => [i.id, i]))
  // Check everything before changing anything.
  const week = JSON.parse(readFileSync(at('this-week.json'), 'utf8'))
  if (week.date !== today) fail(`this-week.json is for ${week.date}; run list ${today} first`)
  if (week.before !== dataFingerprint())
    fail('something other than url, _url_original, last_updated or release_schedule changed since the list was made')
  const seen = new Set<string>()
  for (const r of results) {
    if (!asked.has(r.id)) fail(`${r.id}: not on the ${today} list`)
    if (seen.has(r.id)) fail(`${r.id}: listed twice`)
    seen.add(r.id)
    if (!OUTCOMES.includes(r.outcome)) fail(`${r.id}: outcome "${r.outcome}" is not one of ${OUTCOMES.join(', ')}`)
    const failed = r.outcome === 'not-found' || r.outcome === 'blocked'
    if (!failed && !r.url) fail(`${r.id}: "${r.outcome}" needs the url of the page read`)
    if (failed && !r.note) fail(`${r.id}: "${r.outcome}" needs a note saying what was tried`)
    if (r.outcome === 'dated' && !upcoming(byId.get(r.id)!, today)) fail(`${r.id}: "dated" but the report still has no upcoming date`)
    if (r.outcome === 'dated' && asked.get(r.id)!.why !== 'sweep') fail(`${r.id}: "dated" is for sweep items only`)
  }
  const history: (string | undefined)[][] = []
  const decide: string[] = []
  for (const r of results) {
    const i = asked.get(r.id)!
    history.push([today, r.id, i.title, i.why, i.expected, i.covers, r.outcome, r.url, r.note])
    if (i.why === 'sweep') { state.swept[r.id] = today; if (r.outcome !== 'updated' && r.outcome !== 'released') continue }
    if (i.why === 'due') state.through[r.id] = i.expected!
    if (r.outcome === 'updated' || r.outcome === 'released') {
      delete state.parked[r.id]
      state.confirmed[r.id] = { covers: i.covers ?? '', found_on: today, url: r.url }
      continue
    }
    const old = state.parked[r.id]
    const p: Parked = {
      covers: i.covers ?? '', expected: i.expected!,
      tries: i.why === 'due' ? 1 : old.tries + 1,
      periods_missed: i.why === 'due' ? (old?.periods_missed ?? 0) + 1 : old.periods_missed,
      resting: false, first_missed: old?.first_missed ?? today, last_checked: today, reason: r.note!,
    }
    p.resting = p.tries >= MAX_TRIES
    state.parked[r.id] = p
    if (p.resting || (i.why === 'due' && p.periods_missed >= 2))
      decide.push(`${i.title} (${r.id}): ${p.tries} tries, ${p.periods_missed} period(s) missed. ${p.reason}`)
  }
  save()
  if (!existsSync(at('history.csv'))) writeFileSync(at('history.csv'), '\ufeff' + csv([['Date', 'Id', 'Report', 'Why', 'Expected by', 'Covers', 'Outcome', 'Page read', 'Note']]))
  if (history.length) appendFileSync(at('history.csv'), csv(history))
  const count = writeLog(today)
  const left = items.filter((i) => !seen.has(i.id))
  console.log(JSON.stringify({ date: today, outcomes: Object.fromEntries(OUTCOMES.map((o) => [o, results.filter((r) => r.outcome === o).length])),
    not_reached: left.map((i) => `${i.title} (${i.id})`), needs_decision: decide, parked_now: Object.keys(state.parked).length, log: count }, null, 1))
} else if (cmd === 'skip' || cmd === 'resume') {
  if (!byId.has(a1)) fail(`${a1}: no such report`)
  if (cmd === 'skip') { state.skipped[a1] = rest.join(' ') || fail('give the reason'); delete state.parked[a1] } else delete state.skipped[a1]
  save()
} else if (cmd === 'log') {
  if (!existsSync(at('state.json'))) save()
  console.log(writeLog(day()))
} else fail('use: list | record | skip | resume | log')
