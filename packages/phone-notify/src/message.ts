import type { FinishStatus } from "./protocol.js"

/** Lock-screen friendly limits, with the hard caps the relay accepts. */
export type Limits = { title: number; body: number }

export const DEFAULT_LIMITS: Limits = { title: 40, body: 140 }
/** The relay's plaintext budget (~2700 bytes) leaves room for long report bodies. */
export const HARD_LIMITS: Limits = { title: 80, body: 1000 }

/** Words the `{status}` placeholder expands to. */
export const STATUS_WORDS: Record<FinishStatus, string> = {
  succeeded: "concluído",
  failed: "falhou",
  interrupted: "interrompido",
}

export type TemplateContext = {
  /** The session title. */
  session: string
  /** One of {@link STATUS_WORDS}. */
  status: string
  /** How long the run took, human formatted. */
  duration: string
  /** Local clock time, `HH:MM`. */
  time: string
  /** Local date, `DD/MM/YYYY`. */
  date: string
  /** The tool executing right now (progress pushes only). */
  tool?: string
  /** A short hint of the tool's input (progress pushes only). */
  input?: string
}

export type Templates = {
  title: string
  body: Record<FinishStatus, string>
}

export const DEFAULT_TEMPLATES: Templates = {
  title: "{session}",
  body: {
    succeeded: "Turno concluído · {duration}",
    failed: "Turno falhou · {duration}",
    interrupted: "Turno interrompido · {duration}",
  },
}

/** Replaces `{name}` placeholders; unknown names stay untouched. */
export function render(template: string, context: TemplateContext): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = (context as unknown as Record<string, unknown>)[name]
    return typeof value === "string" ? value : match
  })
}

/** Collapses whitespace and shortens to `max` characters at a word boundary. */
export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim()
  if (flat.length <= max) return flat
  const cut = flat.slice(0, Math.max(0, max - 1))
  const space = cut.lastIndexOf(" ")
  const head = space > max * 0.6 ? cut.slice(0, space) : cut
  return `${head.replace(/[\s.,;:!?-]+$/, "")}…`
}

/** Human duration: `45s`, `3m 12s`, `1h 05m`. */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "0s"
  const total = Math.round(ms / 1000)
  if (total < 60) return `${total}s`
  const minutes = Math.floor(total / 60)
  const seconds = total % 60
  if (minutes < 60) return `${minutes}m ${String(seconds).padStart(2, "0")}s`
  const hours = Math.floor(minutes / 60)
  return `${hours}h ${String(minutes % 60).padStart(2, "0")}m`
}

/** Local clock time of a timestamp, `HH:MM`. */
export function localTime(at: number): string {
  const now = new Date(at)
  return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`
}

/** Local date of a timestamp, `DD/MM/YYYY`. */
export function localDate(at: number): string {
  const now = new Date(at)
  const day = String(now.getDate()).padStart(2, "0")
  const month = String(now.getMonth() + 1).padStart(2, "0")
  return `${day}/${month}/${now.getFullYear()}`
}

/**
 * A short, single-line hint of what a tool call is doing, taken from its
 * input: the first meaningful string among the usual argument names, with
 * whitespace collapsed and clipped. Never returns control characters.
 */
export function toolHint(input: unknown, max: number): string {
  const preferred = ["command", "filePath", "path", "file", "description", "query", "pattern", "url", "prompt", "skill", "agent"]
  const seen = new Set<unknown>()
  const walk = (value: unknown): string | undefined => {
    if (value === null || typeof value !== "object" || seen.has(value)) return undefined
    seen.add(value)
    if (Array.isArray(value)) {
      for (const item of value) {
        if (typeof item === "string" && item.trim()) return item
        const found = walk(item)
        if (found) return found
      }
      return undefined
    }
    const record = value as Record<string, unknown>
    for (const key of preferred) {
      const candidate = record[key]
      if (typeof candidate === "string" && candidate.trim()) return candidate
    }
    for (const candidate of Object.values(record)) {
      if (typeof candidate === "string" && candidate.trim()) return candidate
      const found = walk(candidate)
      if (found) return found
    }
    return undefined
  }
  const hint = walk(input)
  if (!hint) return ""
  return clip(hint.replace(/[\p{C}]/gu, " "), max)
}
