import type { Card } from './cards'

export type Agent = {
  key: string; name: string; child: boolean; stage: string; status: string
  updated: number; alerts: string[]; start: number
}
export type Feed = { checkedAt: number; agents: Agent[]; error?: string; approvals?: boolean }
export const pageSize = 4

function nameOf(a: Agent, max: number) {
  const name = (a.child ? '子 ' : '') + a.name
  return (name.length > max ? name.slice(0, max - 1) + '…' : name) + ' ' + a.key.slice(0,4)
}

function age(agent: Agent, now: number) {
  const seconds = Math.max(0, Math.floor((now - agent.updated) / 1000))
  if (seconds < 10) return '刚刚'
  if (seconds < 60) return Math.floor(seconds / 10) * 10 + '秒前'
  return seconds < 3600 ? Math.floor(seconds / 60) + '分前' : Math.floor(seconds / 3600) + '时前'
}

export function progress(feed: Feed | undefined, demo: boolean): Card {
  const topic = 'Codex'
  if (demo) return { topic, title: '离线', body: '从电脑的 Even G2 入口扫码\n查看本机任务和确认提醒。' }
  if (!feed || feed.error) return { topic, title: '', body: feed?.error ?? '正在读取任务…' }
  const waiting = feed.agents.filter(a => a.status === 'waiting').length
  const active = feed.agents.filter(a => a.status === 'active').length
  const sheets: string[] = []
  for (let i = 0; i < feed.agents.length; i += pageSize) {
    sheets.push(feed.agents.slice(i, i + pageSize).map(a =>
      nameOf(a, 8) + '  ' + a.stage + '  ' + age(a, feed.checkedAt)).join('\n'))
  }
  if (!sheets.length) sheets.push('暂无运行中的任务')
  return { topic, title: active + '运行 ' + waiting + '待办', body: '', sheets }
}

// Acknowledgement is local only. A different question in the same turn must
// still interrupt, and multiple simultaneous requests must each get a turn.
export class Reminders {
  private muted = new Map<string, number>()
  current?: Agent

  sync(feed: Feed, now = Date.now()) {
    const pending = new Set(feed.agents.flatMap(a => a.alerts))
    if (!feed.error) {
      for (const key of this.muted.keys()) if (!pending.has(key)) this.muted.delete(key)
    }
    this.current = feed.agents.find(a => a.alerts.some(key => (this.muted.get(key) ?? 0) <= now))
  }

  dismiss(feed: Feed, now = Date.now()) {
    for (const key of this.current?.alerts ?? []) this.muted.set(key, now + 60000)
    this.sync(feed, now)
  }

  view() {
    const a = this.current
    if (!a) return
    return {
      text: ['Codex   ! ' + a.stage, '', nameOf(a, 14), '请在 Codex 中处理', '', '单击稍后提醒   双击退出'].join('\n'),
      action: '稍后提醒（1 分钟）',
    }
  }
}

export function showAgents(root: HTMLElement, feed: Feed | undefined, go: (page: number) => void) {
  const heading = document.createElement('h2')
  heading.textContent = '本机任务'
  const note = document.createElement('p')
  note.textContent = feed?.error ?? (!feed ? '正在同步…' :
    '每 2 秒检查一次，保留最近一小时的结束记录。' +
    (feed.approvals ? '系统审批提醒依赖桌面通知。' : '暂时收不到系统审批通知。'))
  const rows = Array.from(root.querySelectorAll('button'))
  if (!root.firstChild) root.append(heading, note)
  else root.querySelector('p')!.textContent = note.textContent
  const agents = feed?.agents ?? []
  agents.forEach((a, i) => {
    const row = rows[i] ?? document.createElement('button')
    const name = document.createElement('span')
    name.textContent = nameOf(a, 51)
    const stage = document.createElement('strong')
    stage.textContent = a.stage
    const time = document.createElement('small')
    time.textContent = age(a, feed!.checkedAt)
    row.className = a.status
    row.replaceChildren(name, stage, time)
    row.onclick = () => { go(Math.floor(i / pageSize)); window.scrollTo(0, 0) }
    if (!row.parentNode) root.append(row)
  })
  for (const row of rows.slice(agents.length)) row.remove()
}
