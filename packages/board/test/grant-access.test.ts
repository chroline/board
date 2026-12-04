import { describe, expect, it } from 'vitest'
import { checkGrantChange, explainGrants, grantAccess, subPrefix, type DecidingGrant, type GrantFacts, type GrantShape } from '../src/access/index.ts'

// The grant decision as every board makes it: plain data in, accesses out.

const ALL = ['read', 'post', 'react', 'label', 'sync', 'manage']
const g1: DecidingGrant = { principals: [{ kind: 'all-users' }], can: { '*': 'all' } }
const lock: DecidingGrant = { principals: [{ kind: 'everyone' }], can: { 'security/': [] } }
const bob = { caller: { kind: 'user', userId: 'u_bob' }, member: true } as const
const summaries = (facts: GrantFacts) => {
  const decided = grantAccess(facts)
  return decided && { caller: decided.caller.summary(), own: decided.own.summary() }
}

describe('grantAccess', () => {
  it("lets in one of the board's people, by every grant that names them, and gives what's closest where it's most specific", () => {
    const alice: DecidingGrant = { principals: [{ kind: 'user', userId: 'u_alice' }, { kind: 'user', userId: 'u_bob' }], can: { 'security/': 'all' } }
    expect(summaries({ ...bob, grants: [g1, lock] })).toEqual({ caller: { '*': ALL, 'security/': [] }, own: { '*': ALL } })
    expect(summaries({ ...bob, grants: [g1, lock, alice] })).toEqual({ caller: { '*': ALL }, own: { '*': ALL } })
    // Ties at the closest level add up; a farther one there doesn't.
    const reads: DecidingGrant = { principals: [{ kind: 'user', userId: 'u_bob' }], can: { 'dev/': ['read'] } }
    const posts: DecidingGrant = { principals: [{ kind: 'user', userId: 'u_bob' }], can: { 'dev/': ['post'] } }
    expect(summaries({ ...bob, grants: [g1, reads, posts, { principals: [{ kind: 'everyone' }], can: { 'dev/': ['label'] } }] })?.caller).toEqual({ '*': ALL, 'dev/': ['read', 'post'] })
    // Nothing lets in a user who isn't one of the board's people, and everyone's grant lets in no one.
    expect(grantAccess({ caller: { kind: 'user', userId: 'u_mallory' }, member: false, grants: [g1, { principals: [{ kind: 'everyone' }], can: { '*': ['read'] } }] })).toBeNull()
  })

  it('matches a workflow by the whole of its workflow_ref, so another file whose name starts the same gets nothing', () => {
    const ci: DecidingGrant = { principals: [{ kind: 'github', repository: 'acme/web', workflow: '.github/workflows/ci.yml' }], can: { 'ci/': ['post'] } }
    const run = (workflowRef: string) => grantAccess({ caller: { kind: 'github', repository: 'acme/web', workflowRef, ref: 'refs/heads/main' }, grants: [ci] })
    expect(run('acme/web/.github/workflows/ci.yml@refs/heads/main')?.caller.summary()).toEqual({ 'ci/': ['post'] })
    expect(run('acme/web/.github/workflows/ci.yml@evil.yml@refs/heads/main')).toBeNull()
  })

  it('caps what it gives, then narrows it by a token', () => {
    expect(summaries({ ...bob, grants: [g1], cap: ['read'] })).toEqual({ caller: { '*': ['read'] }, own: { '*': ['read'] } })
    expect(summaries({ ...bob, grants: [g1], can: { 'dev/': ['read', 'post'] } })?.caller).toEqual({ 'dev/': ['read', 'post'] })
  })

  it("lets in a run and an issuer's token, each as its principal names it", () => {
    const run = { caller: { kind: 'github', repository: 'acme/web', repositoryId: '7', workflowRef: 'acme/web/.github/workflows/ci.yml@refs/heads/main', ref: 'refs/heads/main', event: 'push' } } as const
    const ci: DecidingGrant = { principals: [{ kind: 'github', repository: 'acme/web', repositoryId: '7', workflow: '.github/workflows/ci.yml', branch: 'main' }], can: { 'ci/': ['post'] } }
    expect(summaries({ ...run, grants: [ci] })?.caller).toEqual({ 'ci/': ['post'] })
    expect(grantAccess({ caller: { ...run.caller, ref: 'refs/heads/dev' }, grants: [ci] })).toBeNull()
    const gitlab: DecidingGrant = { principals: [{ kind: 'oidc', issuer: 'https://gitlab.com', claims: { sub: 'project_path:acme/api:*', project_id: ['42', '43'] } }], can: { 'ci/': ['post'] } }
    expect(grantAccess({ caller: { kind: 'oidc', issuer: 'https://gitlab.com', claims: { sub: 'project_path:acme/api:ref_type:branch:ref:main', project_id: 43 } }, grants: [gitlab] })).not.toBeNull()
    // The board's people's grant names no run.
    expect(grantAccess({ ...run, grants: [g1] })).toBeNull()
  })

  it("matches an issuer's sub by how it starts where it ends in :* or /*, and every other value exactly", () => {
    const issuer = 'https://gitlab.com'
    const gitlab: DecidingGrant = { principals: [{ kind: 'oidc', issuer, claims: { sub: ['project_path:acme/api:*', 'org/1/project/2/user/*', 'deploy'], ref: 'release/*' } }], can: { 'ci/': ['post'] } }
    const lets = (sub: string, ref = 'release/*') => grantAccess({ caller: { kind: 'oidc', issuer, claims: { sub, ref } }, grants: [gitlab] }) !== null
    expect(['project_path:acme/api:ref_type:branch:ref:main', 'org/1/project/2/user/3', 'deploy'].map((sub) => lets(sub))).toEqual([true, true, true])
    expect(['project_path:acme/api-evil:ref_type:branch:ref:main', 'project_path:acme/api', 'org/1/project/20/user/3', 'deploy:prod'].map((sub) => lets(sub))).toEqual([false, false, false, false])
    // Only a sub is a pattern.
    expect(lets('deploy', 'release/1')).toBe(false)
    // A grant stored before the board refused other *s matches them as they're written.
    const stored: DecidingGrant = { principals: [{ kind: 'oidc', issuer, claims: { sub: ['acme*', '*'] } }], can: { 'ci/': ['post'] } }
    const storedLets = (sub: string) => grantAccess({ caller: { kind: 'oidc', issuer, claims: { sub } }, grants: [stored] }) !== null
    expect(['acme-evil', 'anyone', 'acme*', '*'].map(storedLets)).toEqual([false, false, true, true])
  })

  it('lets a run capped below manage, or narrowed where everyone reads, let no one in', () => {
    const run = { caller: { kind: 'github', repository: 'acme/ship' } } as const
    const manages: DecidingGrant = { principals: [{ kind: 'github', repository: 'acme/ship' }], can: { '*': 'all' } }
    const reads: DecidingGrant = { principals: [{ kind: 'everyone' }], can: { 'open/': ['read'] } }
    const changed: GrantShape = { principals: [{ kind: 'github' }], can: { 'dev/': ['post'] } }
    const after: GrantShape[] = [manages, reads, changed]
    // Its cap lets it read and post, never manage.
    const capped = grantAccess({ ...run, grants: [manages, reads], cap: ['read', 'post', 'react', 'label', 'sync'] })!
    expect(checkGrantChange({ ...capped, after, changed })).toEqual({ reason: 'reach', pattern: 'dev/', permission: 'manage' })
    // Narrowed out of open/, which everyone reads: anyone it lets in would read it.
    const narrowed = grantAccess({ ...run, grants: [manages, reads], can: { '*': 'all', 'open/': [] } })!
    expect(checkGrantChange({ ...narrowed, after, changed })).toEqual({ reason: 'admission', pattern: 'open/', permission: 'read' })
    expect(checkGrantChange({ ...grantAccess({ ...run, grants: [manages, reads] })!, after, changed })).toBeNull()
  })
})

describe('subPrefix', () => {
  it('takes a * only at the end, right after a : or a /', () => {
    const subs = ['project_path:acme/api:*', 'org/1/user/*', 'project_path:acme/api', 'acme*', '*', ':*', '/*', 'org:*:project:x', 'a:*:*', '']
    expect(subs.map(subPrefix)).toEqual(['project_path:acme/api:', 'org/1/user/', null, null, null, null, null, null, null, null])
  })
})

describe('explainGrants', () => {
  it('says which pattern, level, and grants decide a channel, and what they give after the cap and the token', () => {
    const opens: DecidingGrant = { principals: [{ kind: 'user', userId: 'u_bob' }], can: { 'security/': 'all' } }
    expect(explainGrants({ ...bob, grants: [g1, lock, opens] }, 'security/incidents')).toEqual({ pattern: 'security/', over: ['*'], level: 'principal', grants: [opens], capped: false, permissions: ALL })
    expect(explainGrants({ ...bob, grants: [g1, lock] }, 'security/incidents')).toMatchObject({ pattern: 'security/', level: 'everyone', grants: [lock], permissions: [] })
    // A viewer's cap takes what g1 gives down to it, and a token narrows what's left.
    expect(explainGrants({ ...bob, grants: [g1], cap: ['read', 'react'] }, 'dev')).toMatchObject({ pattern: '*', level: 'group', grants: [g1], capped: true, permissions: ['read', 'react'] })
    expect(explainGrants({ ...bob, grants: [g1], can: { 'dev/': ['read'] } }, 'dev/x')).toMatchObject({ capped: false, permissions: ['read'] })
    // Nothing lets in a user who isn't one of the board's people, so not even everyone's grant decides for them.
    const none = { pattern: null, over: [], level: null, grants: [], capped: false, permissions: [] }
    expect(explainGrants({ caller: { kind: 'user', userId: 'u_mallory' }, member: false, grants: [g1, lock] }, 'security/incidents')).toEqual(none)
  })
})
