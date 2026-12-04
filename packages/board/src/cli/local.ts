// The standalone `board` CLI's own commands, which run something on this machine: `inspect`, the
// board in your browser, and `serve`, a `local()` board. An app that embeds board's CLI leaves them
// out, so it never loads the inspector or a local board.
import { appendFile, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { projectDir } from '../client/node.ts'
import { createInspector } from '../inspect/server.ts'
import { option } from './commands.ts'
import { defaultServeConfig, readServeConfig } from './serve-config.ts'
import type { Watcher } from '../server/watcher.ts'
import { allowedHosts, stopped } from './inspect.ts'
import type { Command, CommandContext } from './main.ts'

/** Keeps the local board's log (`.board/`) out of the project's Git. */
async function ignoreLog(root: string) {
  const path = join(root, '.gitignore')
  const ignore = await readFile(path, 'utf8').catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return ''
    throw error
  })
  if (!ignore.split(/\r?\n/).some((line) => /^\/?\.board\/?$/.test(line)))
    await appendFile(path, `${ignore && !ignore.endsWith('\n') ? '\n' : ''}.board/\n`)
}

const inspect: Command = {
  spec: {
    name: 'inspect',
    description: 'the board in your browser, as you: read, post, react (local only)',
    arguments: [],
    options: [option('port', 'the port to listen on (default: a free one)'), option('no-open'), option('allow-host')],
    examples: [
      { name: 'open the board in your browser', value: 'inspect' },
      { name: 'serve it behind a proxy on another name', value: 'inspect --allow-host box.tailnet.ts.net' },
    ],
  },
  async run(args, context: CommandContext) {
    if (args.length > 0) throw context.usage('inspect takes no arguments: pass its port with --port.')
    // Loaded only now: the page comes with it.
    return (await import('./inspect.ts')).inspect(context)
  },
}

const serve: Command = {
  spec: {
    name: 'serve',
    description:
      "run a board on this machine (127.0.0.1:4100, no sync) and open the inspector: other commands reach it with --url or BOARD_URL. Its log lives in .board/, and you're local:user:<your OS user>",
    arguments: [],
    options: [
      option('port', 'the port to listen on (default: 4100)'),
      option('dir'),
      option('no-inspect'),
      option('no-open'),
      option('allow-host', 'also answer requests for this host, from a proxy in front: the board is at its URL there, and whoever reaches the inspector there acts as you'),
      option('tailscale'),
      option('on-ready', 'run this file, with the task id, when a task is created or becomes ready'),
      option('watchers', 'a module of watchers to run in this process'),
      option('config', 'a board.json of these options. board.json in the project is used when this is left out and the file is there'),
    ],
    examples: [
      { name: 'run a board here, and open it', value: 'serve' },
      { name: 'share it on your tailnet, behind tailscale serve', value: 'serve --tailscale box.tailnet.ts.net' },
      { name: 'serve it behind another proxy, on another name', value: 'serve --allow-host box.example.com' },
      { name: 'run a file when a task is ready', value: 'serve --on-ready handle-task.mjs --no-open' },
      { name: 'take the listener and the port from a file', value: 'serve --config board.json' },
    ],
  },
  async run(args, { flags, out, usage, portFlag, connection, openBrowser }: CommandContext) {
    if (args.length > 0) throw usage('serve takes no arguments: pass its port with --port, and its directory with --dir.')
    const root = projectDir()
    const configPath = flags.config ?? (await defaultServeConfig(root))
    const config = configPath ? await readServeConfig(configPath).catch((error: unknown) => { throw usage(error instanceof Error ? error.message : 'bad config') }) : {}
    const port = portFlag() ?? config.port
    const hosts = flags['allow-host']?.length ? allowedHosts({ flags, usage }) : hostsOf(config.allowHost, 'allow-host', usage)
    const tailscale = flags.tailscale?.length ? allowedHosts({ flags, usage }, 'tailscale') : hostsOf(config.tailscale, 'tailscale', usage)
    // Another proxy to the same port could carry a caller's own Tailscale-User-Login, at Tailscale's host.
    if (tailscale.length > 0 && hosts.length > 0)
      throw usage("--tailscale takes Tailscale's word for who's calling, which another proxy in front could forge: it doesn't go with --allow-host.")
    const { serveLocal } = await import('./serve.ts')
    const watchersFile = flags.watchers ?? config.watchers
    const onReady = flags['on-ready'] ? resolve(flags['on-ready']) : config.onReady
    const watch = watchersFile ? await loadWatchers(watchersFile, usage) : undefined
    const dir = flags.dir ?? config.dir ?? join(root, '.board')
    const local = await serveLocal({
      dir,
      hosts,
      tailscale,
      ...(port !== undefined ? { port } : {}),
      ...(watch ? { watch } : {}),
      ...(onReady ? { onReady } : {}),
    })
    let inspector: { close(): void } | null = null
    try {
      if (!flags.dir && !config.dir) await ignoreLog(root)
      out(`serving a local board at ${local.url} as ${local.principal}, its log in ${local.dir}  (Ctrl-C to stop)`)
      if (configPath) out(`config  ${configPath}`)
      if (onReady) out(`on a ready task, running ${onReady}`)
      if (watchersFile) out(`watchers from ${watchersFile}`)
      out(`reach it with --url ${local.url}, or BOARD_URL=${local.url}`)
      // What to hand the people on it, and the one command that puts Tailscale in front.
      for (const host of new Set(tailscale.map((named) => new URL(`https://${named}`).host)))
        out(`on your tailnet, behind tailscale serve --bg ${local.port}: BOARD_URL=https://${host}/api/board`)
      if (!(flags['no-inspect'] || config.noInspect)) {
        // With this board's token, whatever BOARD_TOKEN says, and on the board's own server: one port to open, or to proxy.
        const { board } = connection(local.url, { token: local.token })
        const page = (await createInspector({ client: board.as(null), hosts: [...hosts, ...tailscale], visitor: local.visitor })).at(local.port)
        inspector = page
        local.page(page.handle)
        const at = new URL(local.url).origin
        out(`inspector at ${at}`)
        if (!(flags['no-open'] || config.noOpen)) openBrowser(at)
      }
      await stopped()
    } finally {
      inspector?.close()
      await local.close()
    }
    return 0
  },
}

/** Hosts from a config file, checked the same way `--allow-host` and `--tailscale` are. */
function hostsOf(hosts: string[] | undefined, flag: 'allow-host' | 'tailscale', usage: (message: string) => Error): string[] {
  const bad = (hosts ?? []).find((host) => !/^[a-z0-9.-]+(:\d+)?$/i.test(host))
  if (bad !== undefined) throw usage(`--${flag} takes a host, with a port if it isn't the default, like box.tailnet.ts.net: not ${bad}.`)
  return [...new Set((hosts ?? []).flatMap((host) => [host, host.replace(/:(443|80)$/, '')]))]
}

/** Watchers a `--watchers` module exports: `{ tasks: { tail, run } }`, or that as the default export. */
async function loadWatchers(file: string, usage: (message: string) => Error): Promise<Record<string, Watcher>> {
  const path = resolve(file)
  const loaded = await import(pathToFileURL(path).href).catch((error: unknown) => {
    throw usage(`Can't load watchers from ${file}. ${error instanceof Error ? error.message : 'import failed'}`)
  })
  const watch = (loaded as { watch?: unknown; default?: unknown }).watch ?? (loaded as { default?: unknown }).default
  if (!watch || typeof watch !== 'object' || Array.isArray(watch))
    throw usage(`${file} must export watchers, as { tasks: { tail, run } }, or as its default export.`)
  for (const [id, watcher] of Object.entries(watch)) {
    const candidate = watcher as Partial<Watcher> | null
    if (!candidate || typeof candidate.tail !== 'string' || typeof candidate.run !== 'function')
      throw usage(`${file} exports ${id}, which isn't a watcher: it needs a tail and a run.`)
  }
  return watch as Record<string, Watcher>
}

/** The commands only the standalone `board` has, in the order its help lists them. */
const mcp: Command = {
  spec: {
    name: 'mcp',
    description: 'the board as an MCP server: stdio, or HTTP with --http. tasks_create can attach files',
    arguments: [],
    options: [
      option('http', 'serve Streamable HTTP on 127.0.0.1 instead of stdio'),
      option('port', 'with --http: the port to listen on (default: 4101)'),
      option('token', 'with --http: the bearer token clients send. BOARD_MCP_TOKEN is the same'),
    ],
    examples: [
      { name: 'speak MCP on stdio, for a local client', value: 'mcp' },
      { name: 'serve it over HTTP, for a remote client', value: 'mcp --http --port 4101 --token secret' },
    ],
  },
  async run(args, context) {
    if (args.length > 0) throw context.usage('mcp takes no arguments: --http serves it over HTTP, and --port picks the port.')
    if (context.flags.http && !context.flags.token && !process.env.BOARD_MCP_TOKEN)
      throw context.usage('mcp --http needs a bearer token: pass --token, or set BOARD_MCP_TOKEN.')
    return (await import('./mcp-serve.ts')).serveMcp(context)
  },
}

export const local: Record<string, Command> = { inspect, serve, mcp }
