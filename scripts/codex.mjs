import { DatabaseSync } from 'node:sqlite'
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { desktopRequests } from './requests.mjs'

const minute = 60000
const digest = value => createHash('sha256').update(value).digest('hex').slice(0, 12)
const stages = new Map(Object.entries({
  commandExecution: '执行命令', fileChange: '修改文件', webSearch: '查找资料',
  mcpToolCall: '调用工具', imageView: '查看图片', imageGeneration: '生成图片',
  contextCompaction: '整理上下文', userMessage: '收到消息', agentMessage: '更新进展',
  collabAgentToolCall: '协调子任务', subAgentActivity: '子任务更新', sleep: '等待中',
}))
const finished = new Map([['completed', '已完成'], ['failed', '失败'], ['interrupted', '已中断']])

function displayName(row) {
  // Never fall back to title/first_user_message: both can be the original prompt.
  const name = (row.agent_path?.split('/').at(-1) || row.name || '').trim()
  if (!name || /https?:|[\\/]|@|[A-Za-z0-9_-]{28,}|(?:token|password|secret|api.key)\s*[:=]/i.test(name)) {
    return row.agent_path ? '子任务' : '会话'
  }
  return name.replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g, ' ').slice(0, 48)
}

// Only read identifiers from the reply envelope, never return the reply or question.
export function outstanding(items) {
  const pending = new Set()
  for (const item of items) {
    if (item.count) {
      for (let i = 0; i < item.count; i++) pending.add(JSON.stringify([item.item_id, i]))
    }
    if (!item.reply) continue
    try {
      const answers = JSON.parse(item.reply.split('<send_user_message_question_reply>')[1].split('</send_user_message_question_reply>')[0])
      for (const answer of answers) {
        const [type, id, index] = JSON.parse(answer.questionItemId)
        if (type === 'request_user_input_async') pending.delete(JSON.stringify([id, index]))
      }
    } catch { /* A malformed reply must not dismiss another request. */ }
  }
  return [...pending]
}

function open(root, prefix) {
  const version = readdirSync(root).filter(f => new RegExp('^' + prefix + '_[0-9]+\\.sqlite$').test(f))
    .sort((a,b) => a.localeCompare(b, 'en', { numeric: true })).at(-1)
  if (!version) throw Error('Missing Codex database')
  return new DatabaseSync(join(root, version), { readOnly: true, timeout: 150 })
}

export function readAgents(root = process.env.CODEX_HOME || join(homedir(), '.codex'), now = Date.now(), requests = desktopRequests(now)) {
  let state, history
  try {
    state = open(root, 'state')
    history = open(root, 'thread_history')
    const threads = new Map(state.prepare('SELECT id, name, agent_path FROM threads WHERE archived=0').all().map(t => [t.id, t]))
    const turns = history.prepare("SELECT thread_id,turn_id,status,started_at,completed_at FROM thread_turns WHERE status='inProgress' OR completed_at>=? ORDER BY started_at DESC, rollout_ordinal DESC").all(Math.floor(now/1000)-3600)
    const latest = history.prepare('SELECT turn_id FROM thread_turns WHERE thread_id=? ORDER BY rollout_ordinal DESC LIMIT 1')
    const activity = history.prepare('SELECT item_type,created_at_ms,completed_at_ms FROM thread_items WHERE thread_id=? AND turn_id=? ORDER BY rollout_ordinal DESC LIMIT 1')
    const questions = history.prepare("SELECT item_id, CASE WHEN item_type='agentMessage' THEN json_array_length(item_json,'$.questions') END AS count, CASE WHEN item_type='userMessage' AND json_extract(item_json,'$.content[0].text') LIKE '<send_user_message_question_reply>%' THEN json_extract(item_json,'$.content[0].text') END AS reply FROM thread_items WHERE thread_id=? AND turn_id=? AND item_type IN ('agentMessage','userMessage') ORDER BY rollout_ordinal")
    const agents = []
    const seen = new Set()
    for (const turn of turns) {
      const id = turn.thread_id
      const row = threads.get(id)
      if (!row || seen.has(id) || latest.get(id)?.turn_id !== turn.turn_id) continue
      seen.add(id)
      const running = turn.status === 'inProgress'
      const item = activity.get(id, turn.turn_id)
      const updated = Math.max((turn.completed_at || turn.started_at) * 1000, item?.completed_at_ms || item?.created_at_ms || 0)
      // Crashed clients can leave unfinished turns for months.
      if (running && now - updated > 5 * minute && !existsSync(join(root, 'thread-writer-locks', id + '.lock'))) continue
      const pending = running ? outstanding(questions.all(id, turn.turn_id)) : []
      const notification = requests.get(id)
      const approval = running && notification?.time >= turn.started_at * 1000 && notification.time >= updated - 1500
      const waiting = pending.length || approval
      const stage = waiting ? (approval ? '待审批' : '待回复') : !running ? finished.get(turn.status) || '已结束'
        : now - updated > 5 * minute ? '暂无更新' : stages.get(item?.item_type) || '处理中'
      agents.push({
        key: digest(id), name: displayName(row), child: !!row.agent_path, updated, stage,
        status: waiting ? 'waiting' : running ? 'active' : turn.status,
        alerts: [...pending, ...(approval ? [String(notification.time)] : [])].map(key => digest(turn.turn_id + key)),
        start: turn.started_at * 1000,
      })
    }
    const rank = a => a.status === 'waiting' ? 0 : a.status === 'active' ? 1 : 2
    agents.sort((a,b) => rank(a) - rank(b) || (rank(a) < 2 ? a.start - b.start : b.updated - a.updated) || a.key.localeCompare(b.key))
    return { checkedAt: now, agents, approvals: requests.available === true }
  } catch {
    return { checkedAt: now, agents: [], error: '无法读取本机 Codex' }
  } finally {
    history?.close()
    state?.close()
  }
}
