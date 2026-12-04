// `@vercel/board` outside Node (a browser, say): board() with nothing that needs Node. It finds no
// credentials, team, or project in the environment, and verifies no tokens by itself, so pass `fetch`
// or a backend (and to serve requests, `authenticate` and `project`); everything else runs as it
// does in Node.
import { createBoard, type Board, type BoardOptions } from './board.ts'
import type { ListedBoards } from './exports.ts'

const NO_VERCEL = "This fork doesn't talk to Vercel's API. Pass a backend."

/** The handle on a board. Pass a backend: this fork has no Vercel team board. */
export function board(options: BoardOptions = {}): Board {
  return createBoard(options, {
    backend: () => {
      throw new Error(`board: ${NO_VERCEL}`)
    },
    sync: () => import('../sync/engine.ts'),
    serving: null,
    sandbox: null,
  })
}

/** Gone with Vercel's API. */
export function listBoards(): Promise<ListedBoards> {
  return Promise.reject(new Error(NO_VERCEL))
}

export * from './exports.ts'
