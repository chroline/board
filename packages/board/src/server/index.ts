// `@vercel/board` in Node: board() finds the board the environment points at, and can serve it: it
// verifies the OIDC tokens made out to it, and knows its own Vercel project.
import { http } from '../backend-http/index.ts'
import { sandboxHeaders } from '../client/node.ts'
import { createBoard, type Board, type BoardOptions } from './board.ts'
import type { ListedBoards } from './exports.ts'

const NO_VERCEL = "This fork doesn't talk to Vercel's API. Pass a backend, or set BOARD_URL."

/**
 * The handle on a board. Without a `backend`, it's the board at `BOARD_URL`
 * (`board serve`'s, say). This fork has no Vercel team board.
 */
export function board(options: BoardOptions = {}): Board {
  return createBoard(options, {
    backend: () => {
      if (!process.env.BOARD_URL?.trim()) throw new Error(`board: ${NO_VERCEL}`)
      return http()
    },
    sync: () => import('../sync/engine.ts'),
    serving: () => import('./serving.ts'),
    sandbox: (url, token) => sandboxHeaders(url, url, token),
  })
}

/** Gone with Vercel's API. A board you run is one board. */
export function listBoards(): Promise<ListedBoards> {
  return Promise.reject(new Error(NO_VERCEL))
}

export * from './exports.ts'
