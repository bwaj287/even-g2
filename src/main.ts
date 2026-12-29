import { deck, frame, perSheet, samples, type Status, type Study } from './cards'
import { renderHome } from './home'
import { connect } from './glasses'
import { Approval, secureClient } from './approval'
import { desktopPairing } from './pair'
import { progress, Reminders, showAgents, type Feed } from './agents'
import './style.css'

const demo = !document.querySelector('meta[name="g2-local"]')
const secure = !!document.querySelector('meta[name="g2-local"][content="secure"]') && location.protocol === 'https:'
const ticket = secure ? location.hash.slice(1) : ''
if (secure) history.replaceState(null, '', location.pathname)
let approval: Approval | undefined
const byId = (id: string) => document.getElementById(id)!
function approvalStatus(text: string) {
  if (!secure) return
  const hint = byId('approval-status')
  hint.hidden = false
  hint.textContent = text
}
const output = byId('screen')
const topics = byId('topics')
const message = (text: string) => { byId('connection').textContent = text }

let study = demo ? samples : []
let status: Status | undefined = demo ? {
  checkedAt: Date.now(), device: ['Ollama    服务可达', '游戏模式    关闭', '二哥 Mac    正常'],
} : undefined
let feed: Feed | undefined
const reminders = new Reminders()
let cards = [progress(feed, demo), ...deck(study, status)]
let index = 0
let step = 0
let updateGlasses = () => {}
let enabled = true
let loading = false
const details = byId('home')

function showDevice(room: string, deviceIndex: number) {
  const next = cards.findIndex(c => c.topic === '房间' && c.title === room)
  if (next < 0) return
  select(next, Math.floor(deviceIndex / perSheet))
  window.scrollTo(0, 0)
}

function render() {
  const prompt = approval?.view()
  const view = prompt ?? reminders.view() ?? frame(cards, index, step, demo)
  output.parentElement!.classList.toggle('alert', !!prompt || !!reminders.current)
  for (const id of ['prev', 'next', 'tap']) (byId(id) as HTMLButtonElement).disabled = !!prompt
  output.textContent = view.text
  byId('tap').textContent = view.action
  byId('source').textContent = prompt ? '眼镜审批' : demo ? '离线示例' : reminders.current ? '需处理' : !index
    ? (feed?.error ? '已断开' : feed ? '本机任务' : '正在读取')
    : loading ? '正在读取' : status ? '本机数据' : '电脑未连接'
  byId('agents').hidden = demo || index !== 0
  const labels = [...new Set(cards.map(card => card.topic))]
  if (topics.textContent !== labels.join('')) {
    topics.replaceChildren(...labels.map(label => {
      const button = document.createElement('button')
      button.textContent = label
      button.onclick = () => select(cards.findIndex(card => card.topic === label))
      return button
    }))
  }
  for (const button of topics.children) {
    button.setAttribute('aria-pressed', String(button.textContent === cards[index].topic))
  }
  const family = ['全屋', '环境', '房间'].includes(cards[index].topic)
  details.hidden = !family
  if (family) renderHome(details, status?.home, showDevice)
  else details.replaceChildren()
  updateGlasses()
}

function select(next: number, page = 0) {
  if (approval?.view()) return
  if (reminders.current && feed) reminders.dismiss(feed)
  index = (next + cards.length) % cards.length
  step = page
  render()
  if (!index) void pollAgents()
  else if (!cards[index].answer) void refresh()
}

function move(delta: number) {
  select(index + delta)
}

function tap() {
  if (approval?.view()) return
  if (reminders.current && feed) {
    reminders.dismiss(feed)
    render()
    return
  }
  const view = frame(cards, index, step, demo)
  if (!cards[index].answer && !step && !view.nextStep) {
    if (demo) move(1)
    else if (!index) void pollAgents()
    else void refresh()
    return
  }
  step = view.nextStep
  render()
}

async function read<T>(path: string, timeout = 6500): Promise<T> {
  const response = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(timeout) })
  if (!response.ok) throw Error()
  return response.json()
}

let polling = false
async function pollAgents() {
  if (demo || !enabled || polling) return
  polling = true
  try {
    feed = await read<Feed>('agents.json', 3000)
    if (!Array.isArray(feed.agents)) throw Error()
  } catch {
    feed = { checkedAt: Date.now(), agents: [], error: '电脑未连接，请单击重试。' }
  } finally { polling = false }
  const alerted = !!reminders.current
  reminders.sync(feed)
  cards[0] = progress(feed, false)
  if (!index && step >= (cards[0].sheets?.length ?? 1)) step = 0
  showAgents(byId('agents'), feed, page => select(0, page))
  if (!index || alerted || reminders.current) render()
}

async function refresh() {
  if (demo || loading || !enabled) return
  loading = true
  render()
  const [current, lessons] = await Promise.all([
    read<Status>('status.json').catch(() => undefined),
    study.length ? study : read<Study[]>('study.json').catch(() => []),
  ])
  // Never keep a successful status on screen after a failed poll.
  const previous = cards[index]
  status = current
  study = lessons
  cards = [cards[0], ...deck(study, status)]
  const next = cards.findIndex(card => card.topic === previous.topic && card.title === previous.title)
  index = next >= 0 ? next : Math.max(0, cards.findIndex(card => card.topic === previous.topic))
  const sheets = cards[index].sheets
  if (next < 0 || (sheets && step >= sheets.length)) step = 0
  loading = false
  render()
}

let timer: number | undefined
let agentTimer: number | undefined
let approvalTimer: number | undefined
function resumeApproval() {
  clearInterval(approvalTimer)
  approval?.setActive(enabled)
  if (enabled && approval) {
    void approval.poll()
    approvalTimer = window.setInterval(() => void approval?.poll(), 850)
  }
}
function active(value: boolean) {
  enabled = value
  resumeApproval()
  clearInterval(timer)
  clearInterval(agentTimer)
  if (enabled && !demo) {
    void pollAgents()
    agentTimer = window.setInterval(pollAgents, 2000)
    void refresh()
    timer = window.setInterval(() => { if (!cards[index].answer) void refresh() }, 10000)
  }
}

byId('prev').onclick = () => move(-1)
byId('next').onclick = () => move(1)
byId('tap').onclick = tap
document.addEventListener('keydown', event => {
  if (document.querySelector('dialog[open]')) return
  if (event.key === 'ArrowLeft' || event.key === 'ArrowUp') move(-1)
  else if (event.key === 'ArrowRight' || event.key === 'ArrowDown') move(1)
  else if (event.key === ' ' && !(event.target instanceof HTMLButtonElement)) tap()
  else return
  event.preventDefault()
})

render()
active(true)
approvalStatus('正在等待 G2 连接，连接后才能接收审批。')
if (document.querySelector('meta[name="g2-local"][content="desktop"]')) desktopPairing()
void connect({
  text: () => output.textContent!, key: () => approval?.key ?? '',
  didShow: () => approval?.didShow(),
  move: delta => approval?.view() ? approval.move(delta) : move(delta),
  tap: () => approval?.view() ? void approval.tap() : tap(),
  active, message,
}).then(async update => {
  updateGlasses = update
  if (secure) {
    try {
      const call = secureClient(ticket)
      await call('claim')
      approval = new Approval(call, render, Date.now, approvalStatus)
      resumeApproval()
      window.addEventListener('pagehide', () => active(false))
    } catch { approvalStatus('仅可查看。审批码失效，请在电脑停止共享并重新生成。') }
  }
  await update()
}).catch(() => message('眼镜未就绪，可在此预览'))
