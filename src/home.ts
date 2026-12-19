import type { Home } from './cards'
import './home.css'

function node<K extends keyof HTMLElementTagNameMap>(tag: K, ...content: (Node | string)[]) {
  const element = document.createElement(tag)
  element.append(...content)
  return element
}

function timestamp(ms: number | null, now: number, action = '上报') {
  if (ms == null || !Number.isFinite(ms) || ms <= 0) return node('small', action + '时间未知')
  const date = new Date(ms)
  const stale = now - ms > 5 * 60_000
  const today = new Date(now)
  const day = date.toDateString() === today.toDateString() ? '' :
    (date.getFullYear() !== today.getFullYear() ? date.getFullYear() + '/' : '') +
    (date.getMonth() + 1) + '/' + date.getDate() + ' '
  const clock = date.toTimeString().slice(0, day ? 5 : 8)
  const text = node('small', (stale ? '历史 ' : '') + day + clock + ' ' + action)
  text.title = date.toLocaleString('zh-CN', { hour12: false })
  if (stale) text.className = 'history'
  return text
}

// Reuse the actual buttons so polling doesn't interrupt focus or a tap in progress.
function rows(parent: HTMLElement) {
  const existing = new Map(Array.from(parent.children, el => [(el as HTMLElement).dataset.key, el]))
  let index = 0
  return {
    add<K extends keyof HTMLElementTagNameMap>(tag: K, ...id: (string | number)[]) {
      const key = JSON.stringify([tag, ...id])
      const row = (existing.get(key) ?? node(tag)) as HTMLElementTagNameMap[K]
      row.dataset.key = key
      const current = parent.children.item(index++)
      if (row !== current) parent.insertBefore(row, current)
      existing.delete(key)
      return row
    },
    finish() { existing.forEach(el => el.remove()) },
  }
}

export function renderHome(
  root: HTMLElement, home: Home | undefined, select: (room: string, index: number) => void,
) {
  if (!home || home.error) {
    root.replaceChildren(node('h2', '家庭详情'), node('p', home?.error || '暂时无法读取家庭数据，请稍后刷新。'))
    return
  }

  const now = Date.now()
  const focus = root.querySelector<HTMLElement>(':focus')
  const names = new Set([...home.rooms.map(r => r.name), ...home.readings.map(r => r.room)])
  const room = root.dataset.room && names.has(root.dataset.room) ? root.dataset.room : ''
  const readings = home.readings.filter(r => !room || r.room === room)
  const rooms = home.rooms.filter(r => !room || r.name === room)
  const count = rooms.reduce((total, r) => total + r.devices.length, 0)
  const list = rows(root)
  list.add('h2').replaceChildren('家庭详情', timestamp(home.checkedAt, now, '读取'))

  const bar = list.add('div', 'filters')
  bar.className = 'filters'
  bar.setAttribute('role', 'group')
  bar.setAttribute('aria-label', '按房间筛选')
  const filters = rows(bar)
  for (const name of ['', ...names]) {
    const button = filters.add('button', name)
    button.type = 'button'
    button.textContent = name || '全部'
    button.setAttribute('aria-pressed', String(room === name))
    button.onclick = () => {
      root.dataset.room = name
      renderHome(root, home, select)
    }
  }
  filters.finish()

  list.add('h3', 'readings').replaceChildren('环境读数', node('small', readings.length + ' 项'))
  if (!readings.length) list.add('p', 'readings').textContent = '暂无环境读数'
  readings.forEach((r, i) => {
    const row = list.add('div', 'reading', i)
    row.className = 'reading'
    const source = [r.room, r.source || '来源未知'].filter(Boolean).join(' · ')
    row.replaceChildren(node('span', r.label, node('small', source)),
      node('strong', r.value, timestamp(r.reportedAt, now)))
  })

  list.add('h3', 'devices').replaceChildren('设备清单', node('small', count ? '点选设备，在眼镜上查看' : ''))
  if (!count) list.add('p', 'devices').textContent = '暂无设备'
  for (const { name, devices } of rooms) {
    if (!devices.length) continue
    list.add('h4', name).replaceChildren(name, node('small', devices.length + ' 台'))
    const occurrences = new Map<string, number>()
    devices.forEach((device, index) => {
      const occurrence = occurrences.get(device.name) ?? 0
      occurrences.set(device.name, occurrence + 1)
      const button = list.add('button', name, device.name, occurrence)
      button.type = 'button'
      button.className = 'device ' + device.kind
      button.replaceChildren(node('span', device.name), node('strong', device.state), timestamp(device.reportedAt, now))
      button.onclick = () => select(name, index)
    })
  }
  list.finish()
  if (focus && document.activeElement !== focus) {
    const target = root.contains(focus) ? focus : bar.querySelector<HTMLButtonElement>('[aria-pressed="true"]')
    target?.focus({ preventScroll: true })
  }
}
