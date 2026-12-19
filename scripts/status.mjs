import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { readHome } from './home.mjs'

async function readJson(path) {
  try {
    return JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
}

// Match the 25s cutoff and priority in ErgePC's Stream Deck MacMode.
export function macStatus(heartbeat, now) {
  if (!Number.isFinite(heartbeat?.received_at)) return '无记录'
  const age = now / 1000 - heartbeat.received_at
  if (age < 0 || age > 25) return '回传过期'
  if (heartbeat.gateway_reachable !== true) return '网关异常'
  if (heartbeat.primary_model !== 'qwen3.8:27b') return '配置有变'
  if (heartbeat.probe_reason === 'pc_game_mode') return '游戏暂停'
  return heartbeat.probe_status === 'healthy' ? '正常' : '探测异常'
}

// Jarvis Home pilot/room-relay.py snapshot. Only expose fresh, matching readings.
export function roomLines(snapshot, now) {
  const fields = [
    ['temperature', '温度', '°C', -50, 100],
    ['humidity', '湿度', '%', 0, 100],
    ['co2', 'CO2', 'ppm', 1, 100000],
  ]
  if (!Number.isSafeInteger(snapshot?.queriedMs) || snapshot.queriedMs > now + 1000 ||
      now - snapshot.queriedMs > 300000) return ['房间快照缺失或过期']

  return fields.map(([key, name, unit, min, max]) => {
    const item = snapshot.items?.[key]
    const value = item?.value
    const report = Date.parse(item?.last_reported ?? item?.last_updated)
    const valid = item?.unit === unit && Number.isFinite(value) && value >= min && value <= max &&
      Number.isFinite(report) && report <= snapshot.queriedMs + 1000 && now - report <= 300000 &&
      item.miMatches !== false
    return name + '    ' + (valid ? Number(value.toFixed(1)) + ' ' + unit : '暂无有效读数')
  })
}

async function probe(endpoint) {
  try {
    const response = await fetch('http://127.0.0.1:' + endpoint, {
      redirect: 'error', signal: AbortSignal.timeout(1500),
    })
    return response.ok ? await response.json() : null
  } catch {
    return null
  }
}

export async function readStatus(roomFile) {
  const [proxy, backend, mode, mac, room, home] = await Promise.all([
    probe('11434/api/version'), probe('11435/api/version'), probe('4011/game-mode'),
    readJson(join(homedir(), 'ErgePC', 'mac-health.json')),
    roomFile ? readJson(roomFile) : null,
    readHome(),
  ])
  const now = Date.now()
  const ollama = [proxy, backend].every(data => typeof data?.version === 'string' && data.version)
  const game = typeof mode?.game_mode === 'boolean' ? (mode.game_mode ? '开启' : '关闭') : '未知'
  return {
    checkedAt: now,
    home,
    device: [
      'Ollama    ' + (ollama ? '服务可达' : '连接异常'),
      '游戏模式    ' + game,
      '二哥 Mac    ' + macStatus(mac, now),
    ],
    room: roomFile ? roomLines(room, now) : undefined,
  }
}
