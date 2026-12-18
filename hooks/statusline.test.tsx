import { expect, mock, test } from 'claude-code/testing'

const T0 = Date.parse('2026-11-23T10:00:00Z')

const BAND = {
  plugin: 'cc-statusline',
  component: 'AbovePrompt',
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

test('一次请求后各项指标算对并画出来', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })

  on('session.usage', () => ({
    value: {
      startedAt: T0,
      context: { window: 200_000 },
      rateLimits: [
        { kind: 'five_hour', percentUsed: 23.5, resetsAt: '2026-11-23T12:30:00Z' },
        { kind: 'seven_day', percentUsed: 91, resetsAt: '2026-11-26T10:00:00Z' },
      ],
      cost: { usd: 0.5 },
    },
  }))
  on('session.cwd', () => ({ value: '/repo' }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  let detects = 0
  on('vcs.detect', () => {
    detects += 1

    return {
      vcs: 'git',
      root: '/repo',
      mainRoot: null,
      revision: 'abc1234def',
      branch: 'main',
      defaultBranch: 'main',
      remote: null,
    }
  })
  on('vcs.status', () => ({
    changes: [
      { path: 'a.ts', state: 'modified' },
    ],
    unpublished: 2,
  }))
  on('vcs.diff', () => ({
    base: 'head',
    files: [
      { path: 'a.ts', renamedFrom: null, added: 3, removed: 1, isBinary: false, isUntracked: false },
    ],
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.measure', (_, e) => ({ changed: e.changed }))

  // 底层模型：1.2s 后出首字，再过 2s 结束，输出 400 token。
  on('turn.step', async function* (_, e) {
    await clock.sleep(1200)
    yield { kind: 'text', index: 0, text: 'hi' }
    await clock.sleep(2000)
    const usage = {
      input_tokens: 1000,
      output_tokens: 400,
      cache_read_input_tokens: 9000,
      cache_creation_input_tokens: 0,
      ephemeral_5m_input_tokens: 0,
      ephemeral_1h_input_tokens: 0,
      model: 'claude-opus-5-5',
    }
    yield { kind: 'stop', stopReason: 'end_turn', usage }

    return {
      turnId: e.turnId,
      index: e.index,
      answer: 'hi',
      toolUses: [],
      stopReason: 'end_turn',
      usage,
    }
  })

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  await clock.settle()

  const stream = $.turn.step({
    turnId: 't1',
    index: 0,
    model: 'claude-opus-5-5',
    effort: 'high',
    messageCount: 3,
  })
  const drain = (async () => {
    for await (const _ of stream) {
      // 读完流
    }
  })()
  await clock.advance(1200)
  await clock.advance(2000)
  await drain

  await $.session.measure({
    context: { tokens: 10_400, window: 200_000, percent: 5 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 23.5, resetsAt: '2026-11-23T12:30:00Z' },
      { kind: 'seven_day', percentUsed: 91, resetsAt: '2026-11-26T10:00:00Z' },
    ],
    cost: { usd: 0.75 },
    changed: ['context', 'cost'],
  })

  // 再过 60s，缓存剩 5m - 63s = 3:57（从请求发出算起，界面按秒刷新）
  await clock.advance(60_000)

  // 启动时一次，之后空闲时每 30 秒刷新一次 git
  expect(detects).toBeGreaterThanOrEqual(3)

  const hm = (iso: string) => {
    const d = new Date(Date.parse(iso))

    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
  }
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(Date.parse('2026-11-26T10:00:00Z')).getDay()]

  for (const surface of ['desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    const svgs = await ui.findAll({ type: 'Svg' })
    expect(svgs).toHaveLength(2)
    // 可交互模式用 iframe 绘制，内容一变就整体重载、会闪，所以不用
    expect(svgs.every(x => x.props.isInteractive === undefined)).toBe(true)

    const [row1, row2] = svgs.map(x => String(x.props.source))
    const has = (row: string | undefined, text: string) => expect(row).toContain(`>${text}</text>`)

    has(row1, 'Opus 5.5 (High)')
    has(row1, 'main*')
    has(row1, '↑2')
    has(row1, '+3 −1')
    has(row1, '5%')
    has(row1, '10k')
    has(row1, '90% hit')
    has(row1, '4m')
    has(row1, '$0.75')

    has(row2, '1.2s')
    has(row2, '200 tok/s')
    has(row2, '5h')
    has(row2, '24%')
    has(row2, hm('2026-11-23T12:30:00Z'))
    has(row2, '7d')
    has(row2, '91%')
    has(row2, `${weekday} ${hm('2026-11-26T10:00:00Z')}`)
    has(row2, '↑34%')

    // 删掉的项不再出现
    expect(`${row1}${row2}`).not.toMatch(/会话 \d|请求数|工具/)

    await ui.unmount()
  }
})

test('新版引擎给出 promptCache 时按它倒计时，过期后显示要重新写入的 token', async ($, on) => {
  const clock = mock.clock(on, { now: T0 })
  const promptCache = { isWarm: true, expiresAt: T0 + 30 * 60_000, ttl: '1h' as const, recacheTokens: 84_000 }

  on('session.usage', () => ({
    value: { startedAt: T0, context: { window: 200_000 }, rateLimits: [], promptCache },
  }))
  on('session.cwd', () => ({ value: '/tmp' }))
  on('session.model', () => ({ value: 'claude-opus-5-5' }))
  on('session.surfaces', () => ({ value: ['desktop'] }))
  on('vcs.detect', () => null)
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('turn.step', async function* (_, e) {
    const usage = {
      input_tokens: 100,
      output_tokens: 50,
      cache_read_input_tokens: 900,
      cache_creation_input_tokens: 0,
      model: 'claude-opus-5-5',
    }
    yield { kind: 'text', index: 0, text: 'hi' }
    yield { kind: 'stop', stopReason: 'end_turn', usage }

    return { turnId: e.turnId, index: e.index, answer: 'hi', toolUses: [], stopReason: 'end_turn', usage }
  })

  await $.session.start({ cwd: '/tmp', surface: 'desktop', isInteractive: true })
  for await (const _ of $.turn.step({ turnId: 't1', index: 0, model: 'claude-opus-5-5', messageCount: 1 })) {
    // 读完流
  }

  const cacheRow = async () => {
    const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
    const row1 = String((await ui.findAll({ type: 'Svg' }))[0]?.props.source)
    await ui.unmount()

    return row1
  }

  // 过期时刻来自引擎（30 分钟后），而不是按 TTL 从请求时间推算（1 小时后）
  await clock.advance(60_000)
  let row1 = await cacheRow()
  expect(row1).toContain('>90% hit</text>')
  expect(row1).toContain('>29m</text>')

  await clock.advance(30 * 60_000)
  row1 = await cacheRow()
  expect(row1).toContain('>expired</text>')
  expect(row1).toContain('>84k</text>')
})
