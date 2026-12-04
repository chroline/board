// Listeners attached to a task when it is created. A URL is POSTed the event. A name is a function
// registered on `board({ listeners })`. Nothing polls.
import { consumer } from 'experimental-a2/server'
import type { BoardEventView } from '../api/routes.ts'
import { boardContract } from '../contract/contract.ts'
import type { BoardEvent } from '../contract/events.ts'
import { TASK_LISTENER_EVENTS, TASK_LISTENERS_MAX, type TaskListener } from '../contract/schemas.ts'
import { badRequest } from './errors.ts'

const TASK_EVENTS = new Set<string>(TASK_LISTENER_EVENTS)

/** Refuses a listener this board can't call, before the task is made. */
export function checkListeners(listeners: readonly TaskListener[] | undefined, names: readonly string[]) {
  if (!listeners?.length) return
  if (listeners.length > TASK_LISTENERS_MAX) throw badRequest(`listeners: a task takes at most ${TASK_LISTENERS_MAX}`)
  const known = new Set(names)
  for (const listener of listeners) {
    if ('url' in listener) {
      if (!isHttp(listener.url)) throw badRequest(`listeners: ${listener.url} isn't an http(s) URL`)
    } else if (!known.has(listener.name)) {
      throw badRequest(`listeners: no listener named ${listener.name}. Register it on board({ listeners }), or pass a URL.`, 'unknown_listener')
    }
    for (const type of listener.events ?? []) {
      if (!TASK_EVENTS.has(type)) throw badRequest(`listeners: ${type} isn't a task event`)
    }
  }
}

function isHttp(value: string): boolean {
  try {
    const url = new URL(value)
    return (url.protocol === 'https:' || url.protocol === 'http:') && value.length <= 2000
  } catch {
    return false
  }
}

/**
 * Calls the listeners a task attached, once each of its events has landed. A throw is retried.
 * `backfill` rebuilds which task attached what after a restart, from `task.created`.
 */
export function listenerConsumer(options: {
  view(event: BoardEvent, signal: AbortSignal): Promise<BoardEventView>
  notify(name: string, event: BoardEventView): Promise<void>
}) {
  const attached = new Map<number, TaskListener[]>()
  return consumer({
    contract: boardContract,
    name: 'board-listeners',
    types: [...TASK_LISTENER_EVENTS],
    // One lane, from the first event: a task's create is applied before anything later changes it.
    backfill: true,
    lane: 'listeners',
  }).run(async (ctx) => {
    const event = ctx.event as BoardEvent
    if (!event.type.startsWith('task.')) return
    const payload = event.payload as { id: number; listeners?: TaskListener[] }
    const id = payload.id
    if (event.type === 'task.created') attached.set(id, payload.listeners ?? [])
    const listeners = (event.type === 'task.created' ? payload.listeners : attached.get(id)) ?? []
    const due = listeners.filter((listener) => !listener.events || (listener.events as readonly string[]).includes(event.type))
    if (due.length === 0) return
    const shown = await options.view(event, ctx.signal)
    for (const listener of due) {
      if ('url' in listener) await post(listener.url, shown, ctx.signal)
      else await options.notify(listener.name, shown)
    }
  })
}

async function post(url: string, event: BoardEventView, signal: AbortSignal) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(event),
    signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
  })
  if (!response.ok) throw new Error(`listener ${url} answered ${response.status}`)
}
