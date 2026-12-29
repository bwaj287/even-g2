import { networkInterfaces } from 'node:os'
import { readFile } from 'node:fs/promises'
import { X509Certificate } from 'node:crypto'
import { listenHook, queue } from './approvals.mjs'
import qr from 'qr-image'
import { privateIP, start } from './serve.mjs'

const options = {
  pte: process.env.G2_PTE_DIR,
  textile: process.env.G2_TEXTILE_DIR,
  roomFile: process.env.G2_ROOM_FILE,
}

function addresses() {
  return Object.entries(networkInterfaces()).flatMap(([name, entries]) => entries
    .filter(ip => !ip.internal && privateIP(ip.address))
    .map(ip => ({ name, host: ip.address })))
    .sort((a, b) => Number(/virtual|vEthernet/i.test(a.name)) - Number(/virtual|vEthernet/i.test(b.name)))
}

// Only an explicit desktop request opens a listener on the selected adapter.
export async function secureOptions(host, env = process.env) {
  const cert = await readFile(env.G2_TLS_CERT)
  const key = await readFile(env.G2_TLS_KEY)
  const x = new X509Certificate(cert)
  const name = env.G2_TLS_NAME || host
  if (Date.parse(x.validFrom) > Date.now() || Date.parse(x.validTo) <= Date.now() ||
      !(name === host ? x.checkIP(host) : /^[a-z0-9.-]+$/.test(name) && x.checkHost(name))) {
    throw Error('证书与地址不匹配或已过期')
  }
  return { name, tls: { cert, key, minVersion: 'TLSv1.2' }, queue: queue() }
}

export function makePairing(list = addresses, listen = start, env = process.env, hookFile) {
  let current
  let timer
  let busy = false
  async function stop() {
    clearTimeout(timer)
    const session = current
    current = undefined
    session?.server.close()
    session?.server.closeAllConnections()
    await session?.revoke?.()
  }
  return async (host, approval = false) => {
    const choices = list()
    const ready = !!(env.G2_TLS_CERT && env.G2_TLS_KEY)
    if (busy) throw Error('正在连接')
    if (host === 'stop') await stop()
    else if (host !== undefined) {
      if (!choices.some(item => item.host === host)) throw Error('无可用网卡')
      busy = true
      try {
        const secure = approval ? await secureOptions(host, env) : undefined
        await stop()
        const { server, url } = await listen({ ...options, host, port: 0, secure })
        let revoke
        try {
          if (secure) revoke = await listenHook(secure.queue, hookFile)
        } catch (error) { server.close(); throw error }
        const lifetime = 30 * 60 * 1000
        current = { server, url: secure ? url + '#' + secure.queue.ticket : url,
          until: Date.now() + lifetime, revoke, approval }
        timer = setTimeout(stop, lifetime)
      } finally {
        busy = false
      }
    }
    if (!current) return { choices, ready }
    const image = qr.imageSync(current.url, { type: 'png', size: 6, margin: 4 })
    return { choices, ready, approval: current.approval, until: current.until, qr: 'data:image/png;base64,' + image.toString('base64') }
  }
}

if (import.meta.main) {
  const { server } = await start({ ...options, port: 5178, pairing: makePairing() })
  const idle = setTimeout(() => server.close(), 45 * 60 * 1000)
  server.on('request', () => idle.refresh())
}
