import { Plugin } from "@opencode/plugin"
import { formatCompact, formatCost, formatCount, formatDuration, formatReport } from "./format.js"
import { modelAllowed, resolveOptions, type ResolvedOptions } from "./options.js"
import { PhoneNotifySend, type PhoneSendResult } from "./notify.js"
import { ModelUsage } from "./rpc.js"
import {
  composeDaily,
  composeWeekly,
  formatDailyText,
  formatWeeklyText,
  minutesOfDay,
  parseTimeOfDay,
  resolveDailyOptions,
  resolveWeeklyOptions,
  weekdayOf,
  weekKeyOf,
} from "./summary.js"
import {
  serializeDays,
  tokensFromUsage,
  serializeSnapshot,
  UsageTracker,
  type SerializedDay,
  type SnapshotScope,
  type UsageSnapshot,
} from "./usage.js"

const log = (level: "info" | "warn" | "error", message: string, details: Record<string, unknown> = {}) => {
  const line = `[opencode.model-usage] ${message}`
  if (level === "error") console.error(line, details)
  else if (level === "warn") console.warn(line, details)
  else console.info(line, details)
}

type ToolInput = {
  scope?: "all" | "session"
  sessionID?: string
  format?: "report" | "compact" | "daily" | "weekly"
}

const parseToolInput = (value: unknown): ToolInput => {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return {}
  const input = value as Record<string, unknown>
  const scope = input.scope === "all" || input.scope === "session" ? input.scope : undefined
  const format =
    input.format === "compact" || input.format === "report" || input.format === "daily" || input.format === "weekly"
      ? input.format
      : undefined
  const sessionID = typeof input.sessionID === "string" && input.sessionID.length > 0 ? input.sessionID : undefined
  return { scope, format, sessionID }
}

export type TurnSummaryOptions = { enabled: boolean }

function resolveTurnSummary(raw: unknown): TurnSummaryOptions {
  const value = (raw ?? {}) as Record<string, unknown>
  return { enabled: value.enabled !== false }
}

/**
 * Tracks model usage from public OpenCode events.
 *
 * A request is one model step, a turn is one execution, and a session groups
 * turns. The plugin never changes prompts, models or permissions: it only
 * reads the public event stream and exposes the numbers it derives.
 */
export default Plugin.define({
  id: "opencode.model-usage",
  async setup(ctx) {
    const options: ResolvedOptions = resolveOptions(ctx.options)
    if (!options.enabled) {
      log("info", "disabled by configuration")
      return
    }

    const daily = resolveDailyOptions((ctx.options as Record<string, unknown>)?.dailySummary)
    const weekly = resolveWeeklyOptions((ctx.options as Record<string, unknown>)?.weeklySummary, daily.timeZone)
    const tracker = new UsageTracker(Date.now(), {
      maxTurnsPerSession: options.maxTurnsPerSession,
      maxRequests: options.maxRequests,
      timeZone: daily.timeZone,
    })
    const controller = new AbortController()

    // Day buckets survive plugin reloads: load what was persisted and keep
    // saving whenever they change.
    try {
      const stored = (await ctx.storage.get("daily-summary:buckets")) as SerializedDay[] | undefined
      if (Array.isArray(stored)) tracker.restoreDays(stored)
    } catch {
      // Without durable state the summaries only cover the current process.
    }

    log("info", "enabled", {
      logInterval: options.logInterval,
      providerIDs: [...options.providerIDs],
      modelIDs: [...options.modelIDs],
      trackTools: options.trackTools,
      dailySummary: daily.enabled ? daily.at : "off",
      weeklySummary: weekly.enabled ? `${weekly.at} (dia ${weekly.dayOfWeek})` : "off",
    })

    const scopeFor = (scope: ToolInput, fallbackSessionID: string): SnapshotScope => {
      if (scope.scope === "all") return { kind: "all" }
      const sessionID = scope.sessionID ?? fallbackSessionID
      return { kind: "session", sessionID }
    }

    const snapshot = (scope: SnapshotScope): UsageSnapshot => tracker.snapshot(Date.now(), scope)

    // ---- automatic turn summary in the chat -------------------------------

    const turnSummary = resolveTurnSummary((ctx.options as Record<string, unknown>)?.turnSummary)

    /** Posts the finished turn's token usage into the chat, zero model cost. */
    const postTurnSummary = async (sessionID: string): Promise<void> => {
      if (!turnSummary.enabled) return
      try {
        const session = (await ctx.session.get({ sessionID }, { signal: controller.signal }).catch(() => undefined)) as
          | { parentID?: string }
          | undefined
        if (!session || session.parentID) return
        const turn = tracker.lastTurn(sessionID)
        if (!turn) return
        const totals = tracker.snapshot(Date.now(), { kind: "session", sessionID })
        const outcome = turn.outcome ?? (turn.running ? "em andamento" : "sem desfecho")
        const text = [
          `Turno #${turn.index} · ${turn.requests} req · in ${formatCount(turn.tokens.input)} · out ${formatCount(turn.tokens.output)} · rac ${formatCount(turn.tokens.reasoning)} · cache ${formatCount(turn.tokens.cacheRead)} · ${formatCost(turn.cost)} · ${formatDuration(turn.durationMs ?? 0)} · ${outcome}`,
          `Sessão: ${totals.requests} req · in ${formatCount(totals.tokens.input)} · out ${formatCount(totals.tokens.output)} · rac ${formatCount(totals.tokens.reasoning)} · cache ${formatCount(totals.tokens.cacheRead)} · ${formatCost(totals.cost)}`,
        ].join("\n")
        await ctx.session.synthetic({ sessionID, text, description: "Uso do turno" })
      } catch (cause) {
        log("warn", `could not post the turn summary: ${cause instanceof Error ? cause.message : String(cause)}`)
      }
    }

    const events = ctx.event.subscribe({
      types: [
        "session.step.started",
        "session.step.first-token",
        "session.step.ended",
        "session.step.failed",
        "session.execution.started",
        "session.execution.succeeded",
        "session.execution.failed",
        "session.execution.interrupted",
        "session.retry.scheduled",
        "session.tool.called",
        "session.tool.failed",
        "session.usage.updated",
        "session.deleted",
      ],
      signal: controller.signal,
    })

    void (async () => {
      try {
        for await (const event of events) {
          if (controller.signal.aborted) break
          switch (event.type) {
            case "session.step.started": {
              const model = event.data.model
              if (!modelAllowed(model.providerID, model.id, options)) break
              tracker.startRequest({
                sessionID: event.data.sessionID,
                messageID: event.data.assistantMessageID,
                agent: event.data.agent,
                providerID: model.providerID,
                modelID: model.id,
                startedAt: event.data.started ?? event.created,
              })
              break
            }
            case "session.step.first-token": {
              tracker.markFirstToken({
                sessionID: event.data.sessionID,
                messageID: event.data.assistantMessageID,
                at: event.created,
              })
              break
            }
            case "session.step.ended": {
              tracker.endRequest({
                sessionID: event.data.sessionID,
                messageID: event.data.assistantMessageID,
                endedAt: event.created,
                tokens: tokensFromUsage(event.data.tokens),
                cost: event.data.cost,
                finish: event.data.finish,
              })
              break
            }
            case "session.step.failed": {
              tracker.failRequest({
                sessionID: event.data.sessionID,
                messageID: event.data.assistantMessageID,
                endedAt: event.created,
                tokens: event.data.tokens ? tokensFromUsage(event.data.tokens) : undefined,
                cost: event.data.cost,
                finish: event.data.finish,
                errorType: event.data.error.type,
              })
              break
            }
            case "session.execution.started": {
              tracker.startTurn(event.data.sessionID, event.created)
              break
            }
            case "session.execution.succeeded": {
              tracker.endTurn(event.data.sessionID, event.created, "succeeded")
              void postTurnSummary(event.data.sessionID)
              break
            }
            case "session.execution.failed": {
              tracker.noteExecutionError(event.data.sessionID, event.data.error.type, event.created)
              tracker.endTurn(event.data.sessionID, event.created, "failed")
              void postTurnSummary(event.data.sessionID)
              break
            }
            case "session.execution.interrupted": {
              tracker.endTurn(event.data.sessionID, event.created, "interrupted")
              void postTurnSummary(event.data.sessionID)
              break
            }
            case "session.retry.scheduled": {
              tracker.noteRetry(event.data.sessionID, event.data.at ?? event.created)
              break
            }
            case "session.tool.called": {
              if (!options.trackTools) break
              tracker.noteToolCall(event.data.sessionID, event.created, false)
              break
            }
            case "session.tool.failed": {
              if (!options.trackTools) break
              tracker.noteToolCall(event.data.sessionID, event.created, true)
              break
            }
            case "session.usage.updated": {
              tracker.syncSessionUsage(
                event.data.sessionID,
                tokensFromUsage(event.data.tokens),
                event.data.cost,
                event.created,
              )
              break
            }
            case "session.deleted": {
              tracker.removeSession(event.data.sessionID)
              break
            }
          }
        }
      } catch (cause) {
        if (!controller.signal.aborted) {
          log("error", "event subscription stopped", {
            error: cause instanceof Error ? cause.message : String(cause),
          })
        }
      }
    })()

    const tool = await ctx.tool.transform((editor) => {
      editor.add({
        name: "model_usage",
        description:
          "Show model usage metrics for the current session or for every session: requests per minute, input and output tokens per turn and session, reasoning and cache tokens, cost, latency, time to first token, errors by type with their percentage, retries, tool calls and turns per minute.",
        input: {
          type: "object",
          properties: {
            scope: {
              type: "string",
              enum: ["session", "all"],
              description: "session (default) reports the current session; all reports every tracked session.",
            },
            sessionID: {
              type: "string",
              description: "Session to report. Defaults to the session that called this tool.",
            },
            format: {
              type: "string",
              enum: ["report", "compact", "daily", "weekly"],
              description:
                "report (default) prints the full breakdown; compact prints one line; daily prints today's summary; weekly prints the last 7 days with per-model totals.",
            },
          },
          additionalProperties: false,
        },
        execute: async (input: unknown, toolContext) => {
          const parsed = parseToolInput(input)
          if (parsed.format === "daily") {
            return { content: formatDailyText(daily, tracker.daySummary()) }
          }
          if (parsed.format === "weekly") {
            return { content: formatWeeklyText(weekly, tracker.dayBuckets()) }
          }
          const current = snapshot(scopeFor(parsed, toolContext.sessionID))
          const content = parsed.format === "compact" ? formatCompact(current) : formatReport(current)
          return { content }
        },
      })
    })

    const rpc = await ctx.rpc.register(ModelUsage, {
      stats: async (input, context) => {
        const parsed = parseToolInput(input)
        if (parsed.scope === "session" && !parsed.sessionID) {
          throw context.error(
            "invalid_scope",
            "sessionID is required when scope is 'session'",
            { reason: "missing_session_id" },
          )
        }
        const scope: SnapshotScope =
          parsed.scope === "session"
            ? { kind: "session", sessionID: parsed.sessionID as string }
            : { kind: "all" }
        return serializeSnapshot(snapshot(scope))
      },
    })

    // Server command: any client that speaks the public command API (the web
    // app, the iOS app) can run it and gets the report as a message in the
    // session, without spending a model call.
    await ctx.command.transform((editor) => {
      editor.add({
        name: "model-usage",
        description: "Relatório de uso do modelo: RPM, tokens, custo, erros por tipo, retries e ferramentas",
        execute: async (input) => {
          const current = snapshot({ kind: "session", sessionID: input.sessionID })
          await ctx.session.synthetic({
            sessionID: input.sessionID,
            text: formatReport(current),
            description: "Uso do modelo",
          })
        },
      })
      editor.add({
        name: "model-usage-day",
        description: "Resumo do dia (por modelo) — gerado pelo plugin, sem consumir o modelo",
        execute: async (input) => {
          await ctx.session.synthetic({
            sessionID: input.sessionID,
            text: formatDailyText(daily, tracker.daySummary()),
            description: "Uso do dia",
          })
        },
      })
      editor.add({
        name: "model-usage-week",
        description: "Resumo dos últimos 7 dias (por dia e por modelo) — gerado pelo plugin, sem consumir o modelo",
        execute: async (input) => {
          await ctx.session.synthetic({
            sessionID: input.sessionID,
            text: formatWeeklyText(weekly, tracker.dayBuckets()),
            description: "Uso da semana",
          })
        },
      })
    })

    const timer =
      options.logInterval > 0
        ? setInterval(() => {
            const current = snapshot({ kind: "all" })
            if (current.requests === 0) return
            log("info", "usage summary", { summary: formatCompact(current) })
          }, options.logInterval)
        : undefined

    // ---- daily and weekly summaries over the phone notifications plugin ----

    let summaryTimer: ReturnType<typeof setInterval> | undefined

    const push = async (title: string, body: string): Promise<boolean> => {
      const client = ctx.rpc(PhoneNotifySend)
      try {
        const result = (await client.send({ title, body })) as PhoneSendResult
        if (result.sent) return true
        log("warn", "summary was not delivered", { targets: result.targets })
        await ctx.storage
          .set("summary:last-attempt", { at: Date.now(), error: `not delivered (${result.targets} targets)` })
          .catch(() => undefined)
        return false
      } catch (cause) {
        const error = cause instanceof Error ? cause.message : String(cause)
        log("warn", `summary could not be sent: ${error}`)
        await ctx.storage.set("summary:last-attempt", { at: Date.now(), error }).catch(() => undefined)
        return false
      }
    }

    let lastPersistedDays = ""
    const persistDaysIfChanged = async (): Promise<void> => {
      const current = JSON.stringify(serializeDays(tracker.dayBuckets()))
      if (current === lastPersistedDays) return
      lastPersistedDays = current
      await ctx.storage.set("daily-summary:buckets", JSON.parse(current) as never).catch(() => undefined)
    }

    let lastSentDate: string | undefined
    let lastSentWeek: string | undefined
    let dailyAttemptAt = 0
    let weeklyAttemptAt = 0
    try {
      const storedDaily = (await ctx.storage.get("daily-summary:last")) as { date?: string } | undefined
      lastSentDate = storedDaily?.date
      const storedWeekly = (await ctx.storage.get("weekly-summary:last")) as { week?: string } | undefined
      lastSentWeek = storedWeekly?.week
    } catch {
      // Without durable state a summary may repeat once after a restart.
    }

    const dailyTick = async (): Promise<void> => {
      const now = Date.now()
      const date = tracker.dayKeyOf(now)
      if (lastSentDate === date) return
      if (minutesOfDay(now, daily.timeZone) < parseTimeOfDay(daily.at)!) return
      // A failing relay must not be retried every tick.
      if (now - dailyAttemptAt < 10 * 60_000) return
      dailyAttemptAt = now
      const message = composeDaily(daily, tracker.daySummary(), now)
      if (await push(message.title, message.body)) {
        lastSentDate = date
        await ctx.storage.set("daily-summary:last", { date }).catch(() => undefined)
      }
    }

    const weeklyTick = async (): Promise<void> => {
      const now = Date.now()
      if (weekdayOf(now, weekly.timeZone) !== weekly.dayOfWeek) return
      if (minutesOfDay(now, weekly.timeZone) < parseTimeOfDay(weekly.at)!) return
      const week = weekKeyOf(now, weekly.timeZone)
      if (lastSentWeek === week) return
      if (now - weeklyAttemptAt < 10 * 60_000) return
      weeklyAttemptAt = now
      const message = composeWeekly(weekly, tracker.dayBuckets(), now)
      if (await push(message.title, message.body)) {
        lastSentWeek = week
        await ctx.storage.set("weekly-summary:last", { week }).catch(() => undefined)
      }
    }

    const tick = async (): Promise<void> => {
      await persistDaysIfChanged()
      if (daily.enabled) await dailyTick()
      if (weekly.enabled) await weeklyTick()
    }

    if (daily.enabled || weekly.enabled) {
      summaryTimer = setInterval(() => {
        void tick().catch((cause) => log("warn", `summary tick failed: ${cause instanceof Error ? cause.message : String(cause)}`))
      }, 30_000)
      // The first check runs right away, so a server started after the
      // scheduled time sends the summary it missed instead of waiting a day.
      void tick().catch((cause) => log("warn", `summary tick failed: ${cause instanceof Error ? cause.message : String(cause)}`))
      await ctx.storage
        .set("daily-summary:armed", {
          daily: daily.enabled ? daily.at : "off",
          weekly: weekly.enabled ? `${weekly.at} (dia ${weekly.dayOfWeek})` : "off",
        })
        .catch(() => undefined)
    }

    return async () => {
      controller.abort()
      if (timer) clearInterval(timer)
      if (summaryTimer) clearInterval(summaryTimer)
      await tool.dispose()
      await rpc.dispose()
    }
  },
})
