// What every test of a board needs whatever its version: the test issuers' keys, tokens they
// sign, and a caller. It imports nothing of board's, so a test of another
// release (the factory's pinned one) uses it too.
import { createHash } from 'node:crypto'
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose'

export const BOARD_URL = 'http://board.test/api/board'
export const GITHUB_ISS = 'https://token.actions.githubusercontent.com'
/** Some other OIDC issuer, for `oidc()`. */
export const OIDC_ISS = 'https://gitlab.test'

const { publicKey, privateKey } = await generateKeyPair('RS256')
const jwk = { ...(await exportJWK(publicKey)), kid: 'test', alg: 'RS256' }
const jwks = createLocalJWKSet({ keys: [jwk] })
/** The test issuers' public keys, as an issuer's `jwks_uri` serves them. */
export const testKeys = { keys: [jwk] }


async function sign(claims: Record<string, unknown>, issuer: string, audience = BOARD_URL) {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid: 'test' })
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime('1h')
    .sign(privateKey)
}

/** A local board's own issuer, as `board serve` keeps one: the tokens it signs are its local user's. */
export const LOCAL_ISS = 'http://local.board.test'
export const testLocal = { issuer: LOCAL_ISS, jwks }

/** The test issuers, to combine with other auth options: people's tokens come from the local one. */
export const testAuth = {
  github: { issuer: GITHUB_ISS, jwks },
  oidc: { [OIDC_ISS]: jwks },
  local: testLocal,
}

/** The board's local user, its owner, as `board serve` mints a token for it. */
export const localUserToken = (handle = 'julian', audience?: string) => sign({ sub: handle }, LOCAL_ISS, audience)

/** A person, `local:user:<userId>`: a token the board's local issuer signs, as `board serve`'s does. */
export const personToken = (userId = 'u_julian', audience?: string) => sign({ sub: userId }, LOCAL_ISS, audience)

/** A repository's ID, as GitHub would give one: the same for the same `owner/name`. */
export const repositoryId = (repository: string) => String(parseInt(createHash('sha256').update(repository).digest('hex').slice(0, 8), 16))

/**
 * A GitHub Actions run of `repository` (`acme/marketing`), on main: a machine that gets in only
 * where a grant names its repository (`{ kind: 'github', repository }`).
 */
export const repoToken = (repository = 'acme/marketing', options: { audience?: string; claims?: Record<string, unknown> } = {}) =>
  sign(
    {
      repository,
      repository_id: repositoryId(repository),
      event_name: 'push',
      ref: 'refs/heads/main',
      workflow_ref: `${repository}/.github/workflows/deploy.yml@refs/heads/main`,
      ...options.claims,
    },
    GITHUB_ISS,
    options.audience,
  )

/** A GitHub Actions run. */
export const workflowToken = (claims: Record<string, unknown> = {}, audience?: string) =>
  sign(
    {
      repository: 'acme/web',
      repository_id: '123456',
      event_name: 'push',
      ref: 'refs/heads/main',
      workflow_ref: 'acme/web/.github/workflows/deploy.yml@refs/heads/main',
      ...claims,
    },
    GITHUB_ISS,
    audience,
  )

/** A token from another OIDC issuer, GitLab's shape by default. */
export const oidcToken = (claims: Record<string, unknown> = {}, issuer = OIDC_ISS) =>
  sign({ sub: 'project_path:acme/api:ref_type:branch:ref:main', project_path: 'acme/api', ref: 'main', ...claims }, issuer)

/** Calls the board in-process, like a client would over HTTP. */
export function caller(handler: (request: Request) => Promise<Response>, token: string, headers: Record<string, string> = {}) {
  return async (method: string, path: string, body?: unknown) => {
    const response = await handler(
      new Request(`${BOARD_URL}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${token}`,
          ...(body === undefined ? {} : { 'content-type': 'application/json' }),
          ...headers,
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      }),
    )
    const text = await response.text()
    return { status: response.status, body: text ? JSON.parse(text) : null }
  }
}

/**
 * A process's own fetch, as `http(url, { fetch })` takes it: `fetch`, with a bearer token on
 * each request that brings none.
 */
export function bearer(
  fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>,
  token: string | (() => string | Promise<string>),
): typeof globalThis.fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined))
    if (!headers.has('authorization')) headers.set('authorization', `Bearer ${typeof token === 'function' ? await token() : token}`)
    return fetch(input, { ...init, headers })
  }) as typeof globalThis.fetch
}
