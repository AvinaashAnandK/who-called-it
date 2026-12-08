/** Request and response shapes shared by the web view and the server. */

/** One answered question, as stored for a player. */
export type QuestionResult = {
  /** The crowds the player ticked ("reddit", "market", "papers"), or ["neither"]. */
  pick: string[]
  /** True only if the pick names exactly the crowds that called it. */
  correct: boolean
  at: string
}

/** Everything saved for one player. */
export type PlayerState = {
  /** Question id to result. */
  results: Record<string, QuestionResult>
  /** Day index to the UTC date (YYYY-MM-DD) the day's last question was answered. */
  done: Record<string, string>
  /** Day index to the link of the result comment the player posted. */
  commented: Record<string, string>
  /** Set when a moderator clears their own results; tells the browser to drop its copy too. */
  epoch?: number
}

/** How everyone who finished a day did. */
export type DayStats = {
  players: number
  /** Questions called right, added up over every player who finished the day. */
  right: number
}

/** How the players in this community voted on one question. */
export type Votes = {
  /** Players who answered. */
  n: number
  reddit: number
  market: number
  papers: number
  /** Players who said no crowd called it. */
  neither: number
  /** Players who ticked exactly the right crowds. */
  right: number
}

export type InitRsp = {
  loggedIn: boolean
  username: string | null
  /** Day index that is open today, from the server's clock (UTC). */
  today: number
  now: number
  state: PlayerState
  streak: number
  best: number
  stats: DayStats
}

export type ResultReq = {id: string; pick: string[]}
export type ResultRsp = {
  ok: true
  saved: boolean
  state: PlayerState
  streak: number
  best: number
  stats: DayStats | null
  votes: Votes
}

export type StatsRsp = {day: number; stats: DayStats}
export type VotesRsp = {id: string; votes: Votes}

export type CommentReq = {day: number; message?: string}
export type CommentRsp = {ok: true; url: string}

export type ErrorRsp = {error: string; status: number}

export const Endpoint = {
  Init: 'api/init',
  Result: 'api/result',
  Stats: 'api/stats',
  Votes: 'api/votes',
  Comment: 'api/comment',
  OnAppInstall: 'internal/on/app/install',
  OnMenuNewPost: 'internal/on/menu/new-post',
  OnMenuReset: 'internal/on/menu/reset-me',
} as const
export type Endpoint = (typeof Endpoint)[keyof typeof Endpoint]

export const EndpointMethod = {
  [Endpoint.Init]: 'GET',
  [Endpoint.Result]: 'POST',
  [Endpoint.Stats]: 'GET',
  [Endpoint.Votes]: 'GET',
  [Endpoint.Comment]: 'POST',
  [Endpoint.OnAppInstall]: 'POST',
  [Endpoint.OnMenuNewPost]: 'POST',
  [Endpoint.OnMenuReset]: 'POST',
} as const satisfies {[endpoint: string]: 'GET' | 'POST'}
