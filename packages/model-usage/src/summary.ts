/**
 * The daily usage summary: option parsing and message rendering.
 *
 * The summary travels through the phone notifications plugin (`send` method of
 * the `mobile-notifications` RPC), so the text must fit a lock screen: the
 * title and body are clipped to the same caps the notification side enforces.
 */
import { formatCost, formatCount } from "./format.js"
import type { DayBucket, DayModel } from "./usage.js"

export type DailyOptions = {
  enabled: boolean
  /** Local time in the summary's zone, `HH:MM`. */
  at: string
  /** IANA time zone; omitted means the server's system zone. */
  timeZone?: string
  title: string
  body: string
  /** How many models the `{models}` placeholder lists, by requests. */
  topModels: number
}

export const DEFAULT_DAILY: Required<Pick<DailyOptions, "at" | "title" | "body" | "topModels">> & { enabled: boolean } = {
  enabled: true,
  at: "20:00",
  title: "Uso do modelo · {date}",
  body: "{requests} req ({turns} turnos) · in {input} · out {output} · {errors} erros · {retries} retries · {cost}",
  topModels: 3,
}

export type WeeklyOptions = {
  enabled: boolean
  /** Local time in the summary's zone, `HH:MM`. */
  at: string
  /** 0 = Sunday … 6 = Saturday. */
  dayOfWeek: number
  timeZone?: string
  title: string
  /** Models shown per day and in the weekly totals. */
  topModels: number
  /** Body character budget for the push. */
  bodyCap: number
}

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const

export const DEFAULT_WEEKLY: Required<Pick<WeeklyOptions, "at" | "dayOfWeek" | "title" | "topModels" | "bodyCap">> & {
  enabled: boolean
} = {
  enabled: true,
  at: "08:00",
  dayOfWeek: 1,
  title: "Uso da semana · {range}",
  topModels: 3,
  bodyCap: 900,
}

export const TITLE_CAP = 80
export const BODY_CAP = 300

/** Parses `HH:MM` into minutes since midnight, or `undefined`. */
export function parseTimeOfDay(value: unknown): number | undefined {
  if (typeof value !== "string") return undefined
  const match = /^([0-9]{1,2}):([0-9]{2})$/.exec(value.trim())
  if (!match) return undefined
  const hours = Number(match[1])
  const minutes = Number(match[2])
  if (hours > 23 || minutes > 59) return undefined
  return hours * 60 + minutes
}

export function resolveDailyOptions(raw: unknown): DailyOptions {
  const value = (raw ?? {}) as Record<string, unknown>
  const timeZone = typeof value.timeZone === "string" && validZone(value.timeZone) ? value.timeZone : undefined
  return {
    enabled: value.enabled !== false,
    at: typeof value.at === "string" && parseTimeOfDay(value.at) !== undefined ? value.at.trim() : DEFAULT_DAILY.at,
    timeZone,
    title: typeof value.title === "string" && value.title.trim() ? value.title : DEFAULT_DAILY.title,
    body: typeof value.body === "string" && value.body.trim() ? value.body : DEFAULT_DAILY.body,
    topModels: bounded(value.topModels, DEFAULT_DAILY.topModels, 10),
  }
}

export function resolveWeeklyOptions(raw: unknown, fallbackZone?: string): WeeklyOptions {
  const value = (raw ?? {}) as Record<string, unknown>
  const timeZone = typeof value.timeZone === "string" && validZone(value.timeZone) ? value.timeZone : fallbackZone
  const dayOfWeek =
    typeof value.dayOfWeek === "number" && Number.isInteger(value.dayOfWeek) && value.dayOfWeek >= 0 && value.dayOfWeek <= 6
      ? value.dayOfWeek
      : typeof value.dayOfWeek === "string" && WEEKDAYS.includes(value.dayOfWeek.trim().toLowerCase() as never)
        ? WEEKDAYS.indexOf(value.dayOfWeek.trim().toLowerCase() as (typeof WEEKDAYS)[number])
        : DEFAULT_WEEKLY.dayOfWeek
  return {
    enabled: value.enabled !== false,
    at: typeof value.at === "string" && parseTimeOfDay(value.at) !== undefined ? value.at.trim() : DEFAULT_WEEKLY.at,
    dayOfWeek,
    timeZone,
    title: typeof value.title === "string" && value.title.trim() ? value.title : DEFAULT_WEEKLY.title,
    topModels: bounded(value.topModels, DEFAULT_WEEKLY.topModels, 10),
    bodyCap: bounded(value.bodyCap, DEFAULT_WEEKLY.bodyCap, 2000),
  }
}

function bounded(value: unknown, fallback: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(max, Math.floor(value))) : fallback
}

function validZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: zone })
    return true
  } catch {
    return false
  }
}

export type DailyValues = {
  date: string
  time: string
  requests: number
  failed: number
  errors: number
  retries: number
  tools: number
  turns: number
  input: string
  output: string
  reasoning: string
  cacheRead: string
  cacheWrite: string
  total: string
  cost: string
  models: string
}

/** `nvidia/minimaxai/minimax-m3.1-flash` → `minimax-m3.1-flash`. */
export function shortModelName(key: string): string {
  return key.split("/").pop() ?? key
}

/** The day's models, busiest first, as `name Nreq` parts. */
export function modelsSegment(bucket: DayBucket, topModels: number): string {
  return [...bucket.models.entries()]
    .sort((left, right) => right[1].requests - left[1].requests || left[0].localeCompare(right[0]))
    .slice(0, topModels)
    .map(([key, model]) => `${shortModelName(key)} ${model.requests}`)
    .join(" · ")
}

/** Expands `{name}` placeholders; unknown names stay untouched. */
export function renderDaily(template: string, values: DailyValues): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = (values as unknown as Record<string, unknown>)[name]
    return typeof value === "string" || typeof value === "number" ? String(value) : match
  })
}

/** Formats a day bucket into the placeholder values, in the bucket's zone. */
export function dailyValues(
  bucket: DayBucket,
  zone?: string,
  now = Date.now(),
  topModels = DEFAULT_DAILY.topModels,
): DailyValues {
  const formatter = new Intl.DateTimeFormat("pt-BR", {
    timeZone: zone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
  const stamp = formatter.formatToParts(new Date(now))
  const part = (type: string) => stamp.find((piece) => piece.type === type)?.value ?? ""
  return {
    date: `${part("day")}/${part("month")}/${part("year")}`,
    time: `${part("hour")}:${part("minute")}`,
    requests: bucket.requests,
    failed: bucket.failedRequests,
    errors: bucket.errors,
    retries: bucket.retries,
    tools: bucket.toolCalls,
    turns: bucket.turns,
    input: formatCount(bucket.tokens.input),
    output: formatCount(bucket.tokens.output),
    reasoning: formatCount(bucket.tokens.reasoning),
    cacheRead: formatCount(bucket.tokens.cacheRead),
    cacheWrite: formatCount(bucket.tokens.cacheWrite),
    total: formatCount(bucket.tokens.input + bucket.tokens.output),
    cost: formatCost(bucket.cost),
    models: modelsSegment(bucket, topModels),
  }
}

/** Composes the message for the phone, clipped to the lock-screen caps. */
export function composeDaily(
  options: DailyOptions,
  bucket: DayBucket,
  now = Date.now(),
): { title: string; body: string } {
  const values = dailyValues(bucket, options.timeZone, now, options.topModels)
  return {
    title: renderDaily(options.title, values).slice(0, TITLE_CAP),
    body: renderDaily(options.body, values).slice(0, BODY_CAP),
  }
}

/** Minutes since midnight in a zone, for the scheduler. */
export function minutesOfDay(at: number, timeZone?: string): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(at))
  const hours = Number(parts.find((piece) => piece.type === "hour")?.value ?? "0")
  const minutes = Number(parts.find((piece) => piece.type === "minute")?.value ?? "0")
  return (hours % 24) * 60 + minutes
}

const WEEKDAY_SHORT = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const

/** 0 = Sunday … 6 = Saturday, in the summary's zone. */
export function weekdayOf(at: number, timeZone?: string): number {
  const name = new Intl.DateTimeFormat("en-US", { timeZone, weekday: "short" }).format(new Date(at)).toLowerCase()
  const index = WEEKDAY_SHORT.indexOf(name as (typeof WEEKDAY_SHORT)[number])
  return index < 0 ? new Date(at).getUTCDay() : index
}

/** The `YYYY-MM-DD` of the week's Monday in the zone — the identity of a week. */
export function weekKeyOf(at: number, timeZone?: string): string {
  const dateKey = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(
    new Date(at),
  )
  const [year, month, day] = dateKey.split("-").map(Number)
  const weekday = weekdayOf(at, timeZone)
  const monday = Date.UTC(year, month - 1, day) - ((weekday + 6) % 7) * 86_400_000
  return new Date(monday).toISOString().slice(0, 10)
}

function dayLabel(date: string): string {
  const [, month, day] = date.split("-")
  return `${day}/${month}`
}

function addModels(entries: Map<string, DayModel>, models: Map<string, DayModel>): void {
  for (const [key, model] of models) {
    const target = entries.get(key) ?? { requests: 0, tokens: { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 }, cost: 0 }
    target.requests += model.requests
    target.tokens = {
      input: target.tokens.input + model.tokens.input,
      output: target.tokens.output + model.tokens.output,
      reasoning: target.tokens.reasoning + model.tokens.reasoning,
      cacheRead: target.tokens.cacheRead + model.tokens.cacheRead,
      cacheWrite: target.tokens.cacheWrite + model.tokens.cacheWrite,
    }
    target.cost += model.cost
    entries.set(key, target)
  }
}

/** Aggregates day buckets: totals and per-model sums across the given days. */
export function weekTotals(buckets: DayBucket[]): {
  requests: number
  tokens: { input: number; output: number; reasoning: number; cacheRead: number; cacheWrite: number }
  cost: number
  models: Map<string, DayModel>
} {
  const models = new Map<string, DayModel>()
  for (const bucket of buckets) addModels(models, bucket.models)
  return {
    requests: buckets.reduce((sum, bucket) => sum + bucket.requests, 0),
    tokens: buckets.reduce(
      (total, bucket) => ({
        input: total.input + bucket.tokens.input,
        output: total.output + bucket.tokens.output,
        reasoning: total.reasoning + bucket.tokens.reasoning,
        cacheRead: total.cacheRead + bucket.tokens.cacheRead,
        cacheWrite: total.cacheWrite + bucket.tokens.cacheWrite,
      }),
      { input: 0, output: 0, reasoning: 0, cacheRead: 0, cacheWrite: 0 },
    ),
    cost: buckets.reduce((sum, bucket) => sum + bucket.cost, 0),
    models,
  }
}

/**
 * The weekly push: a totals line, one line per day with the day's busiest
 * models, and the week's model totals — clipped to the weekly body budget.
 */
export function composeWeekly(options: WeeklyOptions, buckets: DayBucket[], now = Date.now()): { title: string; body: string } {
  if (buckets.length === 0) {
    return { title: renderDaily(options.title, { range: "—" } as never).slice(0, TITLE_CAP), body: "Sem dados de uso." }
  }
  const oldest = buckets[0].date
  const newest = buckets[buckets.length - 1].date
  const range = oldest === newest ? dayLabel(oldest) : `${dayLabel(oldest)}–${dayLabel(newest)}`
  const totals = weekTotals(buckets)
  const lines: string[] = []
  lines.push(
    `Total: ${totals.requests} req · in ${formatCount(totals.tokens.input)} · out ${formatCount(totals.tokens.output)} · rac ${formatCount(totals.tokens.reasoning)} · cache ${formatCount(totals.tokens.cacheRead)} · ${formatCost(totals.cost)}`,
  )
  for (const bucket of buckets) {
    const parts = [
      `${dayLabel(bucket.date)}: ${bucket.requests} req`,
      `in ${formatCount(bucket.tokens.input)}`,
      `out ${formatCount(bucket.tokens.output)}`,
    ]
    const models = [...bucket.models.entries()]
      .sort((left, right) => right[1].requests - left[1].requests)
      .slice(0, options.topModels)
      .map(([key, model]) => `${shortModelName(key)} ${model.requests}`)
    if (models.length > 0) parts.push(models.join(", "))
    lines.push(parts.join(" · "))
  }
  lines.push("Por modelo:")
  for (const [key, model] of [...totals.models.entries()]
    .sort((left, right) => right[1].requests - left[1].requests)
    .slice(0, options.topModels)) {
    lines.push(
      `${shortModelName(key)}: ${model.requests} req · in ${formatCount(model.tokens.input)} · out ${formatCount(model.tokens.output)}`,
    )
  }
  return {
    title: renderDaily(options.title, { range } as never).slice(0, TITLE_CAP),
    body: lines.join("\n").slice(0, options.bodyCap),
  }
}

/** Richer daily text for the chat command: the push line plus per-model tokens. */
export function formatDailyText(options: DailyOptions, bucket: DayBucket, now = Date.now()): string {
  const push = composeDaily(options, bucket, now)
  const lines = [push.title, push.body]
  if (bucket.models.size > 0) {
    lines.push("")
    lines.push("Por modelo:")
    for (const [key, model] of [...bucket.models.entries()].sort(
      (left, right) => right[1].requests - left[1].requests || left[0].localeCompare(right[0]),
    )) {
      lines.push(
        `  ${key} · ${model.requests} req · in ${formatCount(model.tokens.input)} · out ${formatCount(model.tokens.output)} · rac ${formatCount(model.tokens.reasoning)} · cache ${formatCount(model.tokens.cacheRead)} · ${formatCost(model.cost)}`,
      )
    }
  }
  return lines.join("\n")
}

/** Richer weekly text for the chat command: every day with per-model token totals. */
export function formatWeeklyText(options: WeeklyOptions, buckets: DayBucket[], now = Date.now()): string {
  const push = composeWeekly(options, buckets, now)
  const lines = [push.title, push.body]
  const detailed = buckets.filter((bucket) => bucket.models.size > 0)
  if (detailed.length > 0) {
    for (const bucket of detailed) {
      lines.push("")
      lines.push(`${dayLabel(bucket.date)} por modelo:`)
      for (const [key, model] of [...bucket.models.entries()].sort(
        (left, right) => right[1].requests - left[1].requests || left[0].localeCompare(right[0]),
      )) {
        lines.push(
          `  ${key} · ${model.requests} req · in ${formatCount(model.tokens.input)} · out ${formatCount(model.tokens.output)} · rac ${formatCount(model.tokens.reasoning)} · cache ${formatCount(model.tokens.cacheRead)} · ${formatCost(model.cost)}`,
        )
      }
    }
  }
  return lines.join("\n")
}
