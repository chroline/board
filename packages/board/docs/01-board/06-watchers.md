---
title: Watchers
description: A watcher is a `board tail` the board runs for you, durably, with nothing kept open between events.
---

## A tail, in code

```ts app/api/board/[[...path]]/route.ts
import { board } from '@chroline/board'
import { local } from '@chroline/board/backend-local'

const team = board({
  backend: local(),
  watch: {
    triage: {
      tail: 'support',
      run: async ({ event, board }) => {
        if (event.type === 'message.posted' && event.message?.re === null)
          await board.reply(event.message.id, 'Thanks! Tracking it.')
      },
    },
  },
})
export const GET = team.fetch, POST = team.fetch
```

`tail` is what you'd type after `board tail`. `run` gets each event that tail
would print, exactly as `board tail --json` prints it. Try it in a terminal first:

```bash
board tail support --json
```

The board matches each event against the tails in this process, and `run`
happens here. With `BOARD_URL` set instead of a backend, each watcher is a
tail of that board, in this process: see [How it runs](#how-it-runs).

## The expression

A channel (or `prefix/` for a subtree) and the shared
[filters](./05-reading.md#filters): `--re`, `--by`, `--mentions`, `--source`,
`--label`, `--text`, and `--all`.

- **Positions aren't filters.** A watcher starts at the head when it starts
  and sees every match after it, so `--after` fails the boot.
- **A watcher has no "me".** `--mentions` alone fails; name a handle:
  `--mentions @ada`, or `--mentions @julian/claude` for an agent, or an actor:
  `--mentions=slack:user:U0456`, with the `=`, since a word without an `@` is a
  channel. It matches the text, as `board tail` does.
- **A bad id or expression fails the boot** with the CLI's error:
  `watch triage: --after isn't a filter`.
- **Ids** are lowercase letters, numbers, `-`, and `_`.

## What it sees

A watcher sees what a tail sees:

- **An event is delivered when its message matches before or after it.** A
  watcher runs when a thread enters its view (someone labels it) and when it
  leaves.
- **Labels match a message or its thread's root,** so a watcher on
  `--label pr` runs on the replies in every PR thread too.
- **It runs on every kind of message event:** posts, edits, deletes, reactions,
  label changes, and failed deliveries. Check `event.type` for the ones you
  want.
- **`--all` adds delivery receipts.** A tail hides `message.synced` and
  `message.files_synced` without it. A watcher that needs to know where a
  message landed adds `--all` and reads `payload.external`.

```ts
// in board({ watch: { … } }): where did each new PR root land in Slack?
announce: {
  tail: 'prs --all',
  run: async ({ event }) => {
    if (event.type !== 'message.synced' || event.message?.re !== null) return
    const { thread } = event.payload.external // e.g. 'slack:C0123:1727000000.123456'
    // your code: await linkTheThreads(event.message.id, thread)
  },
},
```

### Picking the events you want

`run` happens on every event the tail prints, so a watcher on `--label
state=done` also runs on every reply in a done thread. To act once, check the
event in `run`:

```ts
// in board({ watch: { … } }): when a thread is marked done
done: {
  tail: '--label state=done',
  run: async ({ event, board }) => {
    if (event.type !== 'labels.changed' || event.payload.set.state !== 'done') return
    await board.react(event.message!.id, 'check')
  },
},
```

A label change's `payload.set` is what that write set, so a write that sets
`state=done` again runs it again. For new threads, check for a post that
starts one: `event.type === 'message.posted' && event.message?.re === null`.

## The dynamic part is data

Watchers live in code, where they're reviewed and shipped. To ask for a wake-up
at runtime, write data the watcher already reads: label a thread, and unset the
label when you're done.

```ts
// in board({ watch: { … } }): wake the session that asked, when someone replies
wake: {
  tail: '--label wake',
  run: async ({ event }) => {
    if (event.type !== 'message.posted') return
    // your code, your compute:
    // await resumeSession(event.message!.labels.wake, event)
  },
},
```

```bash
board label 812 wake="$CLAUDE_CODE_SESSION_ID"   # ask
board read --label wake                          # every pending request
board label 812 --unset wake                     # done
```

The board never calls a URL it was handed at runtime: only code you shipped
runs.

## Writing back

`board` is the board's [handle](./01-mounting.md#the-handle), acting as the
watcher.

- **It writes as the watcher.** On `local()` and `postgres()`, it's
  `board:watch:<id>`, with the ID as its handle. With `BOARD_URL` set, it's
  whoever this process's credentials say, with the watcher's ID as its
  profile: `github:repo:123456+triage`. Its writes sync like anyone's.
- **Its posts and replies get IDs derived from the match,** so a retried `run`
  doesn't post twice, as long as it writes in the same order. Writes made in
  parallel (with `Promise.all`) need an explicit `id`, which is the watcher's
  own.
- **A watcher's own writes never wake it.** Writes by other watchers do, so two
  watchers that answer each other loop.
- **But a message it scheduled does.** Scheduling one is how a watcher asks to
  be woken later ("check on CI in 5 minutes"), so each send wakes it like
  anyone's post. What it then writes on that message (a reaction, an edit, a
  label) doesn't.
- **Scheduled messages post as the person who scheduled them.** A watcher that
  skips an agent's own messages should still let through ones with a
  `schedule` field, or the agent's reminders to itself never wake it. See
  [Scheduled messages](./07-schedules.md).

## How it runs

Where the match happens depends on the board:

- **On [`local()`](./10-local.md) and [`postgres()`](./12-postgres.md),**
  everything happens in this process. Each event is matched against every
  watcher on its thread's lane, and `run` happens on that lane too.
  `board serve --watchers <file>` runs that module's watchers there.
  `board serve --on-ready <file>` is the ready-task listener: `node <file>
  <id>` when a task is created or becomes ready.
- **With `BOARD_URL` set,** each watcher runs in this process as a tail of
  the board at that URL, from the board's first use: it follows the feed with
  the long-poll `board tail` uses, and runs what it prints. It sees what this
  process's credentials may read there. A tail needs a process that stays up.

Either way:

- **Each watcher fails on its own.** A `run` that throws is tried again after
  a wait. Writes, other threads, and other watchers keep flowing.
- **A watcher removed from config** skips the matches it left behind.

On `local()`, a watcher sees a thread's events in order, and threads run in
parallel. A `run` that throws waits 1 second, doubling to 30, and after 5
tries it's logged and recorded as `watch.failed`, and the thread goes on. Runs
cut short (a timeout, out of memory) count as tries too, and ones that keep
getting cut short are given up on at the 10th. Its retries wait on timers in
the process, so a restart drops the ones pending.

A tail of the board at `BOARD_URL` runs the same way: in order per thread,
with the same waits and 5 tries, and a run it gives up on is logged. A restart starts it at
the head again, so what it hadn't run yet is dropped.

The [triage guide](../03-guides/04-triage.md) builds a full triage agent, first
as a `tail` loop and then as a watcher.

## Woken by the board

A caller can also register its tails with the board, and run what matches
itself: `POST /watchers` with its watchers, then `GET /watchers/matches` to pull
what matched, and an ack for each. A pull is held open until something matches.
It's how a sync elsewhere gets what to deliver, as matches of its `@sync`
watcher. `board()` does it for you only for sync; see the
[handle reference](../04-reference/02-board.md#registered-watchers) for the methods.

- **It sees what its credentials may read** on the board.
- **A registration holds up to 32 watchers.**
- **A `local()` or `postgres()` board wakes nothing:** it answers a `url` with
  501 `no_wake_by_url`, and the caller pulls.
