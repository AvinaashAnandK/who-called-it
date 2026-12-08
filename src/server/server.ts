import {once} from 'node:events'
import type {IncomingMessage, ServerResponse} from 'node:http'
import {context, reddit, redis} from '@devvit/web/server'
import type {
  PartialJsonValue,
  TriggerResponse,
  UiResponse,
} from '@devvit/web/shared'
import {
  type CommentReq,
  type CommentRsp,
  type DayStats,
  Endpoint,
  EndpointMethod,
  type ErrorRsp,
  type InitRsp,
  type PlayerState,
  type QuestionResult,
  type ResultReq,
  type ResultRsp,
  type StatsRsp,
  type Votes,
  type VotesRsp,
} from '../shared/api.ts'
import {
  bestStreakOf,
  CROWDS,
  DAYS,
  isCorrect,
  NONE,
  squareFor,
  streakOf,
  todayIndex,
} from '../shared/schedule.ts'
import answers from './answers.json'

/** Question id to the crowds that had the winner as their #1. */
const ANSWERS: Readonly<Record<string, readonly string[]>> = answers

type AnyRsp =
  | InitRsp
  | ResultRsp
  | StatsRsp
  | VotesRsp
  | CommentRsp
  | UiResponse
  | TriggerResponse
  | ErrorRsp

const POST_TITLE =
  'Called It: Reddit, the prediction market or the newspapers. Who saw it coming? Three new questions a day'
const POST_FALLBACK =
  'Called It is a daily game. Each day brings three real events, and three crowds that tried to predict them: a Reddit thread, a prediction market and the newspapers. You pick which crowds called it right, then see what each one said. Open this post in the Reddit app or on new Reddit to play.'
const PIN_TEXT =
  "Finished today's Called It? Post your result as a reply here. Squares and scores only, please: no answers, so nobody gets spoiled. Which crowd did you trust?"

/** Redis keys. Data is per subreddit install. */
const key = {
  user: (userId: string): string => `calledit:v1:user:${userId}`,
  day: (d: number): string => `calledit:v1:day:${d}`,
  votes: (id: string): string => `calledit:v1:q:${id}`,
  pin: (postId: string): string => `calledit:v1:pin:${postId}`,
  firstPost: 'calledit:v1:first-post',
}

export async function onReq(
  reqMsg: IncomingMessage,
  rspMsg: ServerResponse,
): Promise<void> {
  try {
    await route(reqMsg, rspMsg)
  } catch (err) {
    console.error(`server error; ${err instanceof Error ? err.stack : err}`)
    writeJson<ErrorRsp>(500, {error: 'server error', status: 500}, rspMsg)
  }
}

async function route(
  reqMsg: IncomingMessage,
  rspMsg: ServerResponse,
): Promise<void> {
  const url = new URL(reqMsg.url ?? '/', 'http://localhost')
  const endpoint = url.pathname.slice(1) as Endpoint
  const method = EndpointMethod[endpoint]

  let rsp: AnyRsp
  if (method !== reqMsg.method) {
    rsp = {error: 'not found', status: 404}
  } else {
    switch (endpoint) {
      case Endpoint.Init:
        rsp = await routeInit()
        break
      case Endpoint.Result:
        rsp = await routeResult(await readJson<ResultReq>(reqMsg))
        break
      case Endpoint.Stats:
        rsp = await routeStats(Number(url.searchParams.get('day')))
        break
      case Endpoint.Votes:
        rsp = await routeVotes(String(url.searchParams.get('id')))
        break
      case Endpoint.Comment:
        rsp = await routeComment(await readJson<CommentReq>(reqMsg))
        break
      case Endpoint.OnMenuNewPost:
        rsp = await routeMenuNewPost()
        break
      case Endpoint.OnMenuReset:
        rsp = await routeMenuReset()
        break
      case Endpoint.OnAppInstall:
        rsp = await routeAppInstall()
        break
      default:
        endpoint satisfies never
        rsp = {error: 'not found', status: 404}
        break
    }
  }

  writeJson<PartialJsonValue>('status' in rsp ? rsp.status : 200, rsp, rspMsg)
}

/* ---------- player state ---------- */

function emptyState(): PlayerState {
  return {results: {}, done: {}, commented: {}}
}

async function loadState(userId: string): Promise<PlayerState> {
  const raw = await redis.get(key.user(userId))
  if (!raw) return emptyState()
  try {
    return {...emptyState(), ...(JSON.parse(raw) as Partial<PlayerState>)}
  } catch {
    return emptyState()
  }
}

/** Player data is dropped 30 days after the player last answered a question. */
const KEEP_SECONDS = 60 * 60 * 24 * 30

async function saveState(userId: string, state: PlayerState): Promise<void> {
  await redis.set(key.user(userId), JSON.stringify(state))
  await redis.expire(key.user(userId), KEEP_SECONDS)
}

async function currentUsername(): Promise<string | null> {
  if (!context.userId) return null
  if (context.username) return context.username
  try {
    return (await reddit.getCurrentUsername()) ?? null
  } catch {
    return null
  }
}

function dayOf(questionId: string): number {
  return DAYS.findIndex(ids => ids.includes(questionId))
}

function dayTotals(
  state: PlayerState,
  d: number,
): {right: number; complete: boolean} {
  let right = 0
  let complete = true
  for (const id of DAYS[d] ?? []) {
    const r = state.results[id]
    if (!r) {
      complete = false
      continue
    }
    if (r.correct) right++
  }
  return {right, complete}
}

/* ---------- community numbers ---------- */

async function dayStats(d: number): Promise<DayStats> {
  const counts = await redis.hGetAll(key.day(d))
  return {
    players: Math.max(0, Number(counts?.players ?? 0)),
    right: Math.max(0, Number(counts?.right ?? 0)),
  }
}

/** How the players in this community voted on one question. */
async function votesFor(id: string): Promise<Votes> {
  const h = await redis.hGetAll(key.votes(id))
  const n = (f: string): number => Math.max(0, Number(h?.[f] ?? 0))
  return {
    n: n('n'),
    reddit: n('reddit'),
    market: n('market'),
    papers: n('papers'),
    neither: n(NONE),
    right: n('right'),
  }
}

/** Add one player's answer to a question's tally, or take it out again (`by` = -1). */
async function countVote(
  id: string,
  r: QuestionResult,
  by: 1 | -1,
): Promise<void> {
  const fields = ['n', ...r.pick, ...(r.correct ? ['right'] : [])]
  await Promise.all(fields.map(f => redis.hIncrBy(key.votes(id), f, by)))
  await redis.expire(key.votes(id), KEEP_SECONDS)
}

/* ---------- routes ---------- */

async function routeInit(): Promise<InitRsp> {
  const today = todayIndex()
  const userId = context.userId
  const [state, username] = await Promise.all([
    userId ? loadState(userId) : emptyState(),
    currentUsername(),
  ])
  return {
    loggedIn: Boolean(userId),
    username,
    today,
    now: Date.now(),
    state,
    streak: streakOf(state.done, today),
    best: bestStreakOf(state.done),
    stats: await dayStats(today),
  }
}

/** Keep only real crowds, and work out right or wrong on the server. */
function cleanResult(id: string, pick: unknown): QuestionResult | null {
  if (!Array.isArray(pick)) return null
  const crowds = CROWDS.filter(k => pick.includes(k))
  const clean = pick.includes(NONE) ? [NONE] : [...crowds]
  if (!clean.length) return null
  return {
    pick: clean,
    correct: isCorrect(clean, ANSWERS[id] ?? []),
    at: new Date().toISOString(),
  }
}

async function routeResult(req: ResultReq): Promise<ResultRsp | ErrorRsp> {
  const today = todayIndex()
  const id = String(req?.id)
  const d = dayOf(id)
  if (d < 0 || d > today) return {error: 'unknown or locked question', status: 400}
  const result = cleanResult(id, req.pick)
  if (!result) return {error: 'no crowd picked', status: 400}

  const userId = context.userId
  if (!userId) {
    // Logged-out players keep their results in the browser and aren't counted.
    return {
      ok: true,
      saved: false,
      state: emptyState(),
      streak: 0,
      best: 0,
      stats: null,
      votes: await votesFor(id),
    }
  }

  const state = await loadState(userId)
  let saved = false
  if (!state.results[id]) {
    state.results[id] = result
    saved = true
    await countVote(id, result, 1)
    const totals = dayTotals(state, d)
    if (totals.complete && !state.done[d]) {
      state.done[d] = new Date().toISOString().slice(0, 10)
      await Promise.all([
        redis.hIncrBy(key.day(d), 'players', 1),
        redis.hIncrBy(key.day(d), 'right', totals.right),
      ])
      await redis.expire(key.day(d), KEEP_SECONDS)
    }
    await saveState(userId, state)
  }

  return {
    ok: true,
    saved,
    state,
    streak: streakOf(state.done, today),
    best: bestStreakOf(state.done),
    stats: state.done[d] ? await dayStats(d) : null,
    votes: await votesFor(id),
  }
}

async function routeStats(d: number): Promise<StatsRsp | ErrorRsp> {
  if (!Number.isInteger(d) || d < 0 || d > todayIndex())
    return {error: 'unknown or locked day', status: 400}
  return {day: d, stats: await dayStats(d)}
}

async function routeVotes(id: string): Promise<VotesRsp | ErrorRsp> {
  const d = dayOf(id)
  if (d < 0 || d > todayIndex())
    return {error: 'unknown or locked question', status: 400}
  return {id, votes: await votesFor(id)}
}

/** The result as a comment: squares and score, never the answers. */
function resultText(state: PlayerState, d: number): string {
  const ids = DAYS[d] ?? []
  const squares = ids.map(id => squareFor(state.results[id]?.correct)).join('')
  return `Called It #${d + 1} ${squares} · ${dayTotals(state, d).right}/${ids.length} called right`
}

async function ensurePin(postId: `t3_${string}`): Promise<`t1_${string}`> {
  const have = await redis.get(key.pin(postId))
  if (have) return have as `t1_${string}`
  const pin = await reddit.submitComment({
    id: postId,
    text: PIN_TEXT,
    runAs: 'APP',
  })
  await redis.set(key.pin(postId), pin.id)
  try {
    await pin.distinguish(true)
  } catch (err) {
    console.error(`could not sticky the results comment; ${err}`)
  }
  return pin.id
}

async function routeComment(req: CommentReq): Promise<CommentRsp | ErrorRsp> {
  const userId = context.userId
  const postId = context.postId
  if (!userId) return {error: 'Log in to Reddit to comment.', status: 401}
  if (!postId) return {error: 'No post to comment on.', status: 400}

  const d = Number(req?.day)
  const state = await loadState(userId)
  if (!Number.isInteger(d) || !state.done[d])
    return {error: 'Finish the day before posting your result.', status: 400}
  const already = state.commented[d]
  if (already) return {ok: true, url: already}

  const username = await currentUsername()
  const message = String(req.message ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300)
  const result = resultText(state, d)
  // With the player's own words it is a comment on the post; a bare score
  // goes under the pinned results comment so it stays out of the discussion.
  const text = message ? `${message}\n\n${result}` : result
  const parent = message ? postId : await ensurePin(postId)

  const comment = await reddit.submitComment({id: parent, text, runAs: 'USER'})
  // Until the app is approved, Reddit posts on behalf of players from the app
  // account. Say whose result it is when that happens.
  if (username && comment.authorName !== username) {
    try {
      await comment.edit({text: `u/${username}: ${text}`})
    } catch (err) {
      console.error(`could not credit the comment; ${err}`)
    }
  }

  const url = comment.url || `https://www.reddit.com${comment.permalink}`
  state.commented[d] = url
  await saveState(userId, state)
  return {ok: true, url}
}

async function createPost(): Promise<{id: string; url: string}> {
  const post = await reddit.submitCustomPost({
    title: POST_TITLE,
    entry: 'default',
    textFallback: {text: POST_FALLBACK},
  })
  try {
    await ensurePin(post.id)
  } catch (err) {
    console.error(`could not add the results comment; ${err}`)
  }
  return {id: post.id, url: post.url}
}

async function routeMenuNewPost(): Promise<UiResponse> {
  const post = await createPost()
  return {
    showToast: {text: 'Called It post created.', appearance: 'success'},
    navigateTo: post.url,
  }
}

/**
 * Moderators only: clear your own results so you can play the days again
 * (for testing and demos). Takes your answers out of the community numbers too.
 */
async function routeMenuReset(): Promise<UiResponse> {
  const userId = context.userId
  if (!userId) return {showToast: {text: 'Log in to Reddit first.'}}
  const state = await loadState(userId)
  for (const d of Object.keys(state.done).map(Number)) {
    await Promise.all([
      redis.hIncrBy(key.day(d), 'players', -1),
      redis.hIncrBy(key.day(d), 'right', -dayTotals(state, d).right),
    ])
  }
  for (const [id, r] of Object.entries(state.results)) await countVote(id, r, -1)
  await saveState(userId, {...emptyState(), epoch: Date.now()})
  return {
    showToast: {
      text: 'Your Called It results are cleared. Reload the post to play again.',
      appearance: 'success',
    },
  }
}

async function routeAppInstall(): Promise<TriggerResponse> {
  // One post on first install, so the subreddit has the game straight away.
  if (await redis.get(key.firstPost)) return {}
  const post = await createPost()
  await redis.set(key.firstPost, post.id)
  return {}
}

/* ---------- http helpers ---------- */

async function readJson<T>(reqMsg: IncomingMessage): Promise<T> {
  const chunks: Uint8Array[] = []
  reqMsg.on('data', chunk => chunks.push(chunk))
  await once(reqMsg, 'end')
  return JSON.parse(`${Buffer.concat(chunks)}`)
}

function writeJson<T extends PartialJsonValue>(
  status: number,
  json: Readonly<T>,
  rsp: ServerResponse,
): void {
  const body = JSON.stringify(json)
  const len = Buffer.byteLength(body)
  rsp.writeHead(status, {
    'Content-Length': len,
    'Content-Type': 'application/json',
  })
  rsp.end(body)
}
