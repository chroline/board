import { createHmac } from 'node:crypto'
import { createGitHubAdapter } from '@chat-adapter/github'
import { expect, it } from 'vitest'
import { github, repos } from '../src/sync/github.ts'
import type { ReceivedEvent } from '../src/sync/provider.ts'

const secret = 'test-secret'
const repository = { id: 1, name: 'web', full_name: 'acme/web', owner: { id: 2, login: 'acme' } }
const ci = { id: 35613825, login: 'ci-bot[bot]', type: 'Bot' }

function setup() {
  const adapter = createGitHubAdapter({ token: 'ghp_test', webhookSecret: secret, userName: 'acme-agents[bot]', botUserId: 1 })
  const provider = github({ adapter }, repos({ 'acme/web': 'dev' }))
  return async (event: string, payload: unknown) => {
    const body = JSON.stringify(payload)
    const signature = `sha256=${createHmac('sha256', secret).update(body).digest('hex')}`
    const request = new Request('https://board.test/webhooks/github', {
      method: 'POST', body,
      headers: { 'content-type': 'application/json', 'x-github-event': event, 'x-github-delivery': `${event}:${Math.random()}`, 'x-hub-signature-256': signature },
    })
    const received: ReceivedEvent[] = []
    const response = await provider.receive('github', request, async (e) => void received.push(e))
    expect(response.status).toBe(200)
    return received
  }
}

const comment = (body: string, updated = '2026-10-07T19:51:48Z') => ({
  id: 77, body, user: ci, created_at: '2026-10-07T19:51:48Z', updated_at: updated,
  html_url: 'https://github.com/acme/web/pull/100#issuecomment-77',
})
const issue = { number: 100, title: 'slack: agents post under their own name', pull_request: { url: 'x' } }

it('syncs an edited PR comment, like a CI bot\'s status comment moving from Building to Ready', async () => {
  const send = setup()
  const [created] = await send('issue_comment', { action: 'created', comment: comment('Building'), issue, repository, sender: ci })
  expect(created?.event).toMatchObject({ kind: 'message', thread: 'github:acme/web:100', message: '77', text: 'Building' })

  const edited = await send('issue_comment', {
    action: 'edited', comment: comment('Ready', '2026-10-07T19:53:10Z'), changes: { body: { from: 'Building' } }, issue, repository, sender: ci,
  })
  expect(edited).toHaveLength(1)
  expect(edited[0]!.event).toMatchObject({ kind: 'edited', thread: 'github:acme/web:100', message: '77', text: 'Ready' })
})

it('syncs a deleted PR comment', async () => {
  const send = setup()
  const deleted = await send('issue_comment', { action: 'deleted', comment: comment('Ready'), issue, repository, sender: ci })
  expect(deleted).toHaveLength(1)
  expect(deleted[0]!.event).toMatchObject({ kind: 'deleted', thread: 'github:acme/web:100', message: '77' })
})

it('syncs an edited inline review comment into its review thread', async () => {
  const send = setup()
  const review = { ...comment('nit: rename', '2026-10-07T19:53:10Z'), id: 88, path: 'src/index.ts', line: 3, user: { id: 42, login: 'grace', type: 'User' } }
  const edited = await send('pull_request_review_comment', {
    action: 'edited', comment: review, pull_request: { number: 100 }, repository, sender: review.user,
  })
  expect(edited[0]?.event).toMatchObject({ kind: 'edited', thread: 'github:acme/web:100', subthread: 'github:acme/web:100:rc:88', message: '88', text: 'nit: rename' })
})

it("ignores edits to the board's own comments, which it already has", async () => {
  const send = setup()
  const own = { ...comment('from the board', '2026-10-07T19:53:10Z'), user: { id: 1, login: 'acme-agents[bot]', type: 'Bot' } }
  expect(await send('issue_comment', { action: 'edited', comment: own, issue, repository, sender: own.user })).toEqual([])
  const theirs = { ...own, user: ci }
  const [edited] = await send('issue_comment', { action: 'edited', comment: theirs, issue, repository, sender: ci })
  expect(edited?.event).toMatchObject({ kind: 'edited', message: '77', text: 'from the board' })
})
