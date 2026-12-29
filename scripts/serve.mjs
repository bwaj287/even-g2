import { randomBytes } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { createServer } from 'node:http'
import { createServer as createSecureServer } from 'node:https'
import { body } from './approvals.mjs'
import { isIPv4 } from 'node:net'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'
import { readStatus } from './status.mjs'
import { readStudy } from './study.mjs'
import { readAgents } from './codex.mjs'

const dist = new URL('../dist/', import.meta.url)

export const privateIP = host => isIPv4(host) && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)

export async function start({ host = '127.0.0.1', port = 5173, pte, textile, roomFile, status = readStatus, pairing, secure } = {}) {
  const lan = host !== '127.0.0.1'
  if (lan && (!privateIP(host) || pairing)) {
    throw new Error('请指定本机的私有局域网 IPv4 地址')
  }

  // Serve only the build, never the checkout, source files or local paths.
  const prefix = lan || secure ? '/' + randomBytes(20).toString('hex') + '/' : '/'
  const scheme = secure ? 'https://' : 'http://'
  const address = secure?.name || host
  const cards = await readStudy({ pte, textile })
  const index = (await readFile(new URL('index.html', dist), 'utf8'))
    .replace('<head>', '<head><meta name="g2-local" content="' + (secure ? 'secure' : pairing ? 'desktop' : '1') + '">')
  const files = new Map([['', ['text/html', index]], ['study.json', ['application/json', JSON.stringify(cards)]]])
  for (const name of await readdir(new URL('assets/', dist))) {
    if (!/^[\w.-]+\.(js|css)$/.test(name)) continue
    const mime = name.endsWith('.js') ? 'text/javascript' : 'text/css'
    files.set('assets/' + name, [mime, await readFile(new URL('assets/' + name, dist))])
  }

  const server = secure ? createSecureServer(secure.tls) : createServer()
  server.on('request', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    const authority = address + ':' + server.address().port
    res.setHeader('X-Frame-Options', 'DENY')
    if (req.headers.host !== authority ||
        (req.headers.origin && req.headers.origin !== scheme + authority) ||
        !req.url.startsWith(prefix)) {
      return res.writeHead(403).end()
    }
    const [path, query] = req.url.slice(prefix.length).split('?')
    try {
      if (secure && path === 'decision.json') {
        if (req.method !== 'POST' || req.headers.origin !== scheme + authority ||
            req.headers['content-type'] !== 'application/json') return res.writeHead(403).end()
        const result = secure.queue.request(req.headers['x-glance-session'], JSON.parse(await body(req)))
        if (!result) return res.writeHead(409).end()
        return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result))
      }
      if (pairing && path === 'pair.json') {
        const change = req.method === 'POST' && req.headers.origin === 'http://' + authority &&
          req.headers['x-glance'] === '1'
        if (!change && req.method !== 'GET') return res.writeHead(403).end()
        const params = new URLSearchParams(query)
        const result = await pairing(change ? params.get('host') : undefined, change && params.get('secure') === '1')
        return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(result))
      }
      if (req.method !== 'GET') return res.writeHead(405).end()
      if (pairing && path === 'health') return res.end('glance-v1')
      const file = path === 'agents.json' ? ['application/json', JSON.stringify(readAgents())]
        : path === 'status.json'
        ? ['application/json', JSON.stringify(await status(roomFile))]
        : files.get(path)
      if (!file) return res.writeHead(404).end()
      res.writeHead(200, { 'Content-Type': file[0] + '; charset=utf-8' }).end(file[1])
    } catch {
      res.writeHead(503).end()
    }
  })
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, resolve)
  })
  return { server, url: scheme + address + ':' + server.address().port + prefix, count: cards.length }
}

if (import.meta.main) {
  const host = process.argv[2] ?? '127.0.0.1'
  const { url, count } = await start({
    host, pte: process.env.G2_PTE_DIR, textile: process.env.G2_TEXTILE_DIR, roomFile: process.env.G2_ROOM_FILE,
  })
  console.log('Glance · ' + count + ' 张复习卡 · Ctrl+C 停止\n' + url)
  if (host !== '127.0.0.1') {
    console.log('仅在可信局域网中扫描。持有此链接的人可查看 Codex 任务名称、进度、家庭设备、环境读数、电脑状态和复习卡。')
    const cli = fileURLToPath(new URL('../node_modules/@evenrealities/evenhub-cli/main.js', import.meta.url))
    execFileSync(process.execPath, [cli, 'qr', '--url', url], { stdio: 'inherit' })
  }
}
