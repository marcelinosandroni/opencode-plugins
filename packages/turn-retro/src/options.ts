/** Option parsing for the turn-retro plugin. Defensive: unknown/missing fields
 * fall back to the defaults, so a partial config never disables the plugin. */

export type ResolvedOptions = {
  enabled: boolean
  /** Post an agent roster (who worked, doing what) at the end of every turn. */
  agentReport: boolean
  /** Mirror reports to the phone via the phone-notify RPC (iOS shows only the chat). */
  push: boolean
  /** Minimum time between retrospectives for the same session. */
  cooldownMs: number
  /** Skip sessions with fewer than this many messages (avoids noise on pings). */
  minMessages: number
  /** Maximum improvement lines requested from the analyst. */
  maxItems: number
  /** Cap on the interaction digest fed to the analyst. */
  maxDigestChars: number
  /** Model used for the background analysis. Undefined = session default. */
  model: { id: string; providerID: string } | undefined
}

const DEFAULTS: ResolvedOptions = {
  enabled: true,
  agentReport: true,
  push: true,
  cooldownMs: 120_000,
  minMessages: 3,
  maxItems: 5,
  maxDigestChars: 6000,
  model: undefined,
}

const bool = (raw: unknown, fallback: boolean): boolean =>
  typeof raw === "boolean" ? raw : fallback

const int = (raw: unknown, fallback: number, min: number, max: number): number => {
  const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : NaN
  if (!Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}

export function resolveOptions(raw: unknown): ResolvedOptions {
  const value = (raw ?? {}) as Record<string, unknown>
  const modelRaw = value.model as { id?: unknown; providerID?: unknown } | undefined
  const model =
    modelRaw && typeof modelRaw.id === "string" && typeof modelRaw.providerID === "string"
      ? { id: modelRaw.id, providerID: modelRaw.providerID }
      : undefined
  return {
    enabled: bool(value.enabled, DEFAULTS.enabled),
    agentReport: bool(value.agentReport, DEFAULTS.agentReport),
    push: bool(value.push, DEFAULTS.push),
    cooldownMs: int(value.cooldownMs, DEFAULTS.cooldownMs, 0, 3_600_000),
    minMessages: int(value.minMessages, DEFAULTS.minMessages, 1, 100),
    maxItems: int(value.maxItems, DEFAULTS.maxItems, 1, 20),
    maxDigestChars: int(value.maxDigestChars, DEFAULTS.maxDigestChars, 500, 60_000),
    model,
  }
}