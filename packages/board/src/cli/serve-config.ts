// `board serve`'s config file. It names how this process serves, not which board to talk to:
// a checkout must not be able to point a token at a host it chooses.
import { readFile, stat } from 'node:fs/promises'
import { dirname, isAbsolute, join, resolve } from 'node:path'

export const SERVE_CONFIG_NAME = 'board.json'

export type ServeConfig = {
  port?: number
  dir?: string
  noInspect?: boolean
  noOpen?: boolean
  tailscale?: string[]
  allowHost?: string[]
  onReady?: string
  watchers?: string
}

const KEYS: Record<string, keyof ServeConfig> = {
  port: 'port',
  dir: 'dir',
  noInspect: 'noInspect',
  'no-inspect': 'noInspect',
  noOpen: 'noOpen',
  'no-open': 'noOpen',
  tailscale: 'tailscale',
  allowHost: 'allowHost',
  'allow-host': 'allowHost',
  onReady: 'onReady',
  'on-ready': 'onReady',
  watchers: 'watchers',
}

const REFUSED = new Set(['url', 'board', 'token', 'scope'])

/** `board.json` in `root`, when it is there. Null when it isn't, so serve with no file is unchanged. */
export async function defaultServeConfig(root: string): Promise<string | null> {
  const path = join(root, SERVE_CONFIG_NAME)
  return (await stat(path).then(() => true, () => false)) ? path : null
}

/** The serve options `file` holds. Paths in it are relative to the file. A `url` is refused. */
export async function readServeConfig(file: string): Promise<ServeConfig> {
  const path = resolve(file)
  const text = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') throw new Error(`Couldn't find ${file}.`)
    throw new Error(`Couldn't read ${file}. ${error.message}`)
  })
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    throw new Error(`${file} isn't JSON.`)
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(`${file} must be a JSON object.`)
  const raw = parsed as Record<string, unknown>
  const refused = Object.keys(raw).find((key) => REFUSED.has(key))
  if (refused) throw new Error(`${file} can't set ${refused}. A serve config doesn't pick a board: use --url or BOARD_URL for that.`)
  const unknown = Object.keys(raw).filter((key) => !Object.hasOwn(KEYS, key))
  if (unknown.length) throw new Error(`${file} has unknown ${unknown.length === 1 ? 'key' : 'keys'} ${unknown.join(', ')}.`)
  const config: ServeConfig = {}
  const fromFile = (value: string) => (isAbsolute(value) ? value : resolve(dirname(path), value))
  for (const [key, value] of Object.entries(raw)) {
    const name = KEYS[key]!
    if (name === 'port') {
      if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 65535) throw new Error(`${file}: port must be 0 to 65535.`)
      config.port = value
    } else if (name === 'noInspect' || name === 'noOpen') {
      if (typeof value !== 'boolean') throw new Error(`${file}: ${key} must be true or false.`)
      config[name] = value
    } else if (name === 'tailscale' || name === 'allowHost') {
      const hosts = Array.isArray(value) ? value : [value]
      if (hosts.some((host) => typeof host !== 'string' || host.length === 0)) throw new Error(`${file}: ${key} must be a host, or a list of them.`)
      config[name] = hosts as string[]
    } else {
      if (typeof value !== 'string' || value.length === 0) throw new Error(`${file}: ${key} must be a path.`)
      config[name] = fromFile(value)
    }
  }
  return config
}
