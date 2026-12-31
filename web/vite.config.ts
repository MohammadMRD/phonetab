import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { cpSync, createReadStream, existsSync, statSync } from 'node:fs'
import type { IncomingMessage, Server, ServerResponse } from 'node:http'
import { extname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'
import { browser } from './browser.ts'
import { relay } from './relay.ts'

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

/**
 * The runtime is not part of this package: it is the bundle that the build workflow makes, in ../dist.
 * It is served at runtime/ beside the page, and copied there by a build. PHONETAB_RUNTIME names another folder,
 * or "demo" for the stand-in, which is also what is taken when there is no bundle.
 */
function runtime(): Plugin {
  const asked = process.env.PHONETAB_RUNTIME
  const bundle = asked && asked !== 'demo' ? asked : here('../dist')
  const dir = asked !== 'demo' && existsSync(join(bundle, 'packs.json')) ? bundle : here('./mock-runtime')
  const types: Record<string, string> = { '.js': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm', '.txt': 'text/plain; charset=utf-8' }
  const serve = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const path = decodeURIComponent((req.url ?? '').split('?')[0])
    const at = path.indexOf('/runtime/')
    const file = at < 0 ? '' : join(dir, normalize(path.slice(at + 9)))
    if (!file.startsWith(dir) || !existsSync(file) || !statSync(file).isFile()) return next()
    res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream', 'Content-Length': statSync(file).size, 'Cache-Control': 'no-cache' })
    createReadStream(file).pipe(res)
  }
  return {
    name: 'phonetab-runtime',
    configureServer: server => void server.middlewares.use(serve),
    closeBundle() {
      cpSync(dir, here('./dist/runtime'), { recursive: true, filter: from => !/(^|\/)(index\.html|\.run)$/.test(from) })
    },
  }
}

/** The way out for the apps, at relay beside the page (see relay.ts), and the engine for their web pages, at browser (see browser.ts) */
function network(): Plugin {
  const add = (server: { httpServer: unknown; middlewares: { use(path: string, fn: (req: IncomingMessage, res: ServerResponse) => void): void } }) => {
    server.middlewares.use('/relay', (_, res) => void res.writeHead(204).end())
    if (!server.httpServer) return
    relay(server.httpServer as Server)
    const able = browser(server.httpServer as Server)
    server.middlewares.use('/browser', (_, res) => void res.writeHead(able() ? 204 : 404).end())
  }
  return { name: 'phonetab-relay', configureServer: add, configurePreviewServer: add }
}

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), runtime(), network()],
  resolve: { alias: { '@': here('./src') } },
})
