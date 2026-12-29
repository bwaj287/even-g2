type Item = { id: string; agent: string; project: string; command: string }
type Choice = 'pass' | 'allow' | 'deny'
type Call = (op: string, id?: string, choice?: Choice, nonce?: string) => Promise<{
  current?: Item | null; owner?: string; nonce?: string; ok?: boolean
}>
const choices: Choice[] = ['pass', 'allow', 'deny']
const labels = ['电脑处理', '仅允许这一次', '拒绝']

export function secureClient(ticket: string): Call {
  let key = ticket
  return async (op, id, choice, nonce) => {
    const res = await fetch('decision.json', {
      method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(2200),
      headers: { 'Content-Type': 'application/json', 'X-Glance-Session': key },
      body: JSON.stringify({ op, id, choice, nonce }),
    })
    if (!res.ok) throw Error('审批连接已失效')
    const data = await res.json()
    if (op === 'claim') {
      if (!data.owner) throw Error()
      key = data.owner
    }
    return data
  }
}

// Only the G2 bridge drives these transitions. Screen buttons and keyboard
// events intentionally never share the approval input path.
export class Approval {
  private call: Call
  private redraw: () => void
  private now: () => number
  private report: (text: string) => void
  private item?: Item
  private selected = 0
  private review?: { nonce: string; since: number }
  private pendingTap?: object
  private busy = false
  private generation = 0
  private polling = false
  private seen = false
  private notice = ''
  private until = 0
  private active = false

  constructor(call: Call, redraw: () => void, now = Date.now, report = (_text: string) => {}) {
    this.call = call
    this.redraw = redraw
    this.now = now
    this.report = report
  }

  private reset(item?: Item) {
    this.generation++
    this.item = item
    this.review = undefined
    this.pendingTap = undefined
    this.busy = false
    this.selected = 0
    this.seen = false
  }

  private inform(text: string) {
    this.reset()
    this.notice = text
    this.until = this.now() + 1800
    this.redraw()
  }

  setActive(active: boolean) {
    this.active = active
    if (!active) {
      this.report('审批已暂停，请在电脑上处理。')
      this.reset()
      this.notice = ''
      void this.call('leave').catch(() => {})
      this.redraw()
    }
  }

  async poll() {
    if (this.polling || !this.active) return
    this.polling = true
    const gen = this.generation
    try {
      const { current } = await this.call('poll')
      if (gen !== this.generation || this.busy) return
      this.report('眼镜审批通道已连接 · 仅限本次配对和已受信的 Hook')
      if (this.notice && this.now() < this.until) return
      const expired = this.review && this.now() - this.review.since >= 7000
      if (this.notice || expired || this.item?.id !== current?.id) {
        this.notice = ''
        this.reset(current ?? undefined)
        this.redraw()
      }
    } catch {
      if (gen === this.generation) {
        this.report('审批连接中断。请查看电脑，必要时重新配对。')
        if (this.item) this.inform('审批连接中断，请查看电脑')
      }
    } finally { this.polling = false }
  }

  // Include the entire id in the local render key even for identical text.
  get key() { return this.item?.id ?? '' }

  didShow() {
    if (this.review && !this.busy) this.review.since = this.now()
  }

  view() {
    if (this.notice) return { text: this.notice, action: '请稍候' }
    const a = this.item
    if (!a) return
    const title = 'Codex ' + a.agent + '  ·  沙盒外运行'
    const action = this.busy ? '正在提交…' : this.review ? '单击确认 · 滑动取消'
      : this.seen ? '滑动选择 · 单击复核' : '单击查看选项'
    return {
      text: [title, 'PC  ' + a.project, a.command, '请求 ' + a.id.slice(0, 6),
        this.review ? '确认' + labels[this.selected] + '？' : this.seen ? '‹  ' + labels[this.selected] + '  ›' : '等待你的决定',
        action].join('\n'),
      action: '请在眼镜上操作',
    }
  }

  move(delta: number) {
    if (!this.item || this.busy || !this.seen) return
    if (this.review) {
      this.pendingTap = undefined
      this.review = undefined
      this.selected = 0
    } else this.selected = (this.selected + delta + choices.length) % choices.length
    this.redraw()
  }

  async tap() {
    if (!this.item || this.busy || !this.active) return
    if (!this.seen) { this.seen = true; this.redraw(); return }
    const { id } = this.item
    const choice = choices[this.selected]
    const review = this.review
    if (review && (this.now() - review.since < 850 || this.now() - review.since >= 7000)) return
    // A host can emit CLICK followed by DOUBLE_CLICK. Do not commit while
    // a double tap, swipe, background event or replacement can still cancel.
    if (review) {
      if (this.pendingTap) { this.move(0); return }
      const pending = this.pendingTap = {}
      await new Promise(resolve => setTimeout(resolve, 450))
      if (this.pendingTap !== pending || !this.active || this.review !== review || this.item?.id !== id) return
      this.pendingTap = undefined
      if (this.now() - review.since >= 7000) { this.move(0); return }
    }
    const gen = ++this.generation
    this.busy = true
    this.redraw()
    try {
      const result = await this.call(choice === 'pass' ? 'pass' : review ? 'commit' : 'review', id, choice, review?.nonce)
      if (gen !== this.generation) return
      if (!review && choice !== 'pass' && result.nonce) {
        this.review = { nonce: result.nonce, since: this.now() }
        this.busy = false
        this.redraw()
      } else if (result.ok) {
        this.inform(choice === 'pass' ? '已交回电脑' : choice === 'allow' ? '已提交单次允许' : '已提交拒绝')
      } else throw Error()
    } catch {
      if (gen === this.generation) this.inform('未确认结果，请查看电脑')
    }
  }
}
