import { deck, frame, perSheet, samples, type Status, type Study } from './cards'
import { renderHome } from './home'
import { connect } from './glasses'
import { desktopPairing } from './pair'
import './style.css'

const demo = !document.querySelector('meta[name="g2-local"]')
const byId = (id: string) => document.getElementById(id)!
const output = byId('screen')
const topics = byId('topics')
const message = (text: string) => { byId('connection').textContent = text }

let study = demo ? samples : []
let status: Status | undefined = demo ? {
  checkedAt: Date.now(), device: ['Ollama    服务可达', '游戏模式    关闭', '二哥 Mac    正常'],
} : undefined
let cards = deck(study, status)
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
  const view = frame(cards, index, step, demo)
  output.textContent = view.text
  byId('tap').textContent = view.action
  byId('source').textContent = demo ? '离线示例' : loading ? '正在读取' : status ? '本机数据' : '电脑未连接'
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
  index = (next + cards.length) % cards.length
  step = page
  render()
  if (!cards[index].answer) void refresh()
}

function move(delta: number) {
  select(index + delta)
}

function tap() {
  const view = frame(cards, index, step, demo)
  if (!cards[index].answer && !step && !view.nextStep) {
    if (demo) move(1)
    else void refresh()
    return
  }
  step = view.nextStep
  render()
}

async function read<T>(path: string): Promise<T> {
  const response = await fetch(path, { cache: 'no-store', signal: AbortSignal.timeout(6500) })
  if (!response.ok) throw Error()
  return response.json()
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
  const opening = !status || (current?.home && !status.home)
  status = current
  study = lessons
  cards = deck(study, status)
  const next = cards.findIndex(card => card.topic === previous.topic && card.title === previous.title)
  index = opening ? 0 : next >= 0 ? next : Math.max(0, cards.findIndex(card => card.topic === previous.topic))
  const sheets = cards[index].sheets
  if (opening || next < 0 || (sheets && step >= sheets.length)) step = 0
  loading = false
  render()
}

let timer: number | undefined
function active(value: boolean) {
  enabled = value
  clearInterval(timer)
  if (enabled && !demo) {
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
if (document.querySelector('meta[name="g2-local"][content="desktop"]')) desktopPairing()
void connect({ text: () => output.textContent!, move, tap, active, message }).then(update => {
  updateGlasses = update
  void update()
}).catch(() => message('眼镜未就绪，可在此预览'))
