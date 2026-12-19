import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

function pteCards(questions, answers) {
  const [, text] = questions.match(/^8\. +\*\*下拉填空\*\*[：:] *(.+)$/m)
  const [, first, second] = answers.match(/^8\. +([a-z]+)\s*[;；]\s*([a-z]+)[。.]? *$/im)
  const sentences = text.trim().split(/(?<=\.)\s+/)
  if (sentences.length !== 2) throw new Error()

  return sentences.map((sentence, index) => {
    const [, before, options, after] = sentence.match(/^([^\[\]]*)\[([^\[\]]+)\]([^\[\]]*)$/)
    const words = options.split('/').map(word => word.trim())
    const key = [first, second][index]
    if (words.length !== 3 || words.includes('') || !words.includes(key)) throw new Error()
    return {
      topic: 'PTE',
      title: `填空 ${index + 1}`,
      prompt: `${before}___${after}\n${words.join(' / ')}`,
      answer: `${key}\n${before}${key}${after}`,
    }
  })
}

function textileCards(questions, answers) {
  const prompts = questions.split(/^## +/m)
  const keys = answers.split(/^## +/m)
  return ['E01', 'E02', 'E03', 'E04'].map(id => {
    const question = prompts.find(block => block.startsWith(id + ' · '))
    const solution = keys.find(block => block.startsWith(id + '\n'))
    const [, title, prompt] = question.trim().match(/^E\d+ · (.+)\n+([^\n]+)$/)
    const [, answer] = solution.trim().match(/^E\d+\n+([^\n]+)$/)
    return { topic: '纺织', title, prompt, answer }
  })
}

async function source(label, root, files, parse) {
  if (!root) {
    console.warn(`${label} 未指定题库，已跳过。`)
    return []
  }
  try {
    const texts = await Promise.all(files.map(async file =>
      (await readFile(join(root, file), 'utf8')).replaceAll('\r\n', '\n')
    ))
    return parse(...texts)
  } catch {
    console.warn(`${label} 题库读取失败或格式不匹配，已跳过。`)
    return []
  }
}

export async function readStudy({ pte, textile } = {}) {
  return [
    ...await source('PTE', pte, ['questions/starter.md', 'answers/starter.md'], pteCards),
    ...await source('纺织', textile, ['04-exercises/questions.md', '04-exercises/answer-key.md'], textileCards),
  ]
}
