import { randomBytes, createHmac, createHash, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'
import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises'
import { join, basename, dirname } from 'node:path'
import { homedir } from 'node:os'

const token = () => randomBytes(32).toString('hex')
const equal = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === 64 &&
  /^[a-f0-9]{64}$/.test(a) && /^[a-f0-9]{64}$/.test(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b))
const mac = (key, text) => createHmac('sha256', key).update(text).digest('hex')
export const rendezvous = join(process.env.LOCALAPPDATA || homedir(), 'EvenG2', 'active-approval.json')

// Only exact, short operations whose complete scope fits on the G2. Unknown
// permission metadata, patches, network requests and arbitrary text stay on PC.
const commands = new Set(['Get-Date', 'Get-Location', 'Get-ChildItem', 'Get-ChildItem -Name',
  'Get-ChildItem -Force', 'Get-TimeZone', 'Get-Host', 'Get-Culture', 'Get-Process'])
export function describe(event) {
  const input = event?.tool_input
  if (event?.hook_event_name !== 'PermissionRequest' || event.tool_name !== 'Bash' ||
      typeof event.cwd !== 'string' || !event.session_id || !event.turn_id ||
      input?.sandbox_permissions !== 'require_escalated' || !commands.has(input.command) ||
      Object.keys(input).some(k => !['command','description','sandbox_permissions'].includes(k))) return
  const project = basename(event.cwd)
  if (!/^[\p{L}\p{N}_. -]{1,18}$/u.test(project) ||
      typeof event.session_id !== 'string' || typeof event.turn_id !== 'string') return
  const agent = createHash('sha256').update(event.session_id).digest('hex').slice(0, 4)
  return { project, agent, command: input.command }
}

export async function body(stream, limit = 1024) {
  let text = ''
  stream.setEncoding('utf8')
  for await (const part of stream) {
    text += part
    if (text.length > limit) throw Error('Request too large')
  }
  return text
}

// One secure QR session, one claimed client. The head stays stable even if
// the ordinary read-only agent feed reorders. No decisions survive reconnect.
export function queue(now = Date.now) {
  const ticket = token()
  let owner, last = -Infinity, closed = false
  const pending = new Map()
  const head = () => pending.values().next().value
  function finish(id, result = 'pass') {
    const item = pending.get(id)
    if (!item) return
    pending.delete(id)
    item.resolve(result)
  }
  function clear() {
    last = -Infinity
    for (const id of pending.keys()) finish(id)
  }
  function expire() {
    const time = now()
    if (time - last >= 4500 || time < last) clear()
    for (const [id, item] of pending) if (time >= item.view.until) finish(id)
  }
  return {
    ticket, expire,
    close() { closed = true; clear() },
    offer(view, signal) {
      expire()
      if (closed || !Number.isFinite(last) || pending.size >= 6 || signal.aborted) return Promise.resolve('pass')
      const id = token()
      return new Promise(resolve => {
        pending.set(id, { view: { ...view, id, until: now() + 45000 }, resolve })
        signal.addEventListener('abort', () => finish(id), { once: true })
      })
    },
    request(auth, data) {
      expire()
      if (closed || !data) return
      if (data.op === 'claim' && !owner && equal(auth, ticket)) {
        owner = token()
        return { owner }
      }
      if (!equal(auth, owner)) return
      if (data.op === 'leave') { clear(); return { ok: true } }
      const item = head()
      if (data.op === 'poll') {
        last = now()
        return { current: item?.view ?? null }
      }
      if (!item || !equal(data.id, item.view.id)) return
      if (data.op === 'pass') {
        finish(data.id)
        return { ok: true }
      }
      if (!['allow','deny'].includes(data.choice)) return
      if (data.op === 'review') {
        item.review = { nonce: token(), choice: data.choice, at: now() }
        return { nonce: item.review.nonce }
      }
      const review = item.review
      if (data.op !== 'commit' || !review || !equal(data.nonce, review.nonce) ||
          review.choice !== data.choice || now() - review.at < 750 || now() - review.at >= 8000) return
      finish(data.id, data.choice)
      return { ok: true }
    },
  }
}

// The local Hook and listener authenticate both directions. A stale port or
// unrelated localhost service cannot manufacture an allow response.
export async function listenHook(q, file = rendezvous) {
  const key = token()
  const used = new Set()
  const server = createServer(async (req, res) => {
    const fail = () => res.writeHead(403).end()
    if (req.method !== 'POST' || req.url !== '/' || req.headers.origin) return fail()
    try {
      const text = await body(req, 4096)
      if (!equal(req.headers['x-glance-hook'], mac(key, text))) return fail()
      const { nonce, event } = JSON.parse(text)
      const view = describe(event)
      if (!view || !equal(nonce, nonce) || used.has(nonce) || used.size >= 2000) return fail()
      used.add(nonce)
      const abort = new AbortController()
      res.once('close', () => abort.abort())
      if (res.destroyed) return
      const result = await q.offer(view, abort.signal)
      res.end(JSON.stringify({ result, proof: mac(key, text + '\n' + result) }))
    } catch { fail() }
  })
  await new Promise((ok, fail) => server.once('error', fail).listen(0, '127.0.0.1', ok))
  const port = server.address().port
  try {
    await mkdir(dirname(file), { recursive: true, mode: 0o700 })
    await writeFile(file, JSON.stringify({ port, key }), { mode: 0o600 })
  } catch (e) { server.close(); throw e }
  const timer = setInterval(q.expire, 250)
  return async () => {
    clearInterval(timer)
    q.close()
    server.close()
    try {
      if (JSON.parse(await readFile(file,'utf8')).key === key) await unlink(file)
    } catch { /* already revoked */ }
  }
}

export async function ask(event, file = rendezvous) {
  if (!describe(event)) return
  const { port, key } = JSON.parse(await readFile(file,'utf8'))
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !equal(key,key)) return
  // Keep the original request local. Never forward descriptions or transcripts.
  const text = JSON.stringify({ nonce: token(), event: {
    hook_event_name: event.hook_event_name, session_id: event.session_id, turn_id: event.turn_id,
    cwd: event.cwd, tool_name: event.tool_name,
    tool_input: { command: event.tool_input.command, sandbox_permissions: event.tool_input.sandbox_permissions },
  } })
  const response = await fetch('http://127.0.0.1:' + port + '/', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(49000),
    headers: { 'X-Glance-Hook': mac(key, text) }, body: text,
  })
  if (!response.ok) return
  const { result, proof } = await response.json()
  if (['allow','deny'].includes(result) && equal(proof, mac(key, text + '\n' + result))) {
    return { hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: { behavior: result } } }
  }
}

if (import.meta.main) {
  try {
    const output = await ask(JSON.parse(await body(process.stdin, 32768)))
    if (output) console.log(JSON.stringify(output))
  } catch { /* no decision: let Codex ask on the computer */ }
}
