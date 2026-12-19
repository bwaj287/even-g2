import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { readRegistry } from '../scripts/ha-client.mjs'

// Resolve all four imports to these test doubles, without loading Jarvis or opening a socket.
const fakeRoot = new URL('./fake-jarvis/', import.meta.url)
const origin = 'https://192.168.100.20:8123'
const unavailable = { message: '暂时无法读取家庭设备' }
let fixture

export const roomConfig = () => ({ haUrl: 'http://example.local:8123/path', sensors: ['example'] })
export function windowsHaStore(key) {
  assert.equal(key, 'http://example.local:8123')
  return { load: async () => fixture.saved }
}
export async function openHaSession(target, { store, fetchImpl }) {
  fixture.logins++
  const saved = await store.load()
  const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: saved })
  const res = await fetchImpl(new URL('/auth/token', target), { method: 'POST', body })
  if (!res.ok || !saved) fixture.interactive = true
  return { token: 'example-access' }
}
export function fetchHa(url, options) {
  assert.equal(url.href, origin + '/auth/token')
  assert.equal(options.redirect, 'error')
  return { ok: fixture.ok }
}

class FakeSocket {
  constructor(url) {
    assert.equal(url, 'wss://192.168.100.20:8123/api/websocket')
    fixture.sockets++
    queueMicrotask(() => {
      if (fixture.mode === 'timeout') fixture.tick(5000)
      else if (fixture.mode === 'disconnect') this.onclose()
      else this.emit({ type: 'auth_required' })
    })
  }
  emit(message) { this.onmessage({ data: JSON.stringify(message) }) }
  send(raw) {
    const message = JSON.parse(raw)
    if (message.type === 'auth') {
      assert.equal(message.access_token, 'example-access')
      this.emit({ type: fixture.mode === 'invalid' ? 'auth_invalid' : 'auth_ok' })
      return
    }
    fixture.requests.push(message.type)
    this.emit({ type: 'result', id: message.id, success: true, result: [message.type] })
  }
  close() { fixture.closed++ }
}

test('only renews an existing session and reads cached HA data over the pinned LAN origin', async t => {
  const hook = registerHooks({
    resolve(url, context, next) {
      if (url.startsWith(fakeRoot.href)) return { url: import.meta.url, shortCircuit: true }
      return next(url, context)
    },
  })
  t.after(() => hook.deregister())
  t.mock.property(process, 'env', { ...process.env, G2_JARVIS_DIR: fileURLToPath(fakeRoot) })
  t.mock.property(globalThis, 'WebSocket', FakeSocket)
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'] })
  fixture = {
    logins: 0, sockets: 0, closed: 0, requests: [], interactive: false,
    tick: ms => t.mock.timers.tick(ms),
  }
  for (const target of ['http://localhost', 'http://10.0.0.1/test', 'http://10.1', 'http://8.8.8.8',
    'http://172.32.0.1', 'https://user@192.168.1.1', 'ws://10.0.0.1', origin + '?query']) {
    process.env.G2_HA_ORIGIN = target
    await assert.rejects(readRegistry(), unavailable)
  }
  process.env.G2_HA_ORIGIN = origin
  await assert.rejects(readRegistry(), unavailable)
  assert.equal(fixture.logins, 0)
  fixture.saved = 'example-refresh'
  fixture.ok = false
  await assert.rejects(readRegistry(), unavailable)
  assert.equal(fixture.interactive, false)
  assert.equal(fixture.sockets, 0)

  fixture.ok = true
  const [first, second] = await Promise.all([readRegistry(), readRegistry()])
  assert.equal(first, second)
  assert.deepEqual(first, {
    devices: ['config/device_registry/list'], areas: ['config/area_registry/list'], checkedAt: Date.now(),
    entities: ['config/entity_registry/list'], states: ['get_states'], sensors: ['example'],
  })
  assert.equal(await readRegistry(), first)
  assert.equal(fixture.sockets, 1)
  fixture.tick(10_000)
  await readRegistry()
  assert.deepEqual(fixture.requests.slice(4), ['get_states'])
  assert.equal(fixture.logins, 2)
  fixture.tick(290_000)
  await readRegistry()
  assert.equal(fixture.requests.length, 9)
  assert.equal(fixture.logins, 3)
  fixture.tick(10_000)
  for (const mode of ['timeout', 'disconnect', 'invalid']) {
    fixture.mode = mode
    await assert.rejects(readRegistry(), unavailable)
  }
  fixture.mode = 'ok'
  await readRegistry()
  assert.equal(fixture.logins, 4)
  assert.equal(fixture.closed, fixture.sockets)
})
