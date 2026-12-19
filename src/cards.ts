export type Study = { topic: string; title: string; prompt: string; answer: string }
type Device = {
  name: string; state: string; reportedAt: number | null
  kind: 'normal' | 'off' | 'unavailable' | 'unknown'
}
type Reading = { room: string; label: string; value: string; reportedAt: number | null; source: string }
export type Home = {
  checkedAt: number; readings: Reading[]; rooms: { name: string; devices: Device[] }[]; error?: string
}
export type Status = { checkedAt: number; device: string[]; room?: string[]; home?: Home }
export type Card = { topic: string; title: string; body: string; answer?: string; sheets?: string[] }

function short(text: string, max: number) {
  return text.length > max ? text.slice(0, max - 1) + '…' : text
}

function age(time: number | null, now: number) {
  if (!time) return '时间未知'
  const minutes = Math.floor(Math.max(0, now - time) / 60000)
  if (minutes >= 1440) return Math.floor(minutes / 1440) + '天前'
  if (minutes >= 60) return Math.floor(minutes / 60) + '小时' + (minutes % 60 ? minutes % 60 + '分' : '') + '前'
  return minutes ? minutes + '分前' : '刚刚'
}

export const perSheet = 4

function sheets(lines: string[]) {
  const result: string[] = []
  for (let i = 0; i < lines.length; i += perSheet) result.push(lines.slice(i, i + perSheet).join('\n'))
  return result
}

function homeCards(home: Home): Card[] {
  if (home.error) return [{ topic: '全屋', title: '未连接', body: home.error }]
  const all = home.rooms.flatMap(r => r.devices)
  const unavailable = all.filter(d => d.kind === 'unavailable').length
  const unknown = all.filter(d => d.kind === 'unknown').length
  const now = Date.now()
  const primary = home.readings[0]?.room
  const overview = [all.length + ' 项   不可用 ' + unavailable + '   未知 ' + unknown]
  for (const key of ['温度', '湿度', 'CO2']) {
    const candidates = home.readings.filter(r => r.label === key && r.room === primary)
    const reading = candidates.sort((a, b) => (b.reportedAt ?? 0) - (a.reportedAt ?? 0))[0]
    if (reading) overview.push(key + '   ' + reading.value + '    ' + age(reading.reportedAt, now))
  }
  const cards: Card[] = [{
    topic: '全屋', title: primary ? short(primary, 8) + '环境' : '',
    body: overview.join('\n'),
  }]
  const sources = new Map<string, string[]>()
  for (const r of home.readings) {
    const source = r.room + ' ' + r.source.replace(/（BLE）$/, '').replace(/ 4 Lite$/, '')
    if (!sources.has(source)) sources.set(source, [])
    const value = r.value.replace('μg/m³', 'ug/m3')
    sources.get(source)!.push(r.label + '  ' + value + '   ' + age(r.reportedAt, now))
  }
  for (const [title, lines] of sources) cards.push({ topic: '环境', title, body: '', sheets: sheets(lines) })
  for (const { name, devices } of home.rooms) {
    const lines = devices.map(d => {
      const display = d.name.replace(/（BLE）$/, '').replace(/^Mi Smart Air Conditioner$/i, '空调')
        .replace(/^(米家|Xiaomi )/, '').replace(/ 30L$/, '')
      const tag = d.reportedAt && now - d.reportedAt > 300000 ? '  历史' : ''
      return short(display, 11) + '  ' + d.state + tag
    })
    if (lines.length) cards.push({ topic: '房间', title: name, body: '', sheets: sheets(lines) })
  }
  return cards
}

export const samples: Study[] = [
  { topic: 'PTE', title: '填空', prompt: 'Please ___ your ticket at the gate.\nshow / see / look', answer: 'show\nPlease show your ticket at the gate.' },
  { topic: '纺织', title: '基础', prompt: '羊毛属于哪类天然纤维？', answer: '动物纤维，主要成分是蛋白质。' },
]

export function deck(study: Study[], status?: Status): Card[] {
  const time = status ? new Date(status.checkedAt).toTimeString().slice(0, 8) : ''
  const cards: Card[] = [{
    topic: '电脑', title: time, body: status?.device.join('\n') ?? '未连接电脑，请单击重试。',
  }]
  if (status?.room) cards.push({ topic: '房间', title: time, body: status.room.join('\n') })
  if (status?.home) cards.unshift(...homeCards(status.home))
  return cards.concat(study.map(({ topic, title, prompt, answer }) => ({ topic, title, body: prompt, answer })))
}

// Four lines leave room for the heading, gesture hints and their gutters.
function pages(text: string) {
  const lines: string[] = []
  for (const paragraph of text.split('\n')) {
    let line = ''
    let width = 0
    for (const word of paragraph.match(/[A-Za-z0-9_']+|./gu) ?? []) {
      const size = /[^\x00-\x7F]/.test(word) ? 2 : word.length
      if (width + size > 36 && line) {
        lines.push(line.trimEnd())
        line = ''
        width = 0
      }
      if (!line && !word.trim()) continue
      line += word
      width += size
    }
    lines.push(line.trimEnd())
  }
  const result: string[] = []
  for (let i = 0; i < lines.length; i += 4) result.push(lines.slice(i, i + 4).join('\n'))
  return result
}

export function frame(cards: Card[], index: number, step: number, demo: boolean) {
  const card = cards[index]
  const prompts = card.sheets ?? pages(card.body)
  const answers = card.answer ? pages(card.answer) : []
  const all = [...prompts, ...answers]
  const revealed = step >= prompts.length
  const last = step === all.length - 1
  const action = !card.answer && all.length > 1 ? (last ? '回第1页' : '下一页')
    : !card.answer ? (demo ? '下一张' : '刷新')
    : last ? '回到题目' : step === prompts.length - 1 ? '看答案' : '下一页'
  const counter = card.sheets && all.length > 1 ? ' ' + (step + 1) + '/' + all.length : ''
  const title = revealed ? '答案' : short(card.title, counter ? 9 : 14) + counter
  const header = (demo ? '示例  ' : '') + card.topic + '  ' + title + '     ' + (index + 1) + '/' + cards.length
  const hint = '单击' + action + '   滑动换卡   双击退出'
  return {
    text: [header, '', all[step], '', hint].join('\n'),
    action, nextStep: last ? 0 : step + 1,
  }
}
