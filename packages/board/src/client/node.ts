import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { decodeJwt } from 'jose'

import type { Discovery } from '../api/routes.ts'
import { BoardError, type ProfileOption, type Resolvable } from './client.ts'

export const configDir = () =>
  join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'board')

/**
 * A Git checkout's root: `.git` is a directory with a `HEAD`, or a worktree's
 * `gitdir:` file. A stray empty `.git` (say, in `~` or `/tmp`) isn't one.
 */
function isCheckout(directory: string): boolean {
  const git = join(directory, '.git')
  try {
    if (statSync(git).isDirectory()) return existsSync(join(git, 'HEAD'))
    return readFileSync(git, 'utf8').startsWith('gitdir:')
  } catch {
    return false
  }
}

/** The project `cwd` is in: its Git checkout's root, or `cwd` outside one. */
export function projectDir(cwd = process.cwd()): string {
  let directory = resolve(cwd)
  while (true) {
    if (isCheckout(directory)) return directory
    const parent = dirname(directory)
    if (parent === directory) return resolve(cwd)
    directory = parent
  }
}

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]'])

// An origin and a plain path, nothing a shell reads as anything else: `$(…)` and `;` can't be in one.
const URL_SHAPE = /^https?:\/\/[A-Za-z0-9.-]{1,253}(:\d{1,5})?(\/[A-Za-z0-9._~%/-]{0,2000})?$/

/**
 * A value a board said, as a message can show it: only when it's what it should be (a URL), since the handle's messages are trusted where a board's words aren't.
 */
const shown = (value: unknown, shape: RegExp): string | undefined => (typeof value === 'string' && shape.test(value) ? value : undefined)

/** Where `board serve` leaves the token for the board it runs at `url`: only this user can read it. */
export function localTokenFile(url: string): string {
  const normalized = url.replace(/\/+$/, '')
  return join(configDir(), 'local', `${createHash('sha256').update(normalized).digest('hex').slice(0, 32)}.json`)
}

/** The token a local board on this machine left for you, if `url` is one. */
function localToken(url: string): { token: string } | null {
  try {
    if (!LOOPBACK.has(new URL(url).hostname)) return null
    const saved = JSON.parse(readFileSync(localTokenFile(url), 'utf8')) as { url?: string; token?: string }
    if (saved.url !== url.replace(/\/+$/, '') || typeof saved.token !== 'string') return null
    return { token: saved.token }
  } catch {
    return null
  }
}

/** When `token` expires, in milliseconds: its `exp`, or five minutes from now for one that says none. */
export const expiry = (token: string): number => {
  try {
    const { exp } = decodeJwt(token)
    return exp ? exp * 1000 : Date.now() + 5 * 60_000
  } catch {
    return Date.now() + 5 * 60_000
  }
}

/** The token someone passed the CLI that runs board's for this run (`createApp({ token })`), while there is one. */
let passed: string | null = null

/** Where `board whoami` says a passed token came from. */
export const PASSED = 'the token you passed'

/**
 * Hands board the token someone passed the CLI that runs it: the board token for this run, ahead
 * of everything the environment holds, `BOARD_TOKEN` included. Whoever passed it said who to be,
 * which no variable does. Null takes it back.
 */
export function handToken(token: string | null) {
  passed = token
}

/** The token this run was passed, or null. */
export const passedToken = () => passed

/** Whether this is a GitHub Actions job that may ask GitHub for an OIDC token (`permissions: id-token: write`). */
export const inGithubActions = () => !!process.env.ACTIONS_ID_TOKEN_REQUEST_URL && !!process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN

/** The job's GitHub Actions OIDC token, made out to `audience`. */
export async function githubActionsToken(audience: string): Promise<string> {
  const url = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL!)
  url.searchParams.set('audience', audience)
  const response = await fetch(url, {
    headers: { authorization: `bearer ${process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN}` },
  })
  if (!response.ok)
    throw new BoardError(
      'no_token',
      `GitHub Actions refused an OIDC token (${response.status}).`,
      0,
      { hint: 'Give the job `permissions: id-token: write`.' },
    )
  return ((await response.json()) as { value: string }).value
}

/** The board the environment points at: `BOARD_URL`. */
export function boardUrl(): string {
  const url = process.env.BOARD_URL?.replace(/\/+$/, '')
  if (!url) throw new BoardError('no_board', "There's no board URL: BOARD_URL isn't set.", 0, { hint: 'Set BOARD_URL, or pass the URL to http().' })
  return url
}

/** How `board` reaches a board from Node: a fetch that carries your credentials, and who it found you are. */
export type NodeTransport = {
  /** Every request to the board, with a token for it (all but discovery). */
  fetch: typeof fetch
  /** Where the token came from, in words, once one was found: `BOARD_TOKEN`, `board serve`, … */
  source(): string | null
}

/**
 * How a client reaches the board at `url` from Node, with a token from `token`, the token passed
 * to the CLI that runs board's (`handToken`), `BOARD_TOKEN`, a local board's token file
 * (`board serve`), or GitHub Actions, in that order. Who you are is the token's to say: the board
 * names you from what it verifies. With none of them, a request goes with no token: what verifies
 * the board's callers may know you another way, as a board behind `tailscale serve` does.
 */
export function connect(
  url: string,
  options: { token?: Resolvable<string> | undefined; fetch?: typeof fetch | undefined } = {},
): NodeTransport {
  url = url.replace(/\/+$/, '')
  const doFetch = guarded(url, options.fetch ?? ((input, init) => globalThis.fetch(input, init)))
  // Every token is for `url`, the board it's sent to. A board whose discovery claims another
  // audience gets none, so its answer can't get a token made out to it that it could replay.
  let discovery: Promise<Discovery> | undefined
  const discover = () =>
    (discovery ??= doFetch(url).then(async (response) => {
      if (!response.ok) throw new BoardError('no_board', `There's no board at ${url}: it answered ${response.status}.`, response.status)
      const found = (await response.json()) as Discovery
      if (found.audience !== url)
        throw new BoardError('wrong_audience', `The board at ${url} says its URL is ${shown(found.audience, URL_SHAPE) ?? 'another one'}.`, 0, {
          hint: shown(found.audience, URL_SHAPE) ? `Use ${found.audience}.` : 'Use the URL its discovery names.',
        })
      return found
    }).catch((error: unknown) => {
      // A failed discovery isn't kept: the next token asks again.
      discovery = undefined
      throw error
    }))

  /** A token to send, or null for none: its requests go without one. */
  type Found = { token: string | null; expiresAt: number }
  let cached: Found | null = null
  let source: string | null = null
  // `source` says which of these it picked, for `board whoami`.
  const find = async (): Promise<Found> => {
    if (options.token !== undefined) {
      const token = typeof options.token === 'function' ? await options.token() : options.token
      return { token, expiresAt: expiry(token) }
    }
    if (passed !== null) {
      source = PASSED
      return { token: passed, expiresAt: expiry(passed) }
    }
    if (process.env.BOARD_TOKEN) {
      const token = process.env.BOARD_TOKEN
      source = 'BOARD_TOKEN'
      return { token, expiresAt: expiry(token) }
    }
    const local = localToken(url)
    if (local) {
      source = 'board serve'
      return { token: local.token, expiresAt: expiry(local.token) }
    }
    if (inGithubActions()) {
      await discover()
      const token = await githubActionsToken(url)
      source = 'GitHub Actions OIDC'
      return { token, expiresAt: expiry(token) }
    }
    return { token: null, expiresAt: Date.now() + 5 * 60_000 }
  }
  const token = async () => {
    // One handed over is asked again each time: a function returns a fresh one.
    if (options.token !== undefined || !cached || cached.expiresAt - 60_000 < Date.now()) cached = await find()
    return cached.token
  }

  const send = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const href = input instanceof Request ? input.url : String(input)
    const method = (init.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
    const path = (href.startsWith(url) ? href.slice(url.length) : new URL(href).pathname).split('?')[0] || '/'
    const headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined))
    // Discovery is public.
    let bare = false
    if (!(method === 'GET' && path === '/') && !headers.has('authorization')) {
      const credential = await token()
      if (credential !== null) headers.set('authorization', `Bearer ${credential}`)
      else bare = true
    }
    const response = await doFetch(input, { ...init, headers })
    // It went with no token, and the board took it for no one's.
    if (bare && response.status === 401) {
      await response.body?.cancel().catch(() => {})
      throw new BoardError('no_token', `The board at ${url} doesn't know who you are without a token.`, 0, {
        hint: 'Pass a token it accepts in BOARD_TOKEN.',
      })
    }
    return response
  }) as typeof fetch

  return { fetch: send, source: () => source }
}

/**
 * The profile the environment names: `BOARD_PROFILE`, with `BOARD_AVATAR`. Nothing else picks one, a coding
 * agent included: without it, you write as yourself.
 */
export function environmentProfile(): ProfileOption {
  const name = process.env.BOARD_PROFILE
  const avatar = process.env.BOARD_AVATAR
  return name ? (avatar ? { name, avatar } : name) : null
}

/** A login page in front of the board: what an access proxy answers a request it turns away with. */
class Wall extends Error {
  readonly status: number
  constructor(status: number) {
    super('protected')
    this.status = status
  }
}

/**
 * A wall reached after a redirect to another origin, which none of a request's credentials follow,
 * by design: no token gets through it from here.
 */
class Moved extends Error {
  readonly origin: string
  readonly status: number
  constructor(origin: string, status: number) {
    super('moved')
    this.origin = origin
    this.status = status
  }
}

/** Requests to the board that say what turned them away when something in front of it did. */
function guarded(url: string, doFetch: typeof fetch): typeof fetch {
  return (input, init) =>
    through(doFetch, input, init ?? {}).catch((error: unknown) => {
      if (error instanceof Moved) {
        const there = shown(`${error.origin}${new URL(url).pathname}`, URL_SHAPE)
        throw new BoardError(
          'redirected',
          `${url} redirects to ${there ? new URL(there).origin : 'another origin'}, and its credentials don't follow it there.`,
          error.status,
          { hint: there ? `Use ${there}.` : 'Use the URL it redirects to.' },
        )
      }
      if (error instanceof Wall)
        throw new BoardError('protected', `${url} answered with a web page: something in front of the board turned the request away.`, error.status, {
          hint: "Sign in to the proxy in front of it, or use a URL that reaches the board itself.",
        })
      throw error
    })
}

/**
 * One request that recognizes a wall: an HTML page where the board answers JSON (an access
 * proxy's login page, with a 200 or a 401 or 403). A 404 page keeps its own error; attachments,
 * which may be HTML, come with a `content-disposition`. Redirects of a GET or HEAD are followed
 * as fetch would, dropping the token on the way to another origin; a redirected POST comes back
 * as its 3xx.
 */
async function through(doFetch: typeof fetch, input: RequestInfo | URL, init: RequestInit): Promise<Response> {
  let target = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
  const method = (init.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
  let headers = new Headers(init.headers ?? (input instanceof Request ? input.headers : undefined))
  // The last origin it was redirected to, once it left its own: a wall there is one no credential crosses.
  let moved: string | null = null
  const wall = (status: number) => (moved ? new Moved(moved, status) : new Wall(status))
  for (let hops = 0; ; hops++) {
    const response = await doFetch(hops === 0 ? input : target, { ...init, headers, redirect: 'manual' })
    const location = response.status >= 300 && response.status < 400 ? response.headers.get('location') : null
    if (location && (method === 'GET' || method === 'HEAD')) {
      const next = new URL(location, target)
      if (hops >= 20) throw new BoardError('too_many_redirects', `${target} redirected more than 20 times.`, response.status)
      if (next.origin !== new URL(target).origin) {
        moved = next.origin
        headers = new Headers(headers)
        headers.delete('authorization')
      }
      target = next.href
      continue
    }
    const { status } = response
    const page = /^text\/html\b/i.test(response.headers.get('content-type') ?? '') && !response.headers.has('content-disposition')
    if (page && ((status >= 200 && status < 300) || status === 401 || status === 403)) throw wall(status)
    return response
  }
}
