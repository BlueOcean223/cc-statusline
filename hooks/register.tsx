import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, SessionUsage } from 'claude-code'

import type { Limit, PromptCache, Snap } from '../types'
import { rowSvg } from './svg'
import type { Piece, Seg, Tone } from './svg'

const EMPTY: Snap = { limits: [], sessionCacheRead: 0, sessionInputTotal: 0 }

// 字段变了就改 shape 标签：热重载后旧值会被当作不存在。
const snap = atom({ plugin: 'cc-statusline', key: 'snap' } as const, EMPTY, {
  shape: 'snap-4',
})
const now = atom({ plugin: 'cc-statusline', key: 'now' } as const, 0)

const FIVE_MIN = 5 * 60 * 1000
const ONE_HOUR = 60 * 60 * 1000
const WINDOW_MS: Record<string, number> = { five_hour: 5 * ONE_HOUR, seven_day: 7 * 24 * ONE_HOUR }

// 每次写状态都会触发重绘，值没变就不写。
const patch = async ($: EngineInterface, p: Partial<Snap>) => {
  const s = await read($, snap)
  const isSame = (Object.keys(p) as (keyof Snap)[]).every(
    k => JSON.stringify(s[k]) === JSON.stringify(p[k]),
  )

  if (!isSame) {
    await update($, snap, cur => ({ ...cur, ...p }))
  }
}

const fromCache = (c: SessionUsage['promptCache']): PromptCache | undefined =>
  c === undefined ? undefined : { expiresAt: c.expiresAt, ttl: c.ttl, recacheTokens: c.recacheTokens }

const fromUsage = (u: Pick<SessionUsage, 'context' | 'rateLimits' | 'cost' | 'promptCache'>): Partial<Snap> => ({
  ctxTokens: u.context.tokens,
  ctxWindow: u.context.window,
  ctxPercent: u.context.percent,
  costUsd: u.cost?.usd,
  costHasUnknownPrice: u.cost?.hasUnknownPrice === true,
  limits: u.rateLimits.map(l => ({ ...l })),
  promptCache: fromCache(u.promptCache),
})

// 缓存什么时候过期：新版引擎直接给出；旧版没有，按最近一次读写缓存的请求发出时间加 TTL 推算。
const cacheExpiry = (s: Snap): { expiresAt: number; ttlMs: number; isEstimate: boolean } | undefined => {
  if (s.promptCache !== undefined) {
    const ttlMs = s.promptCache.ttl === '1h' ? ONE_HOUR : FIVE_MIN

    return s.promptCache.expiresAt === undefined
      ? undefined
      : { expiresAt: s.promptCache.expiresAt, ttlMs, isEstimate: false }
  }

  if (s.cacheTouchedAt === undefined) {
    return undefined
  }

  const ttlMs = s.cacheTtlMs ?? FIVE_MIN

  return { expiresAt: s.cacheTouchedAt + ttlMs, ttlMs, isEstimate: true }
}

const refreshVcs = async ($: EngineInterface) => {
  const copy = await $.vcs.detect({ path: await $.session.cwd() })

  if (copy === null) {
    await patch($, { branch: null })
    return
  }

  const [status, diff] = await Promise.all([
    $.vcs.status({ path: copy.root }),
    $.vcs.diff({ path: copy.root, vcs: copy.vcs, base: 'head', isStatOnly: true }),
  ])
  const files = diff.unknown === undefined ? diff.files : []
  await patch($, {
    branch: copy.branch ?? copy.revision?.slice(0, 7) ?? null,
    dirty: status.unknown === undefined ? status.changes.length : undefined,
    unpublished: status.unknown === undefined ? status.unpublished : undefined,
    linesAdded: files.reduce((n, f) => n + f.added, 0),
    linesRemoved: files.reduce((n, f) => n + f.removed, 0),
  })
}

// ---------- 格式化 ----------

const tokens = (n: number) =>
  n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : `${n}`

const usd = (v: number) => (v > 0 && v < 0.01 ? '<$0.01' : `$${v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2)}`)

const pad = (n: number) => String(n).padStart(2, '0')

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

// 20 小时内重置只写时刻，更远的加星期。
const resetAt = (at: number, t: number) => {
  const d = new Date(at)
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`

  return at - t < 20 * ONE_HOUR ? hm : `${WEEKDAYS[d.getDay()]} ${hm}`
}

// 缓存倒计时：一分钟以上只到分钟，最后一分钟到秒。
const countdown = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000))

  return s > 60 ? `${Math.ceil(s / 60)}m` : `${s}s`
}

// claude-opus-5-5 → Opus 5.5，claude-sonnet-4-5-20250929 → Sonnet 4.5，opus[1m] → Opus 1M
const prettyModel = (id: string) => {
  const isLong = /\[1m\]/i.test(id)
  const words = id
    .replace(/\[1m\]/i, '')
    .replace(/^claude-/, '')
    .replace(/-\d{8}$/, '')
    .split('-')
  const name = words.filter(w => !/^\d+$/.test(w)).map(w => w.charAt(0).toUpperCase() + w.slice(1))
  const version = words.filter(w => /^\d+$/.test(w)).join('.')

  return [...name, version, isLong ? '1M' : ''].filter(Boolean).join(' ')
}

const EFFORT_NAMES: Record<string, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max' }

const LIMIT_TAGS: Record<string, string> = { five_hour: '5h', seven_day: '7d', spend_limit: '$' }
const LIMIT_NAMES: Record<string, string> = { five_hour: '5 小时额度', seven_day: '每周额度', spend_limit: '消费额度' }

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await patch($, { ...fromUsage(await $.session.usage()), model: await $.session.model() })
    void refreshVcs($).catch(() => patch($, { branch: undefined }))
    let vcsAt = await $.clock.now()

    // 时间只在显示可能变化时写入：缓存最后一分钟按秒，其余 10 秒一档。
    // git 每 30 秒刷新一次，会话外切分支、提交也能跟上。
    $.clock.every(1000, () => {
      void (async () => {
        const t = await $.clock.now()
        const s = await read($, snap)
        const expiry = cacheExpiry(s)
        const left = expiry === undefined ? Infinity : expiry.expiresAt - t
        const step = left > -1000 && left <= 61_000 ? 1000 : 10_000
        const bucket = Math.floor(t / step) * step

        if ((await read($, now)) !== bucket) {
          await update($, now, () => bucket)
        }

        if (t - vcsAt >= 30_000) {
          vcsAt = t
          await refreshVcs($)
        }
      })().catch(() => undefined)
    })

    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    await patch($, fromUsage(e))

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    void refreshVcs($).catch(() => patch($, { branch: undefined }))

    return next(e)
  })

  // 一次模型请求：从发出到第一个内容块是 TTFT，第一个块到结束算输出速度。
  on('turn.step', async function* ($, e, next) {
    const isMain = e.agentId === undefined
    const sentAt = await $.clock.now()
    let firstAt = 0

    for await (const chunk of next(e)) {
      if (isMain && firstAt === 0 && chunk.kind !== 'engine') {
        firstAt = await $.clock.now()
      }

      if (isMain && chunk.kind === 'stop' && chunk.usage !== null) {
        const u = chunk.usage
        const doneAt = await $.clock.now()
        const totalIn = u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens
        const genMs = firstAt === 0 ? 0 : doneAt - firstAt
        const wrote5m = (u.ephemeral_5m_input_tokens ?? 0) > 0
        const wrote1h = (u.ephemeral_1h_input_tokens ?? 0) > 0
        const touched = u.cache_read_input_tokens + u.cache_creation_input_tokens > 0

        await update($, snap, s => ({
          ...s,
          model: u.model,
          effort: e.effort === undefined ? s.effort : String(e.effort),
          ttftMs: firstAt === 0 ? s.ttftMs : firstAt - sentAt,
          tps: genMs >= 300 ? (u.output_tokens / genMs) * 1000 : s.tps,
          lastOutputTokens: u.output_tokens,
          hitRate: totalIn > 0 ? u.cache_read_input_tokens / totalIn : s.hitRate,
          lastCacheRead: u.cache_read_input_tokens,
          lastCacheWrite: u.cache_creation_input_tokens,
          sessionCacheRead: s.sessionCacheRead + u.cache_read_input_tokens,
          sessionInputTotal: s.sessionInputTotal + totalIn,
          // 缓存在请求到达时续期，按发出时间算更保守。
          cacheTouchedAt: touched ? sentAt : s.cacheTouchedAt,
          cacheTtlMs: wrote5m ? FIVE_MIN : wrote1h ? ONE_HOUR : (s.cacheTtlMs ?? FIVE_MIN),
        }))
      }

      yield chunk
    }

    // 请求结束后引擎才更新缓存的过期时间，这时再读一次。
    if (isMain) {
      await patch($, { promptCache: fromCache((await $.session.usage()).promptCache) })
    }
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const els = $.ui.resolve(e)

    if (e.props.hasSurvey || e.surface === 'terminal' || !('Svg' in els)) {
      return next(e)
    }

    const { Box, Svg } = els
    const s = await read($, snap)
    const tick = await read($, now)
    const t = tick > 0 ? tick : await $.clock.now()
    const levelTone = (pct: number, base: Tone, warnAt = 75, critAt = 90): Tone =>
      pct >= critAt ? 'crit' : pct >= warnAt ? 'warn' : base

    // 第一行：模型、git、上下文、缓存命中与过期、费用
    const row1: Seg[] = []

    if (s.model !== undefined) {
      const effort = s.effort === undefined ? undefined : (EFFORT_NAMES[s.effort] ?? s.effort)
      row1.push({
        tone: 'model',
        title: `模型 ${s.model}` + (s.effort === undefined ? '' : `\n思考等级 ${s.effort}`),
        pieces: [
          { t: 'icon', name: 'model' },
          { t: 'text', s: prettyModel(s.model) + (effort === undefined ? '' : ` (${effort})`) },
        ],
      })
    }

    if (s.branch !== undefined && s.branch !== null) {
      const ahead = s.unpublished ?? 0
      const added = s.linesAdded ?? 0
      const removed = s.linesRemoved ?? 0
      row1.push({
        tone: 'git',
        title:
          `分支 ${s.branch}` +
          ((s.dirty ?? 0) > 0 ? `\n${s.dirty} 个文件有未提交修改` : '\n工作区干净') +
          (ahead > 0 ? `\n${ahead} 个提交未推送` : '') +
          (added + removed > 0 ? `\n相对 HEAD：+${added} −${removed} 行` : ''),
        pieces: [
          { t: 'icon', name: 'git' },
          { t: 'text', s: s.branch + ((s.dirty ?? 0) > 0 ? '*' : '') },
          ...(ahead > 0 ? [{ t: 'text' as const, s: `↑${ahead}` }] : []),
          ...(added + removed > 0 ? [{ t: 'text' as const, s: `+${added} −${removed}`, isDim: true }] : []),
        ],
      })
    }

    if (s.ctxWindow !== undefined) {
      const pct = s.ctxPercent ?? 0
      row1.push({
        tone: levelTone(pct, 'context'),
        title:
          s.ctxTokens === undefined
            ? `上下文窗口 ${s.ctxWindow.toLocaleString()} token，还没有请求`
            : `上下文 ${s.ctxTokens.toLocaleString()} / ${s.ctxWindow.toLocaleString()} token（${pct}%）`,
        pieces: [
          { t: 'ring', frac: pct / 100 },
          { t: 'text', s: `${pct}%` },
          { t: 'text', s: s.ctxTokens === undefined ? '—' : tokens(s.ctxTokens) },
        ],
      })
    }

    if (s.hitRate !== undefined) {
      const pct = Math.round(s.hitRate * 100)
      const session = s.sessionInputTotal > 0 ? Math.round((s.sessionCacheRead / s.sessionInputTotal) * 100) : pct
      const pieces: Piece[] = [
        { t: 'icon', name: 'cache' },
        { t: 'text', s: `${pct}% hit` },
      ]
      let expiry = ''

      // 缓存过期倒计时跟在命中率后面；快过期变黄，过期变红，过期后附上下次要重新写入的 token 数。
      const cache = cacheExpiry(s)

      if (cache !== undefined) {
        const ttlName = cache.ttlMs === ONE_HOUR ? '1 小时' : '5 分钟'
        const left = cache.expiresAt - t
        const recache = s.promptCache?.recacheTokens

        if (e.props.isWorking) {
          pieces.push({ t: 'text', s: cache.ttlMs === ONE_HOUR ? '1h' : '5m' })
          expiry = `\n缓存（${ttlName}）正在随请求续期`
        } else if (left > 0) {
          pieces.push({ t: 'text', s: countdown(left), tone: left <= 60_000 ? 'warn' : undefined })
          expiry = `\n缓存约在 ${resetAt(cache.expiresAt, t)} 过期（${ttlName} TTL${cache.isEstimate ? '，按最近一次请求推算' : ''}）`
        } else {
          pieces.push({ t: 'text', s: 'expired', tone: 'crit' })

          if (recache !== undefined && recache > 0) {
            pieces.push({ t: 'text', s: tokens(recache), tone: 'crit', isDim: true })
          }

          expiry = `\n缓存已过期，下一次请求会重新写入${recache === undefined ? '' : ` ${recache.toLocaleString()} token`}`
        }
      }

      row1.push({
        tone: pct < 40 ? 'crit' : pct < 80 ? 'warn' : 'cache',
        title:
          `最近一次请求缓存命中 ${pct}%` +
          `\n缓存读取 ${(s.lastCacheRead ?? 0).toLocaleString()} token` +
          ((s.lastCacheWrite ?? 0) > 0 ? ` · 写入 ${(s.lastCacheWrite ?? 0).toLocaleString()} token` : '') +
          `\n本会话累计命中 ${session}%` +
          expiry,
        pieces,
      })
    }

    if (s.costUsd !== undefined) {
      row1.push({
        tone: 'cost',
        title:
          `本会话按标价估算 $${s.costUsd.toFixed(4)}（不是账单，订阅内用量不按美元计费）` +
          (s.costHasUnknownPrice === true ? '\n含未知价格的模型，按其他模型价格估算' : ''),
        pieces: [
          { t: 'icon', name: 'cost' },
          { t: 'text', s: usd(s.costUsd) + (s.costHasUnknownPrice === true ? '?' : '') },
        ],
      })
    }

    // 第二行：首字延迟、速度、额度
    const row2: Seg[] = []

    if (s.ttftMs !== undefined) {
      const sec = s.ttftMs / 1000
      row2.push({
        tone: sec >= 8 ? 'crit' : sec >= 3 ? 'warn' : 'timing',
        title: `最近一次请求的首字延迟（TTFT）${sec.toFixed(2)}s`,
        pieces: [
          { t: 'icon', name: 'ttft' },
          { t: 'text', s: `${sec.toFixed(1)}s` },
        ],
      })
    }

    if (s.tps !== undefined) {
      row2.push({
        tone: 'tokens',
        title: `最近一次请求输出速度 ${s.tps.toFixed(1)} tok/s（输出 ${(s.lastOutputTokens ?? 0).toLocaleString()} token，含思考）`,
        pieces: [
          { t: 'icon', name: 'speed' },
          { t: 'text', s: `${Math.round(s.tps)} tok/s` },
        ],
      })
    }

    for (const l of s.limits as Limit[]) {
      const at = l.resetsAt === undefined ? NaN : Date.parse(l.resetsAt)
      const span = WINDOW_MS[l.kind]
      // 匀速进度：已用比例减去窗口已过去的比例，正数说明用得比匀速快。
      const pace =
        span !== undefined && Number.isFinite(at) ? l.percentUsed - (1 - (at - t) / span) * 100 : undefined
      const showPace = l.kind === 'seven_day' && pace !== undefined && Math.abs(pace) >= 1
      row2.push({
        tone: levelTone(l.percentUsed, 'quota', 70, 90),
        title:
          `${LIMIT_NAMES[l.kind] ?? l.kind}已用 ${l.percentUsed}%` +
          (Number.isFinite(at) ? `\n重置时间 ${new Date(at).toLocaleString()}` : '') +
          (pace !== undefined ? `\n相对匀速进度 ${pace > 0 ? '+' : ''}${Math.round(pace)}%` : ''),
        pieces: [
          { t: 'tag', s: LIMIT_TAGS[l.kind] ?? l.kind },
          { t: 'bar', frac: l.percentUsed / 100 },
          { t: 'text', s: `${Math.round(l.percentUsed)}%` },
          ...(Number.isFinite(at) ? [{ t: 'text' as const, s: resetAt(at, t) }] : []),
          ...(showPace && pace !== undefined
            ? [{ t: 'text' as const, s: `${pace > 0 ? '↑' : '↓'}${Math.round(Math.abs(pace))}%`, tone: (pace > 0 ? 'warn' : 'run') as Tone }]
            : []),
        ],
      })
    }

    const rows = [row1, row2].filter(r => r.length > 0).map(r => ({ ...rowSvg(r), alt: r.map(x => x.title.split('\n')[0]).join('；') }))

    return (
      <Box flexDirection="column" gap={0}>
        {rows.map(r => (
          <Svg source={r.source} alt={r.alt} width={r.width} height={r.height} />
        ))}
      </Box>
    )
  })
}
