import test from 'node:test'
import assert from 'node:assert/strict'
import { deck, frame, samples } from '../src/cards.ts'
import { connect } from '../src/glasses.ts'
import { macStatus, roomLines } from '../scripts/status.mjs'

const now = Date.now()

test('a previously healthy Mac goes stale, including future timestamps', () => {
  const ok = { received_at: now / 1000, gateway_reachable: true, primary_model: 'qwen3.8:27b', probe_status: 'healthy' }
  assert.equal(macStatus(ok, now + 25000), '正常')
  assert.equal(macStatus(ok, now + 25001), '回传过期')
  assert.equal(macStatus(ok, now - 1), '回传过期')
  assert.equal(macStatus({ ...ok, probe_reason: 'pc_game_mode' }, now), '游戏暂停')
  assert.equal(macStatus(null, now), '无记录')
})

test('the optional Jarvis snapshot filters stale, mismatched and invalid sensor values', () => {
  const last_reported = new Date(now).toISOString()
  const snapshot = { queriedMs: now, items: {
    temperature: { value: 21.3, unit: '°C', last_reported },
    humidity: { value: 198, unit: '%', last_reported },
    co2: { value: 689, unit: 'ppm', miMatches: false, last_reported },
  } }
  const lines = roomLines(snapshot, now).join(' ')
  assert.match(lines, /21.3 °C/)
  assert.doesNotMatch(lines, /198|689/)
  assert.doesNotMatch(roomLines(snapshot, now + 300001).join(' '), /21.3/)
  assert.match(roomLines(null, now)[0], /缺失/)
})

test('no leaked answers, no lost pages and demo is always labelled', () => {
  const cards = deck([{ ...samples[0], answer: '甲'.repeat(85) }])
  const prompt = frame(cards, 1, 0, true)
  assert.match(prompt.text, /示例/)
  assert.doesNotMatch(prompt.text, /甲/)
  const first = frame(cards, 1, prompt.nextStep, true)
  const second = frame(cards, 1, first.nextStep, true)
  assert.equal(second.nextStep, 0)
  assert.equal((first.text + second.text).match(/甲/g).length, 85)
  for (const page of [first, second]) {
    assert.ok(page.text.split('\n').length <= 8)
    assert.ok(Buffer.byteLength(page.text) < 999)
  }
  assert.match(frame(cards, 0, 0, false).text, /未连接/)
})

test('G2 gestures include a protobuf click without eventType and release on double tap', async () => {
  const trace = []
  let emit
  const bridge = {
    createStartUpPageContainer: async () => 0,
    onEvenHubEvent(handler) { emit = handler; return () => trace.push('off') },
    shutDownPageContainer: code => trace.push('exit ' + code),
  }
  await connect({
    text: () => 'test', tap: () => trace.push('tap'), move: d => trace.push(d),
    message() {}, active: v => trace.push(v),
  }, Promise.resolve(bridge))
  emit({ sysEvent: { eventSource: 1 } })
  emit({ textEvent: { eventType: 0 } })
  emit({ textEvent: { eventType: 2 } })
  emit({ textEvent: { eventType: 1 } })
  emit({ sysEvent: { eventType: 8 } })
  emit({ sysEvent: { eventType: 3 } })
  assert.deepEqual(trace, ['tap', 'tap', 1, -1, 'off', false, 'exit 1'])
})
