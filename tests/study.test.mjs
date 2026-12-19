import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { readStudy } from '../scripts/study.mjs'

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'g2-study-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  for (const dir of ['questions', 'answers', '04-exercises']) {
    await mkdir(join(root, dir))
  }
  await writeFile(join(root, 'questions/starter.md'),
    '7. ignored\r\n8. **下拉填空**：We [fly / go / eat] home. They [eat / see / fly] lunch.\r\n')
  await writeFile(join(root, 'answers/starter.md'), '8. go; eat。\r\n9. ignored')
  const ids = [2, 1, 3, 4, 5]
  await writeFile(join(root, '04-exercises/questions.md'),
    ids.map(n => `## E0${n} · 主题${n}\r\n\r\n问题${n}`).join('\r\n\r\n'))
  await writeFile(join(root, '04-exercises/answer-key.md'),
    ids.reverse().map(n => `## E0${n}\n\n答案${n}`).join('\n\n'))
  return root
}

test('splits the two blanks and pairs only E01 through E04 by ID', async t => {
  const root = await fixture(t)
  const cards = await readStudy({ pte: root, textile: root })
  assert.deepEqual(cards, [
    { topic: 'PTE', title: '填空 1', prompt: 'We ___ home.\nfly / go / eat', answer: 'go\nWe go home.' },
    { topic: 'PTE', title: '填空 2', prompt: 'They ___ lunch.\neat / see / fly', answer: 'eat\nThey eat lunch.' },
    ...[1, 2, 3, 4].map(n => ({
      topic: '纺织', title: `主题${n}`, prompt: `问题${n}`, answer: `答案${n}`,
    })),
  ])
})

test('skips each unavailable source independently without logging paths or content', async t => {
  const root = await fixture(t)
  const messages = []
  t.mock.method(console, 'warn', message => messages.push(message))
  assert.deepEqual(await readStudy({ pte: join(root, 'private') }), [])
  await writeFile(join(root, '04-exercises/answer-key.md'), 'private')
  assert.equal((await readStudy({ pte: root, textile: root })).length, 2)
  await writeFile(join(root, 'answers/starter.md'), '8. go; private。')
  assert.deepEqual(await readStudy({ pte: root, textile: root }), [])
  assert.equal(messages.length, 5)
  assert.doesNotMatch(messages.join('\n'), /private|g2-study-/)
})
