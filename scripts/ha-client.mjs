import { isIPv4 } from 'node:net'
import { isAbsolute, join } from 'node:path'
import { pathToFileURL } from 'node:url'

function localOrigin(value) {
  const match = /^https?:\/\/([\d.]+)(?::\d+)?\/?$/.exec(value)
  const host = match?.[1]
  if (!host || !isIPv4(host) || !/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)) {
    throw Error()
  }
  return new URL(value).origin
}

async function renew(client) {
  const load = file => import(pathToFileURL(join(client.dir, 'pilot', file)).href)
  const [{ roomConfig }, { openHaSession }, { windowsHaStore }, { fetchHa }] = await Promise.all([
    load('room-config.mjs'), load('ha-login.mjs'), load('ha-session-store.mjs'), load('ha-fetch.mjs'),
  ])
  const config = await roomConfig()
  // The old name selects the Windows session. Only the pinned LAN origin receives requests.
  const saved = await windowsHaStore(new URL(config.haUrl).origin).load()
  if (!saved) throw Error()
  const { token } = await openHaSession(client.origin, {
    store: { load: async () => saved },
    async fetchImpl(url, options) {
      if (url.href !== client.origin + '/auth/token' || options.method !== 'POST' ||
          options.body.get('grant_type') !== 'refresh_token') throw Error()
      const res = await fetchHa(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(5000) })
      // A returned invalid_grant would make the interactive helper open a login listener.
      if (!res.ok) {
        await res.body?.cancel()
        throw Error()
      }
      return res
    },
  })
  if (!token) throw Error()
  client.token = token
  client.sensors = config.sensors
  client.tokenUntil = Date.now() + 240_000
}

function snapshot(client, includeRegistry) {
  const requests = [['states', 'get_states']]
  if (includeRegistry) requests.push(
    ['devices', 'config/device_registry/list'],
    ['areas', 'config/area_registry/list'],
    ['entities', 'config/entity_registry/list'],
  )
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(client.origin.replace(/^http/, 'ws') + '/api/websocket')
    const timer = setTimeout(fail, 5000)
    let phase = 'initial'
    const data = {}
    function finish(ok) {
      if (phase === 'done') return
      phase = 'done'
      clearTimeout(timer)
      socket.close()
      if (ok) resolve(data)
      else reject(Error())
    }
    function fail() { finish(false) }
    socket.onerror = socket.onclose = fail
    socket.onmessage = event => {
      try {
        const message = JSON.parse(event.data)
        if (message.type === 'auth_required' && phase === 'initial') {
          phase = 'auth'
          socket.send(JSON.stringify({ type: 'auth', access_token: client.token }))
        } else if (message.type === 'auth_ok' && phase === 'auth') {
          phase = 'results'
          requests.forEach(([, type], index) => socket.send(JSON.stringify({ id: index + 1, type })))
        } else if (message.type === 'result' && phase === 'results') {
          const key = requests[message.id - 1]?.[0]
          if (!key || data[key] || message.success !== true || !Array.isArray(message.result)) return fail()
          data[key] = message.result
          if (Object.keys(data).length === requests.length) finish(true)
        } else {
          if (message.type === 'auth_invalid') client.tokenUntil = 0
          fail()
        }
      } catch {
        fail()
      }
    }
  })
}

async function refresh(client) {
  if (!(client.tokenUntil > Date.now())) await renew(client)
  const includeRegistry = !(client.registryUntil > Date.now())
  const data = await snapshot(client, includeRegistry)
  if (includeRegistry) client.registryUntil = Date.now() + 300_000
  client.data = { ...client.data, ...data, sensors: client.sensors, checkedAt: Date.now() }
  client.until = Date.now() + 10_000
  return client.data
}

let current

// Server-side only. Callers must project a safe subset before serving anything over HTTP.
export async function readRegistry() {
  try {
    const dir = process.env.G2_JARVIS_DIR
    const origin = localOrigin(process.env.G2_HA_ORIGIN)
    if (!dir || !isAbsolute(dir) || /^[\\/]{2}/.test(dir)) throw Error()
    if (current?.dir !== dir || current?.origin !== origin) current = { dir, origin }
    const client = current
    if (client.until > Date.now()) return client.data
    client.pending ??= refresh(client).finally(() => { client.pending = undefined })
    return await client.pending
  } catch {
    throw Error('暂时无法读取家庭设备')
  }
}
