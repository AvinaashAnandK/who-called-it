/* Called It for Reddit: the post as it sits in the feed. Shows today's number, what the
   player has done so far and one button that opens the game. No question data is loaded here. */
import {Endpoint} from '../shared/api.ts'
import {
  DAY_MS,
  DAYS,
  EPOCH_UTC,
  isLastDay,
  msToNextDay,
  streakOf,
  todayIndex,
} from '../shared/schedule.ts'
import CATS from './index.json'
import {api, inDevvit, loadLocal, mergeServer, openGame} from './platform.js'

const $ = id => document.getElementById(id)
const store = loadLocal()
let today = todayIndex()
if (!inDevvit && location.search.includes('today=')) {
  const q = Number(new URLSearchParams(location.search).get('today'))
  if (Number.isInteger(q) && q >= 0 && q < DAYS.length) today = q
}
let stats = null

function fmtWait(ms) {
  const m = Math.max(1, Math.ceil(ms / 60000))
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`
}

function paint() {
  const ids = DAYS[today]
  const results = ids.map(id => store.results[id])
  const played = results.filter(Boolean).length
  const done = played === ids.length
  const right = results.filter(r => r && r.correct).length
  const streak = streakOf(store.done, today)

  $('sp-num').textContent = `Called It #${today + 1}`
  $('sp-date').textContent = new Date(EPOCH_UTC + today * DAY_MS + DAY_MS / 2).toLocaleDateString('en-GB', {
    weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC',
  })

  const pips = $('sp-pips')
  pips.hidden = played === 0
  pips.replaceChildren(...ids.map((id, i) => {
    const r = store.results[id]
    const el = document.createElement('span')
    el.className = 'sp-pip' + (!r ? '' : r.correct ? ' ok' : ' no')
    el.textContent = !r ? String(i + 1) : r.correct ? '✓' : '✕'
    return el
  }))

  const cta = $('sp-play')
  cta.classList.toggle('done', done)
  cta.textContent = done ? "See today's results →" : played ? `Continue: question ${played + 1} of ${ids.length} →` : "Play today's questions →"
  $('sp-sub').textContent = done
    ? `You called ${right} of ${ids.length} right today.`
    : 'Reddit, a prediction market and the newspapers each made their call. Pick who got it right.'

  const bits = []
  if (streak > 0) bits.push(`🔥 ${streak}-day streak`)
  if (done && !isLastDay()) bits.push(`Next questions in ${fmtWait(msToNextDay())}`)
  else if (done && stats && stats.players > 0) bits.push(`${stats.players} ${stats.players === 1 ? 'player' : 'players'} finished today`)
  if (!done) bits.push(`Today: ${ids.map(id => CATS[id]).join(' · ')}`)
  $('sp-status').textContent = bits.join(' · ') || '\u00a0'
}

async function refresh() {
  const rsp = await api('GET', Endpoint.Init)
  if (!rsp || rsp.error) return
  if (inDevvit || !location.search.includes('today=')) today = rsp.today
  stats = rsp.stats
  mergeServer(store, rsp)
  paint()
}

$('sp-play').addEventListener('click', ev => openGame(ev))
// Coming back from the game (or to the tab): show what was just played.
window.addEventListener('focus', () => { Object.assign(store, loadLocal()); paint(); void refresh() })
document.addEventListener('visibilitychange', () => { if (!document.hidden) { Object.assign(store, loadLocal()); paint() } })
// The game runs in a second frame on the same origin: repaint as soon as it saves a result.
window.addEventListener('storage', () => { Object.assign(store, loadLocal()); paint() })
setInterval(paint, 60_000)

paint()
void refresh()
