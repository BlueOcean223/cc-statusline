export type Limit = { kind: string; percentUsed: number; resetsAt?: string }

/** 引擎给出的 prompt cache 数据（新版 Claude Code 才有）。 */
export type PromptCache = { expiresAt?: number; ttl: '5m' | '1h'; recacheTokens?: number }

export type Snap = {
  model?: string
  effort?: string
  ctxTokens?: number
  ctxWindow?: number
  ctxPercent?: number
  costUsd?: number
  costHasUnknownPrice?: boolean
  limits: Limit[]
  branch?: string | null
  dirty?: number
  unpublished?: number
  linesAdded?: number
  linesRemoved?: number
  ttftMs?: number
  tps?: number
  lastOutputTokens?: number
  hitRate?: number
  lastCacheRead?: number
  lastCacheWrite?: number
  sessionCacheRead: number
  sessionInputTotal: number
  cacheTouchedAt?: number
  promptCache?: PromptCache
  cacheTtlMs?: number
}

declare module 'claude-code' {
  interface PluginState {
    'cc-statusline': { snap: Shaped<Snap>; now: number }
  }
}
