import assert from 'node:assert/strict'
import test from 'node:test'
import { start, privateIP } from '../scripts/serve.mjs'
import { makePairing } from '../scripts/desktop.mjs'

test('only same-origin desktop actions may start or stop a temporary session', async t => {
  let listens = 0, closes = 0
  const pairing = makePairing(() => [{ name: 'test', host: '192.168.1.8' }], async () => {
    listens++
    return { server: { close() { closes++ }, closeAllConnections() {} }, url: 'http://192.168.1.8:1234/abc/' }
  })
  const { server, url } = await start({ port: 0, pairing, status: () => ({ device: ['test'] }) })
  t.after(() => { server.close(); return pairing('stop') })
  const share = url + 'pair.json?host=192.168.1.8'
  const opts = { method: 'POST', headers: { origin: new URL(url).origin, 'x-glance': '1' } }
  assert.equal(await (await fetch(url + 'health')).text(), 'glance-v1')
  assert.equal((await fetch(url + '.env.local')).status, 404)
  assert.equal((await fetch(url + 'status.json', { headers: { origin: 'http://outside.invalid' } })).status, 403)
  assert.equal((await fetch(share, { method: 'POST' })).status, 403)
  assert.equal((await (await fetch(share)).json()).qr, undefined)
  assert.equal(listens, 0)
  const data = await (await fetch(share, opts)).json()
  assert.match(data.qr, /^data:image\/png;base64,/)
  assert.equal(listens, 1)
  await fetch(url + 'pair.json?host=stop', opts)
  assert.equal(closes, 1)
  assert.equal((await (await fetch(share)).json()).qr, undefined)
})

test('no public bind, no controls on preview host', async t => {
  assert.ok(privateIP('192.168.1.9'))
  assert.ok(!privateIP('0.0.0.0'))
  await assert.rejects(start({ host: '0.0.0.0', port: 0 }))
  const { server, url } = await start({ port: 0 })
  t.after(() => server.close())
  assert.equal((await fetch(url + 'pair.json')).status, 404)
  assert.equal((await fetch(url + 'status.json', { method: 'POST' })).status, 405)
  assert.equal((await fetch(url + 'scripts/serve.mjs')).status, 404)
})
