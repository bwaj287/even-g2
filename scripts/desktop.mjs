import { networkInterfaces } from 'node:os'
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
export function makePairing(list = addresses, listen = start) {
  let current
  let timer
  let busy = false
  function stop() {
    clearTimeout(timer)
    current?.server.close()
    current?.server.closeAllConnections()
    current = undefined
  }
  return async host => {
    const choices = list()
    if (busy) throw Error('正在连接')
    if (host === 'stop') stop()
    else if (host !== undefined) {
      if (!choices.some(item => item.host === host)) throw Error('无可用网卡')
      busy = true
      try {
        stop()
        const { server, url } = await listen({ ...options, host, port: 0 })
        const lifetime = 30 * 60 * 1000
        current = { server, url, until: Date.now() + lifetime }
        timer = setTimeout(stop, lifetime)
      } finally {
        busy = false
      }
    }
    if (!current) return { choices }
    const image = qr.imageSync(current.url, { type: 'png', size: 6, margin: 4 })
    return { choices, until: current.until, qr: 'data:image/png;base64,' + image.toString('base64') }
  }
}

if (import.meta.main) {
  const { server } = await start({ ...options, port: 5178, pairing: makePairing() })
  const idle = setTimeout(() => server.close(), 45 * 60 * 1000)
  server.on('request', () => idle.refresh())
}
