/** Thin wrappers over the Devvit client, safe to call outside Reddit (local QA). */
import {
  context as devvitContext,
  navigateTo,
  requestExpandedMode,
  showLoginPrompt,
  showToast,
} from '@devvit/web/client'

export const inDevvit = Boolean(globalThis.devvit)
export const context = devvitContext ?? {}

/** Open a source link (a Reddit thread or comment, or a newspaper article) through Reddit. */
export function openLink(url) {
  if (inDevvit) {
    try {
      navigateTo(url)
      return
    } catch (err) {
      console.error(err)
    }
  }
  window.open(url, '_blank', 'noopener')
}

export function toast(text) {
  if (!inDevvit) return
  try {
    showToast(text)
  } catch (err) {
    console.error(err)
  }
}

export function promptLogin() {
  try {
    showLoginPrompt()
  } catch (err) {
    console.error(err)
  }
}

/** Open the full game from the inline post. Must be called from a real click. */
export function openGame(event) {
  if (inDevvit) {
    requestExpandedMode(event, 'game', {title: 'Called It'})
    return
  }
  location.href = 'game.html' + location.search
}

/** Call a server endpoint. Returns the JSON body, or null if the call failed. */
export async function api(method, path, body) {
  const ctl = new AbortController()
  const timer = setTimeout(() => ctl.abort(), 10_000)
  try {
    const rsp = await fetch(path, {
      method,
      headers: body
        ? {Accept: 'application/json', 'Content-Type': 'application/json'}
        : {Accept: 'application/json'},
      body: body ? JSON.stringify(body) : undefined,
      signal: ctl.signal,
    })
    const json = await rsp.json().catch(() => null)
    if (!rsp.ok) {
      console.error(`${path}: HTTP ${rsp.status}`, json)
      return json && json.error ? {error: json.error} : null
    }
    return json
  } catch (err) {
    console.error(`${path}: ${err instanceof Error ? err.message : err}`)
    return null
  } finally {
    clearTimeout(timer)
  }
}

/** Copy text from inside the post's frame, where the async clipboard API is often blocked. */
export function copyText(text) {
  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.className = 'dv-offscreen'
    document.body.append(ta)
    ta.select()
    const ok = document.execCommand('copy')
    ta.remove()
    if (ok) return true
  } catch (_) {
    /* fall through */
  }
  if (navigator.clipboard) {
    navigator.clipboard.writeText(text).catch(() => {})
    return true
  }
  return false
}

/* ---------- the player's saved results ---------- */

const LS_KEY = 'calledit_v1'
const empty = () => ({user: null, epoch: null, results: {}, done: {}, commented: {}})

/** Results kept in the browser: the only copy for logged-out players, a cache for the rest. */
export function loadLocal() {
  try {
    return Object.assign(empty(), JSON.parse(localStorage.getItem(LS_KEY) || '{}'))
  } catch (_) {
    return empty()
  }
}

export function saveLocal(store) {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(store))
  } catch (_) {
    /* private mode or storage blocked: play on without saving */
  }
}

/**
 * Fold the server's copy into the local one. The server wins for anything it
 * has. Results played while logged out are kept and returned as `unsent`, so
 * they can be saved to the account. Another account's leftovers are dropped.
 */
export function mergeServer(store, rsp) {
  if (!rsp || !rsp.loggedIn) return []
  // A different epoch means the player's results were cleared on the server: the browser's copy goes too.
  const sameEpoch = (store.epoch ?? null) === (rsp.state.epoch ?? null)
  const mine = sameEpoch && (store.user === null || store.user === rsp.username)
  const local = mine ? store.results : {}
  const unsent = Object.keys(local).filter(id => !rsp.state.results[id])
  store.results = {...local, ...rsp.state.results}
  store.done = {...(mine ? store.done : {}), ...rsp.state.done}
  store.commented = {...rsp.state.commented}
  store.user = rsp.username
  store.epoch = rsp.state.epoch ?? null
  saveLocal(store)
  return unsent
}
