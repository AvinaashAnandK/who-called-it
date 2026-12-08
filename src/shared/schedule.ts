/** Called It's daily schedule. One date for every player: the UTC calendar day. */
import days from './days.json'

/** Question ids per day, oldest first. Called It #1 is DAYS[0]. */
export const DAYS: readonly (readonly string[])[] = days

/** Called It #1 opens on 8 December 2026, 00:00 UTC. A new day opens every 24 hours. */
export const EPOCH_UTC: number = Date.UTC(2026, 11, 8)
export const DAY_MS = 86_400_000

/** The three crowds a player can tick. */
export const CROWDS = ['reddit', 'market', 'papers'] as const
export type Crowd = (typeof CROWDS)[number]
/** What a player picks when they think no crowd called it. */
export const NONE = 'neither'

/** Index of the day that is "today" at `now`, held at the first and last day. */
export function todayIndex(now: number = Date.now()): number {
  const d = Math.floor((now - EPOCH_UTC) / DAY_MS)
  return Math.max(0, Math.min(DAYS.length - 1, d))
}

/** True once the schedule has run out and no newer day will open. */
export function isLastDay(now: number = Date.now()): boolean {
  return Math.floor((now - EPOCH_UTC) / DAY_MS) >= DAYS.length - 1
}

/** UTC date of day `d` as YYYY-MM-DD. */
export function dayIso(d: number): string {
  return new Date(EPOCH_UTC + d * DAY_MS).toISOString().slice(0, 10)
}

/** Milliseconds until the next day opens. */
export function msToNextDay(now: number = Date.now()): number {
  return DAY_MS - ((((now - EPOCH_UTC) % DAY_MS) + DAY_MS) % DAY_MS)
}

/**
 * Streak: days in a row finished on their own date, ending today, or ending
 * yesterday when today isn't finished yet. `done` maps day index to the UTC
 * date (YYYY-MM-DD) the player finished that day's last question.
 */
export function streakOf(
  done: Readonly<Record<string, string>>,
  today: number,
): number {
  const onTime = (d: number): boolean => done[d] === dayIso(d)
  let d = onTime(today) ? today : today - 1
  let n = 0
  while (d >= 0 && onTime(d)) {
    n++
    d--
  }
  return n
}

/** Longest run of days finished on their own date. */
export function bestStreakOf(done: Readonly<Record<string, string>>): number {
  let best = 0
  let run = 0
  for (let d = 0; d < DAYS.length; d++) {
    run = done[d] === dayIso(d) ? run + 1 : 0
    if (run > best) best = run
  }
  return best
}

/**
 * All-or-nothing scoring: a pick is right only if it names exactly the crowds
 * that had the winner as their #1 (`truth`), or "neither" when none did.
 */
export function isCorrect(
  pick: readonly string[],
  truth: readonly string[],
): boolean {
  const want = truth.length ? truth : [NONE]
  return pick.length === want.length && want.every(k => pick.includes(k))
}

/** One square per question, as on the share card. */
export function squareFor(correct: boolean | undefined): string {
  return correct === undefined ? '⬜' : correct ? '🟩' : '🟥'
}
