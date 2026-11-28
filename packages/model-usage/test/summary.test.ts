import assert from "node:assert/strict"
import { describe, it } from "node:test"
import {
  composeDaily,
  composeWeekly,
  DEFAULT_DAILY,
  formatDailyText,
  formatWeeklyText,
  minutesOfDay,
  parseTimeOfDay,
  renderDaily,
  resolveWeeklyOptions,
  weekdayOf,
  weekKeyOf,
  resolveDailyOptions,
} from "../src/summary.ts"
import { MINUTE, UsageTracker, serializeDays, loadDays, type DayModel } from "../src/usage.ts"

const tokens = (input: number, output: number, reasoning = 0, cacheRead = 0, cacheWrite = 0) => ({
  input,
  output,
  reasoning,
  cacheRead,
  cacheWrite,
})

const emptyBucket = (date: string) => ({
  date,
  requests: 0,
  failedRequests: 0,
  errors: 0,
  executionErrors: 0,
  retries: 0,
  toolCalls: 0,
  toolFailures: 0,
  turns: 0,
  tokens: tokens(0, 0),
  cost: 0,
  models: new Map<string, DayModel>(),
})

describe("daily summary options", () => {
  it("defaults to enabled at 20:00", () => {
    const options = resolveDailyOptions(undefined)
    assert.equal(options.enabled, true)
    assert.equal(options.at, "20:00")
    assert.equal(options.title, DEFAULT_DAILY.title)
    assert.equal(options.body, DEFAULT_DAILY.body)
    assert.equal(options.timeZone, undefined)
  })

  it("accepts a custom time and zone, rejecting invalid ones", () => {
    const options = resolveDailyOptions({ at: "7:30", timeZone: "America/Sao_Paulo" })
    assert.equal(options.at, "7:30")
    assert.equal(options.timeZone, "America/Sao_Paulo")
    assert.equal(resolveDailyOptions({ at: "25:00" }).at, DEFAULT_DAILY.at)
    assert.equal(resolveDailyOptions({ at: "二十時" }).at, DEFAULT_DAILY.at)
    assert.equal(resolveDailyOptions({ timeZone: "Marte/Olympus" }).timeZone, undefined)
  })

  it("parses the time of day into minutes", () => {
    assert.equal(parseTimeOfDay("20:00"), 1200)
    assert.equal(parseTimeOfDay("00:00"), 0)
    assert.equal(parseTimeOfDay("7:05"), 425)
    assert.equal(parseTimeOfDay("20:60"), undefined)
    assert.equal(parseTimeOfDay(20), undefined)
  })

  it("reads minutes of a day in a zone", () => {
    // São Paulo is UTC-3 all year: 23:00 UTC is 20:00 there.
    const at = Date.UTC(2026, 10, 27, 23, 0)
    assert.equal(minutesOfDay(at, "America/Sao_Paulo"), 1200)
    assert.equal(minutesOfDay(at, "UTC"), 1380)
  })
})

describe("daily summary message", () => {
  it("renders the placeholders from a day bucket", () => {
    const bucket = {
      ...emptyBucket("2026-11-27"),
      requests: 12,
      failedRequests: 2,
      errors: 2,
      retries: 5,
      toolCalls: 17,
      turns: 3,
      tokens: tokens(1_284_000, 12_900, 4_100, 210_000, 0),
      cost: 0.4213,
    }
    const options = resolveDailyOptions({ body: "{requests} req ({turns} turnos) · in {input} · out {output} · {errors} erros · {retries} retries · {tools} tools · {cost}" })
    const message = composeDaily(options, bucket, Date.UTC(2026, 10, 27, 22, 0))
    assert.ok(message.title.startsWith("Uso do modelo · 27/11/2026"))
    assert.match(message.body, /12 req \(3 turnos\)/)
    assert.match(message.body, /in 1\.3M/)
    assert.match(message.body, /out 12\.9k/)
    assert.match(message.body, /2 erros/)
    assert.match(message.body, /5 retries/)
    assert.match(message.body, /17 tools/)
    assert.match(message.body, /\$0\.4213/)
  })

  it("respects custom templates and unknown placeholders", () => {
    const options = resolveDailyOptions({ title: "Uso {requests}", body: "falhas {failed} · {olá}" })
    const message = composeDaily(options, { ...emptyBucket("2026-11-27"), requests: 4, failedRequests: 1 })
    assert.equal(message.title, "Uso 4")
    assert.equal(message.body, "falhas 1 · {olá}")
  })

  it("clips the title and body to the lock screen caps", () => {
    const options = resolveDailyOptions({ title: "x".repeat(200), body: "y".repeat(500) })
    const message = composeDaily(options, emptyBucket("2026-11-27"))
    assert.ok(message.title.length <= 80)
    assert.ok(message.body.length <= 300)
  })
})

describe("day buckets", () => {
  it("accumulates the day's usage and prunes old days", () => {
    const tracker = new UsageTracker(0, { maxTurnsPerSession: 50, maxRequests: 1_000, timeZone: "UTC" })
    const day = 5 * 24 * 60 * MINUTE
    const key = tracker.dayKeyOf(day)
    tracker.startTurn("ses_a", day)
    tracker.startRequest({
      sessionID: "ses_a",
      messageID: "msg_1",
      agent: "build",
      providerID: "nvidia",
      modelID: "nvidia/test",
      startedAt: day,
    })
    tracker.endRequest({ sessionID: "ses_a", messageID: "msg_1", endedAt: day + MINUTE, tokens: tokens(100, 10), cost: 0.5 })
    tracker.noteRetry("ses_a", day + 2 * MINUTE)
    tracker.noteToolCall("ses_a", day + 2 * MINUTE, true)

    const summary = tracker.daySummary(key)
    assert.equal(summary.date, key)
    assert.equal(summary.requests, 1)
    assert.equal(summary.turns, 1)
    assert.equal(summary.retries, 1)
    assert.equal(summary.toolCalls, 1)
    assert.equal(summary.toolFailures, 1)
    assert.equal(summary.tokens.input, 100)
    assert.equal(summary.cost, 0.5)

    // Nine days of activity keep only the last seven buckets.
    for (let offset = 1; offset <= 9; offset += 1) {
      const at = day + offset * 24 * 60 * MINUTE
      tracker.startRequest({
        sessionID: "ses_a",
        messageID: `msg_day_${offset}`,
        agent: "build",
        providerID: "nvidia",
        modelID: "nvidia/test",
        startedAt: at,
      })
    }
    assert.equal(tracker.dayKeys().length, 7)
    assert.equal(tracker.dayKeys()[0], tracker.dayKeyOf(day + 3 * 24 * 60 * MINUTE))
    assert.equal(tracker.daySummary(key).requests, 0)
  })

  it("buckets by the configured time zone", () => {
    const utcNoon = Date.UTC(2026, 10, 27, 12, 0)
    const utc = new UsageTracker(0, { maxTurnsPerSession: 50, maxRequests: 1_000, timeZone: "UTC" })
    const saoPaulo = new UsageTracker(0, { maxTurnsPerSession: 50, maxRequests: 1_000, timeZone: "America/Sao_Paulo" })
    assert.equal(utc.dayKeyOf(utcNoon), "2026-11-27")
    assert.equal(saoPaulo.dayKeyOf(utcNoon), "2026-11-27")
    // 02:00 UTC is still the previous day in São Paulo.
    const utcSmallHours = Date.UTC(2026, 10, 28, 2, 0)
    assert.equal(utc.dayKeyOf(utcSmallHours), "2026-11-28")
    assert.equal(saoPaulo.dayKeyOf(utcSmallHours), "2026-11-27")
  })

  it("counts failures and execution errors in the day", () => {
    const tracker = new UsageTracker(0, { maxTurnsPerSession: 50, maxRequests: 1_000, timeZone: "UTC" })
    tracker.startTurn("ses_a", 1_000)
    tracker.noteExecutionError("ses_a", "provider.no-route", 1_500)
    tracker.startRequest({
      sessionID: "ses_a",
      messageID: "msg_1",
      agent: "build",
      providerID: "nvidia",
      modelID: "nvidia/test",
      startedAt: 2_000,
    })
    tracker.failRequest({ sessionID: "ses_a", messageID: "msg_1", endedAt: 2_500, errorType: "provider.rate-limit" })

    const summary = tracker.daySummary(tracker.dayKeyOf(2_500))
    assert.equal(summary.requests, 1)
    assert.equal(summary.failedRequests, 1)
    assert.equal(summary.errors, 2)
    assert.equal(summary.executionErrors, 1)
  })

  it("accumulates the day's usage per model", () => {
    const tracker = new UsageTracker(0, { maxTurnsPerSession: 50, maxRequests: 1_000, timeZone: "UTC" })
    const start = (messageID: string, modelID: string, at: number) =>
      tracker.startRequest({
        sessionID: "ses_a",
        messageID,
        agent: "build",
        providerID: "nvidia",
        modelID,
        startedAt: at,
      })
    start("msg_1", "minimaxai/minimax-m3.1-flash", 1_000)
    tracker.endRequest({ sessionID: "ses_a", messageID: "msg_1", endedAt: 1_500, tokens: tokens(500, 100), cost: 0.2 })
    start("msg_2", "z-ai/glm-5.3-flash", 2_000)
    tracker.endRequest({ sessionID: "ses_a", messageID: "msg_2", endedAt: 2_500, tokens: tokens(200, 50), cost: 0.1 })
    start("msg_3", "minimaxai/minimax-m3.1-flash", 3_000)
    tracker.endRequest({ sessionID: "ses_a", messageID: "msg_3", endedAt: 3_500, tokens: tokens(300, 60), cost: 0.3 })

    const summary = tracker.daySummary(tracker.dayKeyOf(3_500))
    assert.equal(summary.models.size, 2)
    const minimax = summary.models.get("nvidia/minimaxai/minimax-m3.1-flash")
    assert.equal(minimax?.requests, 2)
    assert.equal(minimax?.tokens.input, 800)
    assert.equal(minimax?.cost, 0.5)
  })

  it("persists and restores the day buckets across a reload", () => {
    const tracker = new UsageTracker(0, { maxTurnsPerSession: 50, maxRequests: 1_000, timeZone: "UTC" })
    tracker.startRequest({
      sessionID: "ses_a",
      messageID: "msg_1",
      agent: "build",
      providerID: "nvidia",
      modelID: "z-ai/glm-5.3-flash",
      startedAt: 1_000,
    })
    tracker.endRequest({ sessionID: "ses_a", messageID: "msg_1", endedAt: 1_500, tokens: tokens(400, 80, 10, 900, 5), cost: 0.4 })

    const restored = new UsageTracker(0, { maxTurnsPerSession: 50, maxRequests: 1_000, timeZone: "UTC" })
    restored.restoreDays(JSON.parse(JSON.stringify(serializeDays(tracker.dayBuckets()))))
    const summary = restored.daySummary(tracker.dayKeyOf(1_500))
    assert.equal(summary.requests, 1)
    assert.equal(summary.tokens.input, 400)
    const model = summary.models.get("nvidia/z-ai/glm-5.3-flash")
    assert.equal(model?.requests, 1)
    assert.equal(model?.tokens.cacheRead, 900)
    assert.equal(model?.cost, 0.4)
  })
})

describe("weekly summary", () => {
  const day = (date: string, requests: number, models: Record<string, number>) => {
    const bucket = emptyBucket(date)
    bucket.requests = requests
    for (const [key, count] of Object.entries(models)) {
      bucket.models.set(key, { requests: count, tokens: tokens(count * 100, count * 10), cost: 0 })
      bucket.tokens = tokens(bucket.tokens.input + count * 100, bucket.tokens.output + count * 10)
    }
    return bucket
  }

  it("validates the weekday and time", () => {
    const options = resolveWeeklyOptions({ at: "08:30", dayOfWeek: "monday" })
    assert.equal(options.enabled, true)
    assert.equal(options.at, "08:30")
    assert.equal(options.dayOfWeek, 1)
    assert.equal(resolveWeeklyOptions({ dayOfWeek: "sunday" }).dayOfWeek, 0)
    assert.equal(resolveWeeklyOptions({ dayOfWeek: "sabadado" }).dayOfWeek, 1)
    assert.equal(resolveWeeklyOptions({}).at, "08:00")
  })

  it("builds the weekly message with per-day and per-model totals", () => {
    const buckets = [
      day("2026-11-26", 10, { "nvidia/minimaxai/minimax-m3.1-flash": 8, "nvidia/z-ai/glm-5.3-flash": 2 }),
      day("2026-11-27", 5, { "nvidia/minimaxai/minimax-m3.1-flash": 5 }),
      day("2026-11-28", 2, { "nvidia/z-ai/glm-5.3-flash": 2 }),
    ]
    const options = resolveWeeklyOptions({ timeZone: "UTC" })
    const message = composeWeekly(options, buckets, Date.UTC(2026, 10, 28, 12, 0))
    assert.ok(message.title.startsWith("Uso da semana · 26/11–28/11"))
    assert.match(message.body, /Total: 17 req · in 1\.7k · out 170/)
    assert.match(message.body, /26\/11: 10 req · in 1k · out 100 · minimax-m3\.1-flash 8, glm-5\.3-flash 2/)
    assert.match(message.body, /28\/11: 2 req · in 200 · out 20 · glm-5\.3-flash 2/)
    assert.match(message.body, /Por modelo:/)
    assert.match(message.body, /minimax-m3\.1-flash: 13 req · in 1\.3k · out 130/)
    assert.match(message.body, /glm-5\.3-flash: 4 req · in 400 · out 40/)
  })

  it("renders the full weekly text with per-model days", () => {
    const buckets = [day("2026-11-27", 3, { "nvidia/z-ai/glm-5.3-flash": 3 })]
    const text = formatWeeklyText(resolveWeeklyOptions({ timeZone: "UTC" }), buckets, Date.UTC(2026, 10, 27, 12, 0))
    assert.match(text, /27\/11 por modelo:/)
    assert.match(text, /nvidia\/z-ai\/glm-5\.3-flash · 3 req/)
  })

  it("identifies the week by its Monday", () => {
    // 2026-11-25 is a Wednesday: the week key is that Monday, 2026-11-23.
    assert.equal(weekKeyOf(Date.UTC(2026, 10, 25, 12, 0), "UTC"), "2026-11-23")
    assert.equal(weekKeyOf(Date.UTC(2026, 10, 23, 12, 0), "UTC"), "2026-11-23")
    assert.equal(weekKeyOf(Date.UTC(2026, 10, 22, 12, 0), "UTC"), "2026-11-16")
  })

  it("reads the weekday in the summary's zone", () => {
    // 2026-11-25 23:00 SP is 26/11 02:00 UTC: still Wednesday in SP.
    assert.equal(weekdayOf(Date.UTC(2026, 10, 26, 2, 0), "America/Sao_Paulo"), 3)
    assert.equal(weekdayOf(Date.UTC(2026, 10, 26, 2, 0), "UTC"), 4)
  })
})

describe("daily summary with models", () => {
  it("expands the {models} placeholder with the busiest models", () => {
    const bucket = emptyBucket("2026-11-28")
    bucket.requests = 12
    bucket.turns = 2
    bucket.tokens = tokens(1_284_000, 12_900)
    bucket.models.set("nvidia/minimaxai/minimax-m3.1-flash", { requests: 10, tokens: tokens(1_000_000, 10_000), cost: 0 })
    bucket.models.set("nvidia/z-ai/glm-5.3-flash", { requests: 2, tokens: tokens(284_000, 2_900), cost: 0 })
    const options = resolveDailyOptions({ timeZone: "UTC", body: "{requests} req · {models}" })
    const message = composeDaily(options, bucket, Date.UTC(2026, 10, 28, 12, 0))
    assert.match(message.body, /12 req · minimax-m3\.1-flash 10 · glm-5\.3-flash 2/)
  })

  it("renders the full daily text with per-model tokens", () => {
    const bucket = emptyBucket("2026-11-28")
    bucket.models.set("nvidia/z-ai/glm-5.3-flash", { requests: 2, tokens: tokens(891, 651, 313, 617_600, 0), cost: 0 })
    const text = formatDailyText(resolveDailyOptions({ timeZone: "UTC" }), bucket, Date.UTC(2026, 10, 28, 12, 0))
    assert.match(text, /Por modelo:/)
    assert.match(text, /nvidia\/z-ai\/glm-5\.3-flash · 2 req · in 891 · out 651 · rac 313 · cache 617\.6k/)
  })

  it("limits the models listed to topModels", () => {
    const bucket = emptyBucket("2026-11-28")
    bucket.models.set("a/one", { requests: 1, tokens: tokens(1, 1), cost: 0 })
    bucket.models.set("a/two", { requests: 5, tokens: tokens(1, 1), cost: 0 })
    bucket.models.set("a/three", { requests: 3, tokens: tokens(1, 1), cost: 0 })
    const options = resolveDailyOptions({ timeZone: "UTC", body: "{models}", topModels: 2 })
    const message = composeDaily(options, bucket)
    assert.equal(message.body, "two 5 · three 3")
  })
})
