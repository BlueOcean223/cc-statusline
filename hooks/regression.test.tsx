// 回归用例：每条对应一个出现过的显示错误或多余的后台查询。
// 用模拟时钟、事件和挂载的界面检查生成的 SVG 与调用次数。
import { expect, mock, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'
import type { On, SessionPromptCache, SessionRateLimit } from 'claude-code'

const T0 = Date.parse('2026-11-23T10:00:00Z')
const OPUS = 'claude-opus-5-5'
const HAIKU = 'claude-haiku-4-5'
const CACHE = { isWarm: true, expiresAt: T0 + 3500, ttl: '5m', recacheTokens: 84_000 } as const
const BAND = {
  plugin: 'cc-statusline',
  component: 'AbovePrompt',
  surface: 'desktop',
  props: {
    hasSurvey: false,
    isCollapsed: false,
    isWorking: false,
    maxRows: 10,
    bodyColumns: 200,
    scroll: { offset: 0, bodyRows: 10 },
    view: {},
  },
} as const

type Options = {
  promptCache?: SessionPromptCache
  rateLimits?: SessionRateLimit[]
  git?: boolean
  surface?: 'terminal' | 'desktop'
}

type Response = {
  model?: string
  effort?: 'high'
  waitMs?: number
  generationMs?: number
  output?: number
  stopOnly?: boolean
}

async function start($: Engine, on: On, options: Options = {}) {
  const clock = mock.clock(on, { now: T0 })
  const surface = options.surface ?? 'desktop'
  let model = OPUS
  let response: Response = {}
  let turn = 0
  on('session.usage', () => ({
    value: {
      startedAt: T0,
      context: { window: 200_000 },
      rateLimits: options.rateLimits ?? [],
      promptCache: options.promptCache,
    },
  }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('session.model', () => ({ value: model }))
  on('session.surfaces', () => ({ value: [surface] }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('classic.PostModelSwitch', () => ({}))
  if (!options.git) on('vcs.detect', () => null)

  on('turn.step', async function* (_, e) {
    const usage = {
      input_tokens: 100,
      cache_read_input_tokens: 900,
      cache_creation_input_tokens: 0,
      output_tokens: response.output ?? 3,
      model: e.model,
    }
    if (response.waitMs) await clock.sleep(response.waitMs)
    const answer = response.stopOnly ? '' : 'hi'
    if (answer) yield { kind: 'text', index: 0, text: answer }
    if (response.generationMs) await clock.sleep(response.generationMs)
    yield { kind: 'stop', stopReason: 'end_turn', usage }
    return { turnId: e.turnId, index: e.index, answer, toolUses: [], stopReason: 'end_turn', usage }
  })

  await $.session.start({ cwd: '/repo', surface, isInteractive: true })
  await clock.settle()

  async function step(next: Response = {}) {
    response = next
    model = next.model ?? model
    const stream = $.turn.step({
      turnId: 't' + ++turn, index: 0, model, effort: next.effort, messageCount: 3,
    })
    const drain = (async () => {
      for await (const _ of stream) { /* 读完整个响应 */ }
    })()
    await clock.advance((next.waitMs ?? 0) + (next.generationMs ?? 0))
    await drain
  }

  async function switchModel() {
    model = HAIKU
    await $.classic.PostModelSwitch({
      from_model: OPUS, to_model: HAIKU, requested_model: 'haiku', source: 'command',
      context_tokens: 0, prompt_cache_warm: false, cache_ttl: '5m',
      estimated_cache_write_usd: 0, pricing: 'catalog',
    })
    await clock.settle()
  }

  return { clock, step, switchModel }
}

async function draw($: Engine) {
  const ui = await $.ui.mount(BAND)
  const rows = (await ui.findAll({ type: 'Svg' })).map(s => String(s.props.source)).join('')
  await ui.unmount()
  return {
    text: [...rows.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map(m => m[1]).join(' '),
    titles: [...rows.matchAll(/<title>([^<]*)<\/title>/g)].map(m => m[1]).join(', '),
  }
}

test('缓存过期后，已经挂载的状态条持续显示 expired', async ($, on) => {
  const { clock, step } = await start($, on, { promptCache: CACHE })
  await step()
  const ui = await $.ui.mount(BAND)
  const trace = []
  for (let i = 0; i < 10; i++) {
    await clock.advance(1000)
    const source = String((await ui.find({ type: 'Svg' }))?.props.source)
    trace.push(source.match(/>([0-9]+s|expired)<\/text>/)?.[1])
  }
  await ui.unmount()
  expect(trace).toEqual(['3s', '2s', '1s', ...Array(7).fill('expired')])
})

test('旧版引擎推算的 5 分钟缓存最多显示 5m', async ($, on) => {
  const { clock, step } = await start($, on)
  await clock.advance(3200)
  await step({ generationMs: 1000 })
  expect((await draw($)).text).toContain('5m')
})

test('中途启用插件时，已有的缓存可以独立显示倒计时', async ($, on) => {
  await start($, on, { promptCache: CACHE })
  expect((await draw($)).text).toContain('4s')
})

test('切换模型后，下一次发送消息之前显示新模型', async ($, on) => {
  const { switchModel } = await start($, on)
  await switchModel()
  expect((await draw($)).text).toContain('Haiku')
})

test('新请求没有指定思考等级时清除旧等级', async ($, on) => {
  const { step } = await start($, on)
  await step({ effort: 'high' })
  expect((await draw($)).text).toContain('High')
  await step({ model: HAIKU })
  expect((await draw($)).text).not.toContain('High')
})

test('100 毫秒输出 3 个 token 时不会沿用上一次的 200 tok/s', async ($, on) => {
  const { step } = await start($, on)
  await step({ generationMs: 1000, output: 200 })
  expect((await draw($)).text).toContain('200 tok/s')
  await step({ generationMs: 100, output: 3 })
  expect((await draw($)).text).not.toContain('200 tok/s')
})

test('只收到 stop 时不把等待结束的时间显示为首字延迟', async ($, on) => {
  const { step } = await start($, on)
  await step({ stopOnly: true, waitMs: 1200, output: 0 })
  expect((await draw($)).text).not.toContain('1.2s')
})

test('周额度重置时间已过时停止推算旧一周的进度', async ($, on) => {
  const rateLimits = [{ kind: 'seven_day', percentUsed: 91, resetsAt: new Date(T0 + 5000).toISOString() }]
  const { clock } = await start($, on, { rateLimits })
  await clock.advance(10_000)
  const { text } = await draw($)
  expect(text).not.toContain('↓9%')
  expect(text).toContain('7d 0%')
})

const git = (branch: string) => ({
  vcs: 'git', root: '/repo', mainRoot: null, revision: 'abc1234def', branch, defaultBranch: 'main', remote: null,
})

test('Git 状态未知且 diff 有修改时，SVG 标题不会说工作区干净', async ($, on) => {
  on('vcs.detect', () => git('main'))
  on('vcs.diff', () => ({
    base: 'head',
    files: [{ path: 'a.ts', renamedFrom: null, added: 3, removed: 1, isBinary: false, isUntracked: false }],
  }))
  on('vcs.status', () => ({ unknown: 'not available' }))
  await start($, on, { git: true })
  expect((await draw($)).titles).not.toContain('工作区干净')
})

test('前一次 Git 刷新晚返回时不会覆盖新分支', async ($, on) => {
  let seq = 0
  let finish = () => {}
  const pending = new Promise<void>(resolve => { finish = resolve })
  on('vcs.detect', () => git(++seq === 1 ? 'old' : 'new'))
  on('vcs.diff', () => ({ base: 'head', files: [] }))
  on('vcs.status', async () => {
    if (seq === 1) await pending
    return { changes: [], unpublished: 0 }
  })
  const { clock } = await start($, on, { git: true })
  await $.turn.complete({ turnId: 't1', answer: 'hi', durationMs: 100, isAborted: false, reason: 'answer' })
  await clock.settle()
  const early = (await draw($)).text
  finish()
  await clock.settle()
  const late = (await draw($)).text
  expect([early, late]).toEqual([expect.stringContaining('new'), expect.stringContaining('new')])
})

test('仅终端连接时不周期性查询 Git diff', async ($, on) => {
  let scans = 0
  on('vcs.detect', () => git('main'))
  on('vcs.status', () => ({ changes: [], unpublished: 0 }))
  on('vcs.diff', () => {
    scans++
    return { base: 'head', files: [] }
  })
  const { clock } = await start($, on, { git: true, surface: 'terminal' })
  const initial = scans
  await clock.advance(60_000)
  expect(scans - initial).toBe(0)
})
