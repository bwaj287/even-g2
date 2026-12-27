import { closeSync, openSync, readSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

// Supplemental signal for Windows-native approval prompts. Absence of a desktop
// notification does not mean that every tool has already been authorized.
export function notice(line, requests) {
  if (!line.includes('[desktop-notifications]')) return
  const id = /\bconversationId=([a-f0-9-]{36})\b/i.exec(line)?.[1]
  const time = Date.parse(line.slice(0,24))
  if (!id || !Number.isFinite(time) || requests.get(id)?.time > time) return
  if (/show notification\b/.test(line) && /\bkind=(approval|permission|request-approval)\b/.test(line)) {
    requests.set(id, { time })
  } else if (/kind=turn-complete\b|approval-resolved\b/.test(line)) requests.delete(id)
}

const offsets = new Map()
const requests = new Map()
export function desktopRequests(now) {
  requests.available = false
  if (!process.env.LOCALAPPDATA) return requests
  const root = join(process.env.LOCALAPPDATA, 'Packages', 'OpenAI.Codex_2p2nqsd0c76g0', 'LocalCache', 'Local', 'Codex', 'Logs')
  for (const [id, item] of requests) if (now - item.time > 3600000) requests.delete(id)
  // Logs use UTC dates; include yesterday to handle a process spanning midnight.
  for (const day of [now - 86400000, now]) {
    const dir = join(root, ...new Date(day).toISOString().slice(0,10).split('-'))
    try {
      for (const file of readdirSync(dir)) {
        if (!/^codex-desktop-.*\.log$/.test(file)) continue
        const path = join(dir, file)
        const { mtimeMs, size } = statSync(path)
        if (now - mtimeMs > 3600000) continue
        requests.available = true
        const last = offsets.get(path) ?? 0
        if (size === last) continue
        const from = Math.max(0, size - 512 * 1024, last > size ? 0 : last)
        const fd = openSync(path, 'r')
        try {
          const buffer = Buffer.alloc(size - from)
          const length = readSync(fd, buffer, 0, buffer.length, from)
          const end = buffer.lastIndexOf(10, length - 1) + 1
          for (const line of buffer.toString('utf8', 0, end).split('\n')) notice(line, requests)
          offsets.set(path, from + end)
        } finally { closeSync(fd) }
      }
    } catch { /* optional; the database question feed is independent */ }
  }
  return requests
}
