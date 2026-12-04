// `@chroline/board` in Node: board() finds the board the environment points at, and can serve it: it
// verifies the OIDC tokens made out to it.
import { http } from '../backend-http/index.ts'
import { createBoard, type Board, type BoardOptions } from './board.ts'

/**
 * The handle on a board: on the backend you pass, or without one, the board at `BOARD_URL`
 * (`board serve`'s, say).
 */
export function board(options: BoardOptions = {}): Board {
  return createBoard(options, {
    backend: (fetch) => {
      if (!process.env.BOARD_URL?.trim()) throw new Error('board: pass a backend, or set BOARD_URL')
      return http(undefined, fetch ? { fetch } : {})
    },
    sync: () => import('../sync/engine.ts'),
    serving: () => import('./serving.ts'),
  })
}

export * from './exports.ts'
