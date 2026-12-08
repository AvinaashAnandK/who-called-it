/* Called It for Reddit: the game inside the expanded post.
   Three crowds tried to predict a real event: a Reddit thread, a prediction market and the newspapers.
   The player ticks every crowd that called it, locks in, and only then sees what each crowd said.
   Results go to the server (Redis, per Reddit user) and the days follow a fixed UTC schedule. */
import {Endpoint} from '../shared/api.ts'
import {
  CROWDS,
  DAY_MS,
  DAYS as DAY_IDS,
  EPOCH_UTC,
  isCorrect,
  msToNextDay,
  NONE,
  squareFor,
  streakOf,
  todayIndex,
} from '../shared/schedule.ts'
import CATS from './index.json'
import {
  api,
  context,
  copyText,
  inDevvit,
  loadLocal,
  mergeServer,
  openLink,
  promptLogin,
  saveLocal,
  toast,
} from './platform.js'

const LOGO = 'img/called-it.webp'
const BARS_SHOWN = 3 // bars on a crowd's card before "show all"

const $ = (s, el = document) => el.querySelector(s)
const esc = s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c])
const unmd = s => String(s || '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_~`#>]+/g, '')
const pct = p => (p > 0 && p < 0.01 ? '<1%' : Math.round(p * 100) + '%')
const fmtMoney = v => (v >= 1e9 ? '$' + (v / 1e9).toFixed(1) + 'B' : v >= 1e6 ? '$' + Math.round(v / 1e6) + 'M' : '$' + Math.round(v / 1e3) + 'K')
const reducedMotion = () => Boolean(window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches)
// "Reddit", "Reddit and Market", "Reddit, Market and Papers"
const listOf = xs => (xs.length < 3 ? xs.join(' and ') : xs.slice(0, -1).join(', ') + ' and ' + xs.at(-1))

/* ---------- the three crowds ---------- */
const CROWD_TITLE = {reddit: 'Reddit', market: 'Prediction market', papers: 'Newspapers'}
const CROWD_SHORT = {reddit: 'Reddit', market: 'Market', papers: 'Papers'}
// The game's own marks for the crowds: a thread, a price line and a front page.
const ICON = {
  reddit: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 4.5h10a2 2 0 0 1 2 2v4.500a2 2 0 0 1-2 2H9l-3.5 3v-3h-1a1.500 1.500 0 0 1-1.500-1.500V6a1.500 1.500 0 0 1 1.500-1.500z"/><path d="M19.500 9.500a1.500 1.500 0 0 1 1.500 1.500v4.500a1.500 1.500 0 0 1-1.500 1.500h-.500v2.500l-3-2.500h-3.500"/></svg>',
  market: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 4v16h16"/><path d="M7.500 15l3.500-4.500 3 2.500 5-6.500"/><path d="M15.500 6.500H19V10"/></svg>',
  papers: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round"><path d="M4 5h13v14H6a2 2 0 0 1-2-2V5z"/><path d="M17 9h3v8a2 2 0 0 1-2 2h-1"/><path d="M7 9h7M7 12.5h7M7 16h4"/></svg>',
}
const ICON_CHECK = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3.2 8.5l3.2 3.2 6.4-7"/></svg>'
const ICON_X = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M4 4l8 8M12 4l-8 8"/></svg>'
const crowdIcon = k => `<span class="v3-logo dv-ic ${k}">${ICON[k]}</span>`
const names = ks => (ks.includes(NONE) || !ks.length ? 'None of them' : ks.length === 3 ? 'All three' : CROWDS.filter(k => ks.includes(k)).map(k => CROWD_SHORT[k]).join(' + '))

/* ---------- timers ---------- */
let gen = 0
let activeTimeouts = []
function clearScheduled() {
  activeTimeouts.forEach(id => clearTimeout(id))
  activeTimeouts = []
}
function after(ms, fn) {
  const my = gen
  const id = setTimeout(() => { if (my === gen) fn() }, ms)
  activeTimeouts.push(id)
  return id
}

/* ---------- questions and schedule ---------- */
const DAYS = DAY_IDS
const cat = id => CATS[id] || ''
const byId = {} // question id -> question, filled one day at a time
const dayLoads = {}
/** Fetch a day's three questions (bundled with the app as days/N.json). */
function loadDay(d) {
  dayLoads[d] ??= fetch(`days/${d}.json`)
    .then(rsp => { if (!rsp.ok) throw new Error(`days/${d}.json: HTTP ${rsp.status}`); return rsp.json() })
    .then(list => { list.forEach(q => { byId[q.id] = q }) })
    .catch(err => { delete dayLoads[d]; throw err })
  return dayLoads[d]
}
async function ready(d) {
  try { await loadDay(d); return true } catch (err) {
    console.error(err)
    stage.innerHTML = `<section class="v3-panel dv-loading"><p>Couldn't load these questions. Check your connection and try again.</p><button type="button" class="v3-cta" id="dv-retry">Try again</button></section>`
    $('#dv-retry').onclick = () => show()
    return false
  }
}

// One date for every player: the UTC day. The server confirms it on load.
let TODAY = todayIndex()
if (!inDevvit) { // local QA only: ?today=3 opens a later day
  const q = Number(new URLSearchParams(location.search).get('today'))
  if (Number.isInteger(q) && q >= 0 && q < DAYS.length && location.search.includes('today=')) TODAY = q
}
const dayDate = d => new Date(EPOCH_UTC + d * DAY_MS + DAY_MS / 2)
const fmtDay = (d, long) => dayDate(d).toLocaleDateString('en-GB', long
  ? {weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC'}
  : {weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC'})
const dayLabel = d => (d === TODAY ? 'Today' : d === TODAY - 1 ? 'Yesterday' : d === TODAY + 1 ? 'Tomorrow' : fmtDay(d, false))
const isLastDay = () => TODAY >= DAYS.length - 1 // no newer day will open
const fmtDate = iso => new Date(iso).toLocaleDateString('en-GB', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'})
// Some sources carry their date as 2025-10-09: show it like the rest (9 October 2025). The data stays as it is.
const niceDate = s => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? fmtDate(s + 'T12:00:00Z') : s)
function fmtWait(ms) {
  const m = Math.max(1, Math.ceil(ms / 60000))
  return m >= 60 ? `${Math.floor(m / 60)}h ${m % 60}m` : `${m}m`
}

/* ---------- the player ---------- */
const store = loadLocal()
const session = {loggedIn: false, username: null, ready: false, subreddit: context.subredditName || ''}
const statsByDay = {}
const votesById = {}
const res = id => store.results[id]
const dayDone = d => DAYS[d].every(id => res(id))
const dayScore = d => DAYS[d].filter(id => res(id) && res(id).correct).length
const nextSlot = d => DAYS[d].findIndex(id => !res(id))
const streak = () => streakOf(store.done, TODAY)
const truthOf = c => CROWDS.filter(k => c.crowds[k].right)

const ci = {view: 'cover', day: TODAY, slot: 0}
const stage = $('#v3-stage')

function syncChrome() {
  const n = streak()
  const chip = $('#dv-streak')
  chip.hidden = n < 1
  chip.textContent = `🔥 ${n}`
  chip.title = `${n}-day streak`
  chip.setAttribute('aria-label', `${n}-day streak`)
  // the day on screen: an archive day while it is being played, otherwise today
  $('#dv-day').textContent = `#${(['question', 'reveal', 'day'].includes(ci.view) ? ci.day : TODAY) + 1}`
}

/** Save an answer to the player's Reddit account, and fetch how the community voted. */
async function pushResult(id) {
  const rsp = await api('POST', Endpoint.Result, {id, pick: store.results[id].pick})
  if (!rsp || rsp.error) return
  if (rsp.votes) { votesById[id] = rsp.votes; paintVotes(id) }
  if (!rsp.state || !rsp.state.results[id]) return // logged out: the browser copy is the only one
  store.results = {...store.results, ...rsp.state.results}
  store.done = {...store.done, ...rsp.state.done}
  store.commented = {...rsp.state.commented}
  saveLocal(store)
  const d = DAYS.findIndex(ids => ids.includes(id))
  if (rsp.stats) {
    statsByDay[d] = rsp.stats
    if (ci.view === 'day' && ci.day === d) paintCommunity(d)
  }
  syncChrome()
}

/* ---------- shared bits ---------- */
// Played questions: gold box with a green tick (right) or red cross (wrong).
const dayPips = d => `<div class="ch-pips" aria-label="Questions played">${DAYS[d].map((id, n) => {
      const r = res(id)
      if (!r) return `<span class="ch-pip">${n + 1}</span>`
      return `<span class="ch-pip ci-pip ${r.correct ? 'ok' : 'no'}" title="Question ${n + 1}: ${r.correct ? 'right' : 'wrong'}"><i class="ch-ic">${r.correct ? ICON_CHECK : ICON_X}</i></span>`
    }).join('')}</div>`

// Which crowds the player read right, and why any were missed.
const missedCrowds = (c, r) => CROWDS.filter(k => r.pick.includes(k) !== c.crowds[k].right)
function checksHtml(c, r) {
  const miss = missedCrowds(c, r)
  const head = miss.length === 0 ? 'You read all three crowds right' : `You misread ${listOf(miss.map(k => CROWD_SHORT[k]))}`
  const chips = CROWDS.map(k => {
    const ok = !miss.includes(k)
    return `<span class="ci-chip ${ok ? 'ok' : 'no'}">${crowdIcon(k)}<span>${CROWD_SHORT[k]}</span><i class="ch-ic">${ok ? ICON_CHECK : ICON_X}</i></span>`
  }).join('')
  const why = miss.map(k => {
    const cr = c.crowds[k]
    return r.pick.includes(k)
      ? `<b>${CROWD_SHORT[k]}</b> had ${esc(cr.pick_short)} #1, but you ticked it.`
      : `<b>${CROWD_SHORT[k]}</b> had ${esc(c.winner_short)} #1, but you didn't tick it.`
  }).join(' ')
  return `<div class="ci-checks ${miss.length ? 'no' : 'ok'}">
      <span class="ci-checks-head">${head}</span>
      <span class="ci-chips">${chips}</span>
      ${why ? `<span class="ci-why">${why}</span>` : ''}
    </div>`
}

/** Bar widths are set from script, so the markup carries no inline styles. */
function paintBars(scope, animate) {
  const bars = scope.querySelectorAll('.v3-bar-fill[data-scale], .dv-vote-fill[data-scale]')
  const set = () => bars.forEach(b => { b.style.transform = `scaleX(${b.dataset.scale})` })
  if (!animate) return set()
  bars.forEach(b => { b.style.transform = 'scaleX(0)' })
  requestAnimationFrame(() => requestAnimationFrame(set))
  setTimeout(set, 400) // rAF doesn't fire in a hidden frame
}

function go(view, extra = {}) {
  clearScheduled()
  gen++
  Object.assign(ci, {view}, extra)
  void show().then(() => window.scrollTo(0, 0))
}

async function playDay(d) {
  if (d > TODAY) return
  if (!(await ready(d))) return
  const s = nextSlot(d)
  if (s < 0) return go('day', {day: d})
  go('question', {day: d, slot: s})
}

/** Render the current view once the questions it needs have arrived. */
async function show() {
  const view = ci.view, my = gen
  const need = view === 'archive' ? -1 : view === 'cover' ? TODAY : ci.day
  if (need >= 0 && !(await ready(need))) return
  if (ci.view !== view || gen !== my) return // the player moved on while it loaded
  render()
}

function render() {
  syncChrome()
  if (ci.view === 'question' || ci.view === 'reveal') {
    return res(DAYS[ci.day][ci.slot]) ? renderReveal(false) : renderQuestion()
  }
  if (ci.view === 'day') return renderDay()
  if (ci.view === 'archive') return renderArchive()
  return renderCover()
}

/* ---------- Cover ---------- */
function renderCover() {
  const d = TODAY, s = nextSlot(d), started = DAYS[d].some(res)
  const primary = s < 0 ? "See today's results →" : started ? `Continue: question ${s + 1} of ${DAYS[d].length} →` : "Play today's questions →"
  const n = streak()
  stage.innerHTML = `
      <section class="v3-panel ch-cover ci-cover">
        <div class="v3-kicker ch-cover-kick"><span>Called It #${d + 1}</span><span>${fmtDay(d, true)}</span></div>
        <img class="ch-logo ci" src="${LOGO}" alt="Called It" width="420" height="452">
        <h1 class="ch-catch">Three crowds. One result. Who called it?</h1>
        <p class="ch-sub">A Reddit thread, a prediction market and the newspapers, all before the result. Tick every crowd that got it right, then see what each one said.</p>
        ${started ? dayPips(d) : ''}
        <div class="ch-cover-btns">
          <button type="button" class="v3-cta primary-action" id="ci-play">${primary}</button>
          <div class="ch-cover-row">
            <button type="button" class="v3-cta ghost" id="ci-rules">How to play</button>
            <button type="button" class="v3-cta ghost" id="ci-archive">Archive</button>
          </div>
        </div>
        <p class="dv-cover-note">${n > 0 ? `🔥 ${n}-day streak. ` : ''}${s < 0 && !isLastDay() ? `New questions in ${fmtWait(msToNextDay())}.` : 'Today: ' + DAYS[d].map(id => esc(cat(id))).join(' · ') + '.'}</p>
      </section>`
  $('#ci-play').onclick = () => playDay(d)
  $('#ci-rules').onclick = openRules
  $('#ci-archive').onclick = () => go('archive')
}

/* ---------- Question: pick the crowds, then lock in ---------- */
function crowdSub(k, c) {
  const cr = c.crowds[k]
  if (k === 'reddit') return esc(cr.label)
  if (k === 'market') return `${fmtMoney(cr.volume)} traded on this question`
  return esc(cr.items.map(p => p.paper.replace(/^The /, '')).join(' · '))
}
const kicker = c => `<div class="v3-kicker"><span>Question ${ci.slot + 1} of ${DAYS[ci.day].length} · ${esc(c.category)}</span><span>${ci.day === TODAY ? 'Today' : 'Archive · ' + fmtDay(ci.day, false)}</span></div>`

function renderQuestion() {
  const id = DAYS[ci.day][ci.slot], c = byId[id]
  const snap = c.crowds.market
  stage.innerHTML = `
      <div class="v3-called-grid" data-pre="true">
        <section class="v3-panel v3-ci-brief">
          ${kicker(c)}
          <div class="v3-ci-setup">${c.setup_html}</div>
          <div class="dv-framing">${esc(c.framing)}</div>
          <div class="v3-prompt">${esc(c.question)}</div>
          <p class="v3-ask-hint">Tick every crowd that had ${esc(c.winner_short)} #1. You only see what they said after you lock in.</p>
          <div class="v3-desk-lock">
            <button type="button" class="v3-cta primary-action" id="ci-lock-desk" disabled>Pick a crowd to lock in</button>
          </div>
        </section>

        <section aria-label="Choose crowds">
          <div class="dv-asof">The three crowds, as of ${esc(fmtDate(snap.snapshot_utc))}</div>
          <div class="v3-crowds-row">
            ${CROWDS.map(k => `
              <button type="button" class="v3-opt" data-k="${k}" aria-pressed="false">
                <div class="v3-opt-top">
                  ${crowdIcon(k)}
                  <span class="v3-check">${ICON_CHECK}</span>
                </div>
                <div class="v3-opt-body">
                  <div class="v3-opt-title">${CROWD_TITLE[k]}</div>
                  <div class="v3-opt-sub">${crowdSub(k, c)}</div>
                </div>
              </button>`).join('')}
          </div>
          <div class="v3-quick-row">
            <button type="button" class="v3-quick" id="ci-all" aria-pressed="false">
              <span>All three</span>
              <span class="v3-check dv-check-sm">${ICON_CHECK}</span>
            </button>
            <button type="button" class="v3-quick" id="ci-none" aria-pressed="false">
              <span>None of them</span>
              <span class="v3-radio"><i></i></span>
            </button>
          </div>
          <div class="v3-mob-only v3-mob-sticky-bar">
            <button type="button" class="v3-cta primary-action" id="ci-lock-mob" disabled>Pick a crowd to lock in</button>
          </div>
        </section>
      </div>`

  const sel = new Set()
  const optBtns = [...stage.querySelectorAll('.v3-opt')]
  const allBtn = $('#ci-all'), noneBtn = $('#ci-none')
  const lockBtns = [$('#ci-lock-desk'), $('#ci-lock-mob')]

  const syncUI = () => {
    const allOn = CROWDS.every(k => sel.has(k))
    const noneOn = sel.has(NONE)
    optBtns.forEach(b => b.setAttribute('aria-pressed', String(sel.has(b.dataset.k))))
    allBtn.setAttribute('aria-pressed', String(allOn))
    noneBtn.setAttribute('aria-pressed', String(noneOn))
    const lbl = sel.size === 0 ? 'Pick a crowd to lock in' : allOn ? 'Lock in: All three crowds' : 'Lock in: ' + names([...sel])
    lockBtns.forEach(btn => { btn.disabled = sel.size === 0; btn.textContent = lbl })
  }
  optBtns.forEach(b => b.onclick = () => {
    const k = b.dataset.k
    sel.delete(NONE)
    sel.has(k) ? sel.delete(k) : sel.add(k)
    syncUI()
  })
  allBtn.onclick = () => {
    const allOn = CROWDS.every(k => sel.has(k))
    sel.clear()
    if (!allOn) CROWDS.forEach(k => sel.add(k))
    syncUI()
  }
  noneBtn.onclick = () => {
    const noneOn = sel.has(NONE)
    sel.clear()
    if (!noneOn) sel.add(NONE)
    syncUI()
  }
  lockBtns.forEach(btn => btn.onclick = () => {
    if (!sel.size || res(id)) return
    const pick = sel.has(NONE) ? [NONE] : CROWDS.filter(k => sel.has(k))
    store.results[id] = {pick, correct: isCorrect(pick, truthOf(c)), at: new Date().toISOString()}
    if (dayDone(ci.day) && !store.done[ci.day]) store.done[ci.day] = new Date().toISOString().slice(0, 10)
    saveLocal(store)
    void pushResult(id)
    ci.view = 'reveal'
    syncChrome()
    window.scrollTo(0, 0)
    renderReveal(true)
  })
}

/* ---------- Reveal: each crowd's card opens with its bars and sources ---------- */
function barRow(k, c, cr, d, sealed) {
  const isWin = d.name === c.winner
  const scale = Math.max(d.share > 0 ? 0.02 : 0, Math.min(1, d.share / 100))
  const val = k === 'papers' ? `${d.count}/${cr.items.length}` : k === 'market' ? pct(d.share / 100) : `${d.share}%`
  return `<div class="v3-bar-row ${isWin ? 'win' : ''}">
        <span class="v3-nm" title="${esc(d.display_name)}"><span>${esc(d.display_name)}</span>${isWin ? '<span class="v3-won-tag">WON</span>' : ''}</span>
        <span class="v3-track"><b class="v3-bar-fill"${sealed ? '' : ` data-scale="${scale.toFixed(3)}"`}></b></span>
        <span class="v3-val">${sealed ? '—' : val}</span>
      </div>`
}

function cardHtml(k, c, pick, sealed) {
  const cr = c.crowds[k]
  const picked = pick.includes(k)
  const right = cr.right
  const cardCls = sealed ? 'is-sealed' : `is-unlocked ${picked ? (right ? 'player-good' : 'player-bad') : (right ? 'player-missed' : '')}`
  const pickBadge = picked
    ? '<span class="v3-badge pick">Ticked</span>'
    : (!sealed && right ? '<span class="v3-badge missed-pick">Not ticked</span>' : '')
  const verdict = sealed ? '' : `<span class="v3-badge ${right ? 'ci-called' : 'ci-missed'}">${right ? 'Called it' : 'Missed'}</span>`

  // The card shows the top bars (always with the winner's); the rest open with the sources.
  let shown = cr.dist.slice(0, BARS_SHOWN)
  const win = cr.dist.find(d => d.name === c.winner)
  if (win && !shown.includes(win)) shown = [...cr.dist.slice(0, BARS_SHOWN - 1), win]
  const rest = cr.dist.filter(d => !shown.includes(d))
  const restHtml = rest.length ? `<div class="v3-bars dv-rest">${rest.map(d => barRow(k, c, cr, d, false)).join('')}</div>` : ''

  let evidence = ''
  if (!sealed) {
    if (k === 'reddit') {
      evidence = `
          <details class="v3-drawer dv-src">
            <summary><span>${cr.backers} commenters in ${esc(cr.label)}</span><span>▾</span></summary>
            ${restHtml}
            <p class="v3-src-line">From <a href="${esc(cr.url)}">“${esc(cr.source_title)}” ↗</a>. Comments posted before the result, each counted as 1 plus its upvotes.</p>
            <div class="v3-ev-list">
              ${cr.quotes.map(q => { const body = unmd(q.body.trim()).replace(/\s+/g, ' '); return `<blockquote class="v3-ev-quote">“${esc(body.slice(0, 170))}${body.length > 170 ? '…' : ''}” <a href="${esc(q.url)}">Upvotes: ${q.score} ↗</a></blockquote>` }).join('')}
            </div>
          </details>`
    } else if (k === 'market') {
      // No link out to the market: it is credited in plain text.
      const credit = `Polymarket price on ${esc(fmtDate(cr.snapshot_utc))} · “${esc(cr.source_title)}” · ${fmtMoney(cr.volume)} traded`
      evidence = rest.length
        ? `<details class="v3-drawer dv-src dv-src-market"><summary><span>${credit} · all ${cr.dist.length} options</span><span>▾</span></summary>${restHtml}<p class="v3-src-line">Yes price per option on ${esc(cr.snapshot_label)}. Each option trades separately, so the prices need not add up to 100%.</p></details>`
        : `<p class="v3-src-line dv-credit">${credit}</p>`
    } else {
      evidence = `
          <details class="v3-drawer dv-src">
            <summary><span>${cr.items.length} papers' last calls before the result</span><span>▾</span></summary>
            ${restHtml}
            <div class="v3-ev-list">
              ${cr.items.map(p => {
                const cls = p.call === c.winner ? 'ok' : p.call === 'Too close to call' ? 'meh' : 'bad'
                const hl = p.url ? `<a class="v3-ev-paper-hl" href="${esc(p.url)}">${esc(p.headline)} ↗</a>` : `<span class="v3-ev-paper-hl">${esc(p.headline)}</span>`
                return `<div class="v3-ev-paper">
                  <span class="v3-ev-paper-name">${esc(p.paper)}</span>
                  <span class="v3-ev-paper-call ${cls}">Called: ${esc(p.call_short)}</span>
                  ${hl}
                  <span class="v3-ev-paper-meta">${p.quote ? `“${esc(p.quote)}” · ` : ''}${esc(niceDate(p.date))}</span>
                </div>`
              }).join('')}
            </div>
          </details>`
    }
  }

  return `
      <article class="v3-card ${k} ${cardCls}" data-crowd="${k}">
        <div class="v3-card-head">
          <div class="v3-card-id">
            ${crowdIcon(k)}
            <div>
              <div class="v3-opt-title">${CROWD_TITLE[k]}</div>
              <div class="v3-opt-sub">${sealed ? 'Opening…' : `#1 pick: <b>${esc(cr.pick_short)}</b>`}</div>
            </div>
          </div>
          <div class="v3-card-badges">${pickBadge}${verdict}</div>
        </div>
        <div class="v3-bars">${shown.map(d => barRow(k, c, cr, d, sealed)).join('')}</div>
        ${evidence}
      </article>`
}

function howBuilt(c) {
  const r = c.crowds.reddit, m = c.crowds.market
  return `<details class="v3-how"><summary>How this question was built</summary>
      <p><b>Reddit:</b> ${esc(r.why)} Comments naming a winner before the result were labelled by hand and counted as 1 plus their upvotes.<br>
      <b>Prediction market:</b> Polymarket's public Yes price per option at ${esc(m.snapshot_utc.replace('T', ' ').replace(':00Z', ' UTC'))}.<br>
      <b>Newspapers:</b> each paper's last forecast or front-runner call before the result.<br>
      A crowd called it if the winner was its #1 pick.</p></details>`
}

/** "How players here voted": the community as a fourth crowd. Shown once the answer is locked in. */
function paintVotes(id) {
  const box = $('#dv-votes')
  if (!box || box.dataset.id !== id) return
  const v = votesById[id]
  if (!v) { box.innerHTML = ''; return }
  const sub = session.subreddit ? `r/${esc(session.subreddit)}` : 'this community'
  if (v.n < 1) { box.innerHTML = `<p class="dv-note">Nobody in ${sub} has answered this one yet.</p>`; return }
  const share = n => Math.round((100 * n) / v.n)
  const cell = (label, n) => `<div class="dv-vote"><span class="dv-vote-val">${share(n)}%</span><span class="dv-vote-nm">${label}</span><span class="dv-vote-track"><b class="dv-vote-fill" data-scale="${(n / v.n).toFixed(3)}"></b></span></div>`
  box.innerHTML = `
      <div class="v3-kicker"><span>How players here voted</span><span>${v.n} ${v.n === 1 ? 'player' : 'players'}</span></div>
      ${v.n === 1 && session.loggedIn && res(id)
        ? `<p class="dv-note">You are the first in ${sub} to answer this one.</p>`
        : `<div class="dv-vote-grid">${CROWDS.map(k => cell(CROWD_SHORT[k], v[k])).join('')}${cell('None', v.neither)}</div>
           <p class="dv-note">${v.right} of ${v.n} ticked exactly the right crowds.</p>`}`
  paintBars(box, true)
}

function renderReveal(animate = false) {
  clearScheduled()
  gen++
  const id = DAYS[ci.day][ci.slot], c = byId[id], s = res(id)
  const right = truthOf(c)
  const anim = animate && !reducedMotion()

  const truthTxt = right.length === 0
    ? `None of the three crowds had ${esc(c.winner_short)} #1.`
    : right.length === 3
      ? `All three crowds had ${esc(c.winner_short)} #1.`
      : `Only ${listOf(right.map(k => CROWD_TITLE[k]))} had ${esc(c.winner_short)} #1.`
  const last = nextSlot(ci.day) < 0
  const nextLabel = last ? (ci.day === TODAY ? "See today's results" : "See the day's results") : `Next question (${nextSlot(ci.day) + 1} of ${DAYS[ci.day].length})`
  const nextBtn = `<button type="button" class="v3-cta primary-action" data-act="next"><span>${nextLabel} →</span></button>`
  const sources = c.story_sources.map(src => `<a href="${esc(src.url)}">${esc(src.name.replace(/\b\d{4}-\d{2}-\d{2}\b/, niceDate))} ↗</a>`).join(' · ')

  const verdictHtml = pending => pending
    ? `<div class="v3-verdict" id="ci-verdict-box">
          <div class="v3-verdict-row">
            <span class="v3-verdict-title">Opening the crowds…</span>
            <button type="button" class="v3-cta ghost auto dv-skip" id="ci-skip">Skip</button>
          </div>
          <p class="v3-verdict-sub">You locked in: <b>${esc(names(s.pick))}</b></p>
        </div>`
    : `<div class="v3-verdict ${s.correct ? 'tier-ok' : 'tier-rare'}${anim ? ' ci-verdict-in' : ''}" id="ci-verdict-box">
          <div class="v3-verdict-row">
            <span class="v3-verdict-title">${s.correct ? 'You called it.' : 'Not this time.'}</span>
            <span class="v3-verdict-pts">${s.correct ? '+1 pt' : '0 pts'}</span>
          </div>
          <p class="v3-verdict-sub">${truthTxt} <span class="dv-muted">You locked in: ${esc(names(s.pick))}.</span></p>
          ${checksHtml(c, s)}
        </div>`

  // Three blocks: verdict (a), the crowds (b), what happened next + the community (c).
  // Side by side on wide frames (a and c left, b right); on phones b comes straight after the verdict.
  stage.innerHTML = `
      <div class="v3-called-grid dv-reveal" data-pre="false">
        <section class="v3-panel v3-ci-brief dv-a">
          ${kicker(c)}
          <p class="dv-q-sm">${esc(c.question)}</p>
          <div id="ci-verdict-mount">${verdictHtml(anim)}</div>
        </section>

        <section class="dv-b" aria-label="What each crowd said">
          <div class="v3-compare-stack" id="ci-stack">
            ${CROWDS.map(k => cardHtml(k, c, s.pick, anim)).join('')}
          </div>
        </section>

        <section class="dv-c">
          <div class="v3-funfact${anim ? ' dv-hide' : ''}" id="ci-funfact">
            <div class="v3-funfact-tag">After the result</div>
            <div>${c.fun_fact_html} <span class="dv-srcs">(${sources})</span></div>
          </div>
          <div class="dv-next-desk">${nextBtn}</div>
          <div class="dv-votes" id="dv-votes" data-id="${esc(id)}" aria-live="polite"></div>
          ${howBuilt(c)}
        </section>
        <div class="v3-mob-only v3-mob-sticky-bar dv-next-mob">${nextBtn}</div>
      </div>`

  const advance = () => {
    if (last) return go('day', {day: ci.day})
    go('question', {slot: nextSlot(ci.day)})
  }
  // No auto-advance: the player moves on when they're ready.
  stage.querySelectorAll('[data-act="next"]').forEach(b => { b.onclick = advance })

  paintVotes(id)
  if (!votesById[id]) {
    api('GET', `${Endpoint.Votes}?id=${encodeURIComponent(id)}`).then(rsp => {
      if (!rsp || rsp.error || votesById[id]) return
      votesById[id] = rsp.votes
      paintVotes(id)
    })
  }

  const openCrowd = k => {
    const old = stage.querySelector(`.v3-card[data-crowd="${k}"]`)
    if (!old) return
    const wrap = document.createElement('div')
    wrap.innerHTML = cardHtml(k, c, s.pick, false)
    const fresh = wrap.firstElementChild
    old.replaceWith(fresh)
    paintBars(fresh, true)
  }
  const settle = () => {
    const vm = $('#ci-verdict-mount')
    if (vm) vm.innerHTML = verdictHtml(false)
    const ff = $('#ci-funfact')
    if (ff) ff.classList.remove('dv-hide')
  }

  if (!anim) { paintBars(stage, false); return }
  const skip = $('#ci-skip')
  if (skip) skip.onclick = () => { clearScheduled(); CROWDS.forEach(openCrowd); settle() }
  // The cards open one by one, then the verdict lands.
  after(250, () => openCrowd('reddit'))
  after(750, () => openCrowd('market'))
  after(1250, () => openCrowd('papers'))
  after(1750, settle)
}

/* ---------- Day results ---------- */
function shareText(d) {
  const squares = DAYS[d].map(id => squareFor(res(id) ? res(id).correct : undefined)).join('')
  return `Called It #${d + 1} ${squares}\n${dayScore(d)}/${DAYS[d].length} called right`
}

function renderDay() {
  const d = ci.day, done = dayDone(d), score = dayScore(d), s = nextSlot(d)
  const share = shareText(d)
  const n = streak()
  stage.innerHTML = `
      <section class="v3-panel ch-day ci-day">
        <div class="v3-kicker"><span>Called It #${d + 1} · ${dayLabel(d)}</span><span>${fmtDay(d, true)}</span></div>
        <div class="ch-day-hero">
          <img class="ch-logo sm" src="${LOGO}" alt="">
          <div>
            <div class="ch-big">${score}<span>/${DAYS[d].length} called right</span></div>
            ${dayPips(d)}
          </div>
        </div>
        ${done && d === TODAY ? '<p class="dv-next" id="dv-next"></p>' : ''}
        <ol class="ch-rows">
          ${DAYS[d].map((id, k) => {
            const c = byId[id], r = res(id)
            return `<li class="ch-row">
              <div class="ch-row-main">
                <span class="v3-kicker">Question ${k + 1} · ${esc(c.category)}</span>
                <b>${esc(c.question)}</b>
                <span class="ch-row-you">${r ? `You: ${esc(names(r.pick))} · Answer: ${esc(names(truthOf(c)))}` : 'Not played yet'}</span>
                ${r ? checksHtml(c, r) : ''}
                ${r ? `<span class="ch-row-srcs">
                  <button type="button" class="ch-linkbtn" data-slot="${k}">See the three crowds →</button>
                  <a class="ch-row-link" href="${esc(c.crowds.reddit.url)}">${esc(c.crowds.reddit.label)} thread ↗</a>
                </span>` : ''}
              </div>
              <span class="ch-row-up">${!r ? '–' : r.correct ? `<i class="ch-ic ok">${ICON_CHECK}</i>` : `<i class="ch-ic no">${ICON_X}</i>`}</span>
            </li>`
          }).join('')}
        </ol>
        ${done ? `<div class="v3-share-box">
          <pre class="v3-share-pre">${esc(share)}</pre>
          <button type="button" class="v3-cta primary-action auto" id="ci-copy">Share</button>
        </div>
        <div class="dv-comment" id="dv-comment"></div>
        <div class="dv-community" id="dv-community" aria-live="polite"></div>` : ''}
        <div class="v3-btn-row dv-day-btns">
          ${s >= 0 ? `<button type="button" class="v3-cta" id="ci-cont">Play question ${s + 1} →</button>` : `<button type="button" class="v3-cta" id="ci-arch">${TODAY > 0 ? 'Play the archive →' : 'See the archive →'}</button>`}
          <button type="button" class="v3-cta ghost auto" id="ci-home">Called It home</button>
        </div>
      </section>`

  if ($('#ci-copy')) $('#ci-copy').onclick = e => {
    const ok = copyText(share)
    e.currentTarget.textContent = ok ? 'Copied' : 'Share'
    if (ok) toast('Result copied. Paste it anywhere.')
  }
  stage.querySelectorAll('[data-slot]').forEach(b => { b.onclick = () => go('reveal', {day: d, slot: Number(b.dataset.slot)}) })
  if ($('#ci-cont')) $('#ci-cont').onclick = () => playDay(d)
  if ($('#ci-arch')) $('#ci-arch').onclick = () => go('archive')
  $('#ci-home').onclick = () => go('cover')

  const next = $('#dv-next')
  if (next) {
    const paint = () => {
      next.textContent = isLastDay()
        ? `That was the last day of this run. ${n > 0 ? `You finished on a ${n}-day streak.` : 'Every day is in the archive.'}`
        : `${n > 0 ? `🔥 ${n}-day streak. ` : ''}Called It #${TODAY + 2} opens in ${fmtWait(msToNextDay())} (midnight UTC).`
    }
    paint()
    const my = gen
    const iv = setInterval(() => { if (my !== gen || !document.body.contains(next)) return clearInterval(iv); paint() }, 30_000)
  }
  if (done) {
    paintComment(d)
    paintCommunity(d)
    if (!statsByDay[d]) {
      api('GET', `${Endpoint.Stats}?day=${d}`).then(rsp => {
        if (!rsp || rsp.error) return
        statsByDay[d] = rsp.stats
        if (ci.view === 'day' && ci.day === d) paintCommunity(d)
      })
    }
  }
}

/** How everyone else did on the day. */
function paintCommunity(d) {
  const box = $('#dv-community')
  if (!box) return
  const st = statsByDay[d]
  const loginNote = session.ready && !session.loggedIn
    ? '<p class="dv-note">You\'re playing logged out, so this result stays in this browser. <button type="button" class="ch-linkbtn" id="dv-login">Log in to Reddit</button> to keep your streak and count in the community\'s numbers.</p>'
    : ''
  if (!st || !st.players) {
    box.innerHTML = loginNote
  } else {
    const avg = (st.right / st.players).toFixed(1).replace(/\.0$/, '')
    box.innerHTML = `
      <div class="v3-kicker"><span>r/${esc(session.subreddit || 'this community')} · Called It #${d + 1}</span><span>${st.players} ${st.players === 1 ? 'player' : 'players'} finished</span></div>
      <p class="dv-avg">${st.players === 1 && session.loggedIn ? "You're the first to finish this day here." : `Average: <b>${avg}</b>/${DAYS[d].length} called right.`}</p>
      ${loginNote}`
  }
  if ($('#dv-login')) $('#dv-login').onclick = promptLogin
}

/** "Comment my result": always the player's own choice, on its own button. */
function paintComment(d) {
  const box = $('#dv-comment')
  if (!box) return
  if (!session.loggedIn) { box.innerHTML = ''; return }
  const url = store.commented[d]
  if (url) {
    box.innerHTML = `<p class="dv-note">Your result is in the comments. <a href="${esc(url)}">View your comment ↗</a></p>`
    return
  }
  box.innerHTML = '<button type="button" class="v3-cta ghost" id="dv-comment-open">💬 Comment my result</button>'
  $('#dv-comment-open').onclick = () => {
    const line = shareText(d).replace(/\n/g, ' · ')
    box.innerHTML = `
      <form class="dv-comment-form" id="dv-comment-form">
        <label class="v3-kicker" for="dv-msg">Comment on this post as u/${esc(session.username || 'you')}</label>
        <textarea id="dv-msg" maxlength="300" rows="2" placeholder="Which crowd did you trust? (optional, and no answers please)"></textarea>
        <pre class="v3-share-pre">${esc(line)}</pre>
        <div class="v3-btn-row">
          <button type="submit" class="v3-cta" id="dv-post">Post comment</button>
          <button type="button" class="v3-cta ghost auto" id="dv-cancel">Cancel</button>
        </div>
        <p class="dv-note" id="dv-comment-note">Squares and score only, so nobody is spoiled. With your own words it's a comment on the post; without, it goes under the pinned results comment.</p>
      </form>`
    $('#dv-msg').focus({preventScroll: true})
    $('#dv-cancel').onclick = () => paintComment(d)
    $('#dv-comment-form').onsubmit = async e => {
      e.preventDefault()
      const btn = $('#dv-post')
      btn.disabled = true
      btn.textContent = 'Posting…'
      const rsp = await api('POST', Endpoint.Comment, {day: d, message: $('#dv-msg').value})
      if (rsp && rsp.ok) {
        store.commented[d] = rsp.url
        saveLocal(store)
        toast('Comment posted.')
        if (ci.view === 'day' && ci.day === d) paintComment(d)
        return
      }
      btn.disabled = false
      btn.textContent = 'Post comment'
      const note = $('#dv-comment-note')
      if (note) { note.classList.add('is-error'); note.textContent = (rsp && rsp.error && rsp.error !== 'server error' ? rsp.error + ' ' : "Reddit didn't take the comment. ") + 'You can try again, or use Share to copy your result.' }
    }
  }
}

/* ---------- Archive ---------- */
function renderArchive() {
  const open = DAYS.map((_, i) => i).filter(i => i <= TODAY).reverse()
  const later = DAYS.map((_, i) => i).filter(i => i > TODAY)
  const dateCell = d => `<span class="ch-arch-date"><b>${dayDate(d).getUTCDate()}</b><small>${dayDate(d).toLocaleDateString('en-GB', {month: 'short', timeZone: 'UTC'})}</small></span>`
  stage.innerHTML = `
      <section class="v3-panel ch-archive">
        <div class="v3-kicker"><span>Called It archive</span><span>${open.length} ${open.length === 1 ? 'day' : 'days'} open · ${later.length} to come</span></div>
        <h2 class="ch-arch-h">Every day of this run</h2>
        <div class="ch-arch-list">
          ${open.map(d => {
            const done = dayDone(d), started = DAYS[d].some(res)
            return `<button type="button" class="ch-arch-day ${d === TODAY ? 'today' : ''}" data-day="${d}">
              ${dateCell(d)}
              <span class="ch-arch-main">
                <span class="v3-kicker">Called It #${d + 1} · ${dayLabel(d)}</span>
                <span class="ch-arch-cats">${DAYS[d].map(id => esc(cat(id))).join(' · ')}</span>
                ${started ? dayPips(d) : ''}
              </span>
              <span class="ch-arch-state ${done ? 'done' : ''}">${done ? `${dayScore(d)}/${DAYS[d].length} right` : started ? 'Continue →' : 'Play →'}</span>
            </button>`
          }).join('')}
          ${later.map((d, i) => `<div class="ch-arch-day locked" aria-disabled="true">
              ${dateCell(d)}
              <span class="ch-arch-main">
                <span class="v3-kicker">Called It #${d + 1} · ${dayLabel(d)}</span>
                <span class="ch-arch-cats">${DAYS[d].map(id => esc(cat(id))).join(' · ')}</span>
              </span>
              <span class="ch-arch-state">🔒 ${i === 0 ? `Opens in ${fmtWait(msToNextDay())}` : 'Locked'}</span>
            </div>`).join('')}
        </div>
        <p class="dv-note">A new day opens at midnight UTC. Only days played on their own date count towards your streak.</p>
        <div class="v3-btn-row"><button type="button" class="v3-cta ghost auto" id="ci-home">← Called It home</button></div>
      </section>`
  stage.querySelectorAll('[data-day]').forEach(b => { b.onclick = () => playDay(Number(b.dataset.day)) })
  $('#ci-home').onclick = () => go('cover')
}

/* ---------- How to play ---------- */
function howHtml() {
  // The worked example never spoils a question: it only appears for one the player has already answered.
  const playedId = DAYS.slice(0, TODAY + 1).flat().reverse().find(id => res(id) && byId[id])
  const c = playedId ? byId[playedId] : null
  const example = c ? `
      <figure class="hw-sample dv-example">
        <div class="hw-top"><span class="v3-kicker">A question you've played · ${esc(c.category)}</span></div>
        <div class="hw-body">
          <p class="hw-q">${esc(c.question)}</p>
          <div class="hw-crowds">${CROWDS.map(k => {
            const cr = c.crowds[k], top = cr.dist[0]
            const txt = k === 'papers' ? `${esc(top.short_name)} ${top.count}/${cr.items.length}` : `${esc(top.short_name)} ${Math.round(top.share)}%`
            return `<div class="hw-crowd dv-ex-row ${cr.right ? 'is-right' : 'is-wrong'}">
              <span class="who">${crowdIcon(k)}<span class="nm">${CROWD_SHORT[k]}</span></span>
              <span class="dv-ex-pick">#1: ${txt}</span>
              <span class="dv-ex-res">${cr.right ? 'Called it' : 'Missed'}</span>
            </div>`
          }).join('')}</div>
          <p class="dv-note">Right answer: <b>${esc(names(truthOf(c)))}</b>.</p>
        </div>
      </figure>` : ''
  return `<section class="hw in-modal called dv-how" aria-label="How Called It works">
      <div class="hw-text">
        <p class="v3-kicker">Called It · how it works</p>
        <h2 class="hw-h">Who saw it coming?</h2>
        <p class="hw-intro">Every question is a real event that has already happened. Before it did, three crowds made their call.</p>
        <ul class="dv-crowd-list">
          <li>${crowdIcon('reddit')}<span><b>Reddit.</b> Predictions in the topic's own subreddit, counted with their upvotes.</span></li>
          <li>${crowdIcon('market')}<span><b>Prediction market.</b> The price of each outcome at a fixed moment before the result.</span></li>
          <li>${crowdIcon('papers')}<span><b>Newspapers.</b> Each paper's last call before the result.</span></li>
        </ul>
        <ol class="hw-steps called">
          <li><div><b>Read what happened</b></div></li>
          <li><div><b>Tick every crowd whose #1 pick was right</b><span>Or “None of them” if nobody saw it coming.</span></div></li>
          <li><div><b>Lock in to open the crowds</b><span>You score a point only if you ticked exactly the right ones.</span></div></li>
        </ol>
        <ul class="hw-notes">
          <li>${DAYS[TODAY].length} new questions every day at midnight UTC. Missed a day? It's in the Archive.</li>
          <li>🔥 Finish all three on the day to build a streak.</li>
          <li>Every bar comes with its source: the Reddit thread, the market and each paper's article.</li>
        </ul>
      </div>
      ${example}
    </section>`
}

function openRules() {
  const dlg = $('#rules-dlg')
  $('#rules-body').innerHTML = howHtml()
  dlg.showModal()
  dlg.scrollTop = 0
}

/* ---------- wiring ---------- */
$('#rules-btn').onclick = openRules
$('#rules-close').onclick = () => $('#rules-dlg').close()
$('#rules-dlg').onclick = e => { if (e.target === $('#rules-dlg')) $('#rules-dlg').close() }
$('#home-btn').onclick = () => go('cover')

// Source links (Reddit threads and comments, newspaper articles) open through Reddit, not inside the game's frame.
document.addEventListener('click', e => {
  const a = e.target instanceof Element ? e.target.closest('a[href]') : null
  if (!a) return
  const href = a.getAttribute('href')
  if (!/^https?:\/\//.test(href)) return
  e.preventDefault()
  openLink(href)
})

// First paint from the browser's copy, then the player's saved results from the server.
if (dayDone(TODAY)) ci.view = 'day'
void show()

api('GET', Endpoint.Init).then(async rsp => {
  session.ready = true
  if (!rsp || rsp.error) { if (ci.view === 'day') paintCommunity(ci.day); return }
  session.loggedIn = rsp.loggedIn
  session.username = rsp.username
  const idle = ci.view === 'cover' || ci.view === 'day' || ci.view === 'archive'
  const dayMoved = rsp.today !== TODAY
  if (inDevvit || !location.search.includes('today=')) TODAY = rsp.today
  statsByDay[TODAY] = rsp.stats
  const unsent = mergeServer(store, rsp)
  if (idle) {
    const emptied = ci.view === 'day' && !DAYS[ci.day].some(res) // results were cleared on the server
    if (dayMoved || emptied || ci.view === 'cover') { ci.day = TODAY; ci.view = dayDone(TODAY) ? 'day' : 'cover' }
    await show()
  } else syncChrome()
  for (const id of unsent) await pushResult(id) // answers given while logged out, now saved to the account
})
