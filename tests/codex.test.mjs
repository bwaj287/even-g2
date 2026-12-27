import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readAgents } from '../scripts/codex.mjs'
import { notice } from '../scripts/requests.mjs'
import { Reminders, progress } from '../src/agents.ts'
import { frame } from '../src/cards.ts'

function registry(t) {
  const root = mkdtempSync(join(tmpdir(), 'g2-feed-'))
  const state = new DatabaseSync(join(root, 'state_5.sqlite'))
  const history = new DatabaseSync(join(root, 'thread_history_1.sqlite'))
  t.after(() => { state.close(); history.close(); rmSync(root, { recursive: true, force: true }) })
  state.exec('CREATE TABLE threads(id,name,agent_path,archived,title)')
  history.exec('CREATE TABLE thread_turns(thread_id,turn_id,status,started_at,completed_at,rollout_ordinal); CREATE TABLE thread_items(thread_id,turn_id,item_type,item_id,created_at_ms,completed_at_ms,item_json,rollout_ordinal)')
  const now = Date.now()
  for (let i = 0; i < 16; i++) {
    state.prepare('INSERT INTO threads VALUES(?,?,?,?,?)').run(String(i), i ? 'project' + i : null, i === 2 ? '/root/reviewer' : null, Number(i === 15), 'secret prompt')
    history.prepare('INSERT INTO thread_turns VALUES(?,?,?,?,?,1)').run(String(i), 't'+i,
      i === 12 ? 'completed' : 'inProgress', Math.floor(now / 1000) - (i === 14 ? 3600 : i), i === 12 ? Math.floor(now/1000) : null)
  }
  let ordinal = 0
  const item = (type, id, payload) => history.prepare('INSERT INTO thread_items VALUES(?,?,?,?,?,?,?,?)')
    .run('1', 't1', type, id, now, now, JSON.stringify(payload), ++ordinal)
  const reply = index => item('userMessage', 'reply'+index, { content: [{ text:
    '<send_user_message_question_reply>\n' + JSON.stringify([{ questionItemId: JSON.stringify(['request_user_input_async','call_a',index]), answer: 'secret reply' }]) + '\n</send_user_message_question_reply>\n',
  }] })
  return { read: () => readAgents(root, now, new Map()), item, reply, now, history }
}

test('no ten-task cap, no stale or archived ghosts, children and recent results remain visible', t => {
  const { read, history } = registry(t)
  const feed = read()
  assert.equal(feed.agents.length, 14)
  assert.equal(feed.agents.filter(a => a.status === 'active').length, 13)
  assert.equal(feed.agents.find(a => a.child).name, 'reviewer')
  assert.equal(feed.agents.at(-1).status, 'completed')
  assert.doesNotMatch(JSON.stringify(feed), /secret/)
  const card = progress(feed, false)
  assert.equal(card.sheets.length, 4)
  const text = card.sheets.map((_,i) => frame([card], 0, i, false).text).join('\n')
  for (const a of feed.agents) assert.ok(text.includes(a.key.slice(0,4)))
  history.exec('DROP TABLE thread_items')
  assert.ok(read().error)
})

test('structured questions stay pending across unrelated messages and partial replies. No private text leaves the backend', t => {
  const { read, item, reply, now, history } = registry(t)
  item('agentMessage', 'call_a', { questions: [{title:'secret1'}, {title:'secret2'}] })
  item('userMessage', 'followup', { content: [{ text: 'unrelated' }] })
  const pending = read()
  assert.equal(pending.agents[0].alerts.length, 2)
  assert.equal(pending.agents[0].status, 'waiting')
  assert.doesNotMatch(JSON.stringify(pending), /secret|call_a|unrelated/)
  const alerts = new Reminders()
  alerts.sync(pending, now)
  assert.match(alerts.view().text, /待回复/)
  alerts.dismiss(pending, now)
  reply(0)
  const half = read()
  assert.equal(half.agents[0].alerts.length, 1)
  alerts.sync(half, now + 59000)
  assert.equal(alerts.view(), undefined)
  alerts.sync(half, now + 60000)
  assert.ok(alerts.current)
  reply(1)
  alerts.sync(read(), now + 61000)
  assert.equal(alerts.current, undefined)
  item('agentMessage', 'call_b', { questions: [{title:'new'}] })
  alerts.sync(read(), now + 62000)
  assert.ok(alerts.current)
  history.exec("UPDATE thread_turns SET status='interrupted', completed_at=started_at WHERE thread_id='1'")
  alerts.sync(read(), now + 63000)
  assert.equal(alerts.current, undefined)
})

test('approval signal requires a matching desktop event and clears with resolution', () => {
  const events = new Map()
  const id = 'a0000000-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
  const prefix = new Date().toISOString() + ' info [desktop-notifications] show notification conversationId=' + id
  notice(prefix + ' kind=question', events)
  assert.equal(events.size, 0)
  notice(prefix + ' kind=approval', events)
  assert.ok(events.has(id))
  notice(prefix + ' kind=turn-complete', events)
  assert.equal(events.size, 0)
})
