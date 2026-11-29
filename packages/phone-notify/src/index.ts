/**
 * Phone notifications for OpenCode, rewritten from scratch.
 *
 * What it does:
 * - pushes a notification when a session's run (execution) ends — by default
 *   for every run of a session that has a phone, not only runs prompted from
 *   the phone (`notifyMode: "all" | "phone"`);
 * - exposes the `notify_phone` tool so an agent can send a custom alert, which
 *   replaces that run's automatic one;
 * - exposes the `mobile-notifications` RPC the OpenCode iOS app pairs against,
 *   plus a `send` method other plugins can use (the daily usage summary of
 *   `opencode-model-usage` travels through it).
 *
 * The message text comes from configurable templates (`title`, `body.*`) with
 * `{session}`, `{status}`, `{duration}`, `{time}` and `{date}` placeholders.
 * Model-written summaries are optional (`generate: true`); the default is
 * template only, so a notification never costs a model call.
 *
 * The alert text never contains the error itself: its text can carry paths,
 * URLs or secrets. Failure alerts say that the run failed, nothing more.
 */
import { Plugin } from "@opencode/plugin"
import {
  buildPayload,
  callbackUrl,
  DEFAULT_RELAY_ORIGINS,
  deliver,
  DEVICE_REF_PATTERN,
  deriveSharedKey,
  generateServerKey,
  pairingKey,
  seal,
  type FinishStatus,
  type PushPayload,
} from "./protocol.js"
import {
  clip,
  DEFAULT_LIMITS,
  DEFAULT_TEMPLATES,
  formatDuration,
  HARD_LIMITS,
  localDate,
  localTime,
  render,
  STATUS_WORDS,
  toolHint,
  type Templates,
} from "./message.js"
import { PhoneNotify } from "./contract.js"

const warn = (message: string) => console.warn(`[opencode.phone-notify] ${message}`)

type ProgressOptions = {
  enabled: boolean
  /** Shows a snippet of the tool's input, not just its name. */
  includeInput: boolean
  /** Minimum spacing between progress pushes of the same session. */
  minIntervalMs: number
  /** Cap per run, so a long turn cannot buzz the phone all afternoon. */
  maxPerTurn: number
  /** How many characters of the input hint survive. */
  inputLimit: number
  body: string
  /** Also posts the progress line into the session chat, where the app shows "working". */
  toChat: boolean
  /** Also pushes the progress line to the phone's lock screen. */
  toPhone: boolean
}

type Options = {
  enabled: boolean
  /** `all`: every run of a session with a phone; `phone`: only runs the phone prompted. */
  notifyMode: "all" | "phone"
  templates: Templates
  generate: boolean
  generateTimeoutMs: number
  tool: boolean
  relayOrigins: Set<string>
  allowHTTP: boolean
  limits: { title: number; body: number }
  /** How long a session keeps the callback the phone last prompted with. */
  phoneTtlMs: number
  /** Cap on stored pairings, so a shared server cannot accumulate them forever. */
  maxPairings: number
  progress: ProgressOptions
}

const DEFAULTS = {
  phoneTtlMs: 30 * 24 * 60 * 60_000,
  maxPairings: 256,
  generateTimeoutMs: 30_000,
  progress: {
    minIntervalMs: 45_000,
    maxPerTurn: 8,
    inputLimit: 48,
    body: "{tool}: {input}",
  },
}

const bounded = (value: unknown, fallback: number, max: number) =>
  typeof value === "number" && Number.isFinite(value) ? Math.max(1, Math.min(max, Math.floor(value))) : fallback

function resolveProgress(raw: unknown): ProgressOptions {
  const value = (raw ?? {}) as Record<string, unknown>
  return {
    enabled: value.enabled !== false,
    includeInput: value.includeInput !== false,
    minIntervalMs:
      typeof value.minIntervalMs === "number" && value.minIntervalMs >= 0 ? value.minIntervalMs : DEFAULTS.progress.minIntervalMs,
    maxPerTurn: bounded(value.maxPerTurn, DEFAULTS.progress.maxPerTurn, 100),
    inputLimit: bounded(value.inputLimit, DEFAULTS.progress.inputLimit, 200),
    body: typeof value.body === "string" && value.body.trim() ? value.body : "{tool}: {input}",
    toChat: value.toChat !== false,
    toPhone: value.toPhone !== false,
  }
}

function resolveOptions(raw: unknown): Options {
  const value = (raw ?? {}) as Record<string, unknown>
  const body = (value.body ?? {}) as Record<string, unknown>
  const templates: Templates = {
    title: typeof value.title === "string" && value.title.trim() ? value.title : DEFAULT_TEMPLATES.title,
    body: {
      succeeded: typeof body.succeeded === "string" ? body.succeeded : DEFAULT_TEMPLATES.body.succeeded,
      failed: typeof body.failed === "string" ? body.failed : DEFAULT_TEMPLATES.body.failed,
      interrupted: typeof body.interrupted === "string" ? body.interrupted : DEFAULT_TEMPLATES.body.interrupted,
    },
  }
  const relayOrigins = new Set(
    (Array.isArray(value.relayOrigins) ? value.relayOrigins : DEFAULT_RELAY_ORIGINS).flatMap((origin: unknown) => {
      if (typeof origin !== "string") return []
      try {
        return [new URL(origin).origin]
      } catch {
        return []
      }
    }),
  )
  return {
    enabled: value.enabled !== false,
    notifyMode: value.notifyMode === "phone" ? "phone" : "all",
    templates,
    generate: value.generate === true,
    generateTimeoutMs: bounded(value.generateTimeoutMs, DEFAULTS.generateTimeoutMs, 120_000),
    tool: value.tool !== false,
    relayOrigins,
    allowHTTP: value.allowHTTP === true,
    limits: {
      title: bounded(value.titleLimit, DEFAULT_LIMITS.title, HARD_LIMITS.title),
      body: bounded(value.bodyLimit, DEFAULT_LIMITS.body, HARD_LIMITS.body),
    },
    phoneTtlMs:
      typeof value.phoneTtlDays === "number" && value.phoneTtlDays > 0
        ? value.phoneTtlDays * 24 * 60 * 60_000
        : DEFAULTS.phoneTtlMs,
    maxPairings: bounded(value.maxPairings, DEFAULTS.maxPairings, 4096),
    progress: resolveProgress(value.progress),
  }
}

type PhoneRecord = { url: string; savedAt: number; owner?: string }
type PendingRecord = { url: string; inboxID: string }
type PairingRecord = {
  ref: string
  publicKey: string
  serverKey: string
  key: string
  createdAt: number
}

type SessionLike = {
  id?: string
  parentID?: string
  title?: string
  metadata?: Record<string, unknown>
  location?: { directory: string }
} | undefined

type PluginStorage = {
  get: (key: string) => Promise<unknown>
  set: (key: string, value: unknown) => Promise<void>
  remove: (key: string) => Promise<void>
  scan: (options: { prefix: string; after?: string; limit?: number }) => Promise<{
    entries: { key: string; value: unknown }[]
    next?: string
  }>
}

type SessionAccess = {
  get: (sessionID: string) => Promise<SessionLike>
  list: () => Promise<SessionLike[]>
  generate: (sessionID: string, prompt: string, signal: AbortSignal) => Promise<string | undefined>
}

const isPairing = (value: unknown): value is PairingRecord =>
  !!value &&
  typeof value === "object" &&
  typeof (value as PairingRecord).ref === "string" &&
  typeof (value as PairingRecord).publicKey === "string" &&
  typeof (value as PairingRecord).serverKey === "string" &&
  typeof (value as PairingRecord).key === "string" &&
  typeof (value as PairingRecord).createdAt === "number"

/**
 * State every copy of this plugin in the process shares. A reload or update
 * can leave an earlier copy subscribed beside the new one, and both see every
 * event: without one claim per event, both would push for the same run.
 */
type SharedState = { claims: Map<string, number>; messaged: Set<string> }
const shared: SharedState = ((globalThis as { __opencodePhoneNotify?: SharedState }).__opencodePhoneNotify ??= {
  claims: new Map(),
  messaged: new Set(),
})

/** True for the first caller per key; synchronous, so no other copy interleaves. */
function claim(key: string): boolean {
  const now = Date.now()
  for (const [old, at] of shared.claims) if (now - at > 10 * 60_000) shared.claims.delete(old)
  if (shared.claims.has(key)) return false
  shared.claims.set(key, now)
  return true
}

function notificationMetadata(metadata: Record<string, unknown> | undefined): Record<string, unknown> | undefined {
  const notification = metadata?.notification
  if (!notification || typeof notification !== "object" || Array.isArray(notification)) return undefined
  return notification as Record<string, unknown>
}

export default Plugin.define({
  id: "opencode-phone-notify",
  async setup(ctx) {
    const options = resolveOptions(ctx.options)
    if (!options.enabled) {
      warn("disabled by configuration")
      return
    }

    const controller = new AbortController()
    const storage = ctx.storage as unknown as PluginStorage
    const startedAt = new Map<string, number>()
    /** Tool call id → the session and tool name, from `tool.input.started`. */
    const callNames = new Map<string, { sessionID: string; name: string }>()
    const lastProgressAt = new Map<string, number>()
    const progressCount = new Map<string, number>()

    const getSession = (sessionID: string): Promise<SessionLike> =>
      (ctx.session.get({ sessionID }, { signal: controller.signal }) as Promise<SessionLike>).catch(() => undefined)

    const sessions: SessionAccess = {
      get: getSession,
      list: async () => (await ctx.session.list().catch(() => ({ data: [] }))).data as SessionLike[],
      generate: async (sessionID, prompt, signal) => {
        const reply = await ctx.session.generate({ sessionID, prompt }, { signal })
        return reply?.text
      },
    }

    const owns = (session: SessionLike) => session !== undefined && session.location?.directory === ctx.location.directory

    const accept = (value: unknown) => callbackUrl(value, options.relayOrigins, options.allowHTTP)

    // ---- durable state ----------------------------------------------------

    const get = async <T>(key: string): Promise<T | undefined> =>
      (await storage.get(key).catch(() => undefined)) as T | undefined

    const save = async (key: string, value: unknown): Promise<void> => {
      await storage.set(key, value).catch(() => warn(`could not persist "${key.split(":")[0]}" state`))
    }

    const drop = async (key: string): Promise<void> => {
      await storage.remove(key).catch(() => undefined)
    }

    /** The session's phone callback, or `undefined` once it is stale or no longer allowed. */
    const storedPhone = async (sessionID: string): Promise<string | undefined> => {
      const key = `phone:${sessionID}`
      const record = await get<PhoneRecord>(key)
      if (!record) return undefined
      const url = accept(record.url)
      if (!url || Date.now() - (record.savedAt ?? 0) > options.phoneTtlMs) {
        await drop(key)
        return undefined
      }
      return url
    }

    /** The Always Notify callback of a root session, when its switch is on. */
    const alwaysPhone = (session: SessionLike): string | undefined => {
      if (!session || session.parentID) return undefined
      const notification = notificationMetadata(session.metadata)
      return notification?.always === true ? accept(notification.callbackURL) : undefined
    }

    /** The phone for a session, walking up to the parent session a subagent runs under. */
    const phoneFor = async (sessionID: string): Promise<{ url: string; sessionID: string } | undefined> => {
      let current: string | undefined = sessionID
      for (let depth = 0; current && depth < 8; depth += 1) {
        const url = (await storedPhone(current)) ?? alwaysPhone(await sessions.get(current))
        if (url) return { url, sessionID: current }
        const session = await sessions.get(current)
        current = session?.parentID
      }
      return undefined
    }

    /** The most recently seen phone on this server — the target of a summary push. */
    const latestPhone = async (): Promise<{ url: string; sessionID?: string } | undefined> => {
      const record = await get<PhoneRecord>("latest-phone")
      if (!record) return undefined
      const url = accept(record.url)
      if (!url || Date.now() - (record.savedAt ?? 0) > options.phoneTtlMs) return undefined
      return { url, sessionID: record.owner }
    }

    /** The relay answered 410 (the token is gone): forget the entries that hold that URL. */
    const forget = async (sessionID: string, url: string): Promise<void> => {
      for (const key of [`pending:${sessionID}`, `phone:${sessionID}`]) {
        const record = await get<PhoneRecord & PendingRecord>(key)
        if (record?.url === url) await drop(key)
      }
    }

    // ---- pairing ----------------------------------------------------------

    const countPairings = async (): Promise<number> => {
      let count = 0
      let after: string | undefined
      do {
        const page = await storage.scan({ prefix: "pairing:", after, limit: 100 })
        count += page.entries.length
        after = page.next
      } while (after)
      return count
    }

    const pairDevice = async (input: unknown): Promise<{ publicKey: string }> => {
      if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("invalid pairing input")
      const { callbackURL, ref, publicKey } = input as Record<string, unknown>
      if (typeof ref !== "string" || !DEVICE_REF_PATTERN.test(ref)) throw new Error("invalid device reference")
      if (typeof publicKey !== "string") throw new Error("invalid phone public key")
      const url = accept(callbackURL)
      if (!url || !url.startsWith("https:") || new URL(url).pathname.split("/")[1] !== "v2") {
        throw new Error("pairing requires an https v2 relay callback")
      }
      const key = await pairingKey(url)
      const existing = await get<PairingRecord>(key)
      if (isPairing(existing) && Date.now() - existing.createdAt < options.phoneTtlMs) {
        if (existing.ref !== ref || existing.publicKey !== publicKey) throw new Error("pairing conflict")
        return { publicKey: existing.serverKey }
      }
      if ((await countPairings()) >= options.maxPairings) throw new Error("pairing capacity reached")

      const server = await generateServerKey()
      const row: PairingRecord = {
        ref,
        publicKey,
        serverKey: server.publicKey,
        key: await deriveSharedKey(server.privateKey, publicKey, ref),
        createdAt: Date.now(),
      }
      await save(key, row)
      return { publicKey: server.publicKey }
    }

    /** Builds the encrypted box for a payload, or `{}` when no pairing is stored. */
    const boxFor = async (url: string, payload: PushPayload): Promise<string> => {
      try {
        const row = await get<PairingRecord>(await pairingKey(url))
        if (!isPairing(row) || Date.now() - row.createdAt >= options.phoneTtlMs) return "{}"
        return JSON.stringify({ box: await seal(row.key, row.ref, payload) })
      } catch {
        // A sealing failure must never fall back to sending session content.
        return "{}"
      }
    }

    const push = async (url: string, payload: PushPayload) => {
      return deliver(url, await boxFor(url, payload), controller.signal)
    }

    // ---- message composition ----------------------------------------------

    const generateSummary = async (sessionID: string, status: FinishStatus): Promise<{ title: string; body: string } | undefined> => {
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(options.generateTimeoutMs)])
      const describes: Record<FinishStatus, string> = {
        succeeded: "terminou o trabalho",
        failed: "parou por um erro",
        interrupted: "foi interrompido antes de terminar",
      }
      const prompt = [
        "O usuário está longe do computador. O agente desta conversa acabou de",
        `${describes[status]}.`,
        "Escreva a notificação de push que ele verá na tela bloqueada.",
        "",
        "Responda apenas com um objeto JSON, sem cercas de código:",
        '{"title": "...", "body": "..."}',
        "",
        `- title: no máximo ${options.limits.title} caracteres, nomeando a tarefa ou o resultado.`,
        `- body: no máximo ${options.limits.body} caracteres, dizendo o que aconteceu e o que fazer em seguida.`,
        "- Texto simples, sem markdown, sem emoji, sem caminhos de arquivo, URLs ou segredos.",
        "- Não chame ferramentas e não execute ações.",
      ].join("\n")
      const text = await sessions.generate(sessionID, prompt, signal)
      if (!text) return undefined
      const start = text.indexOf("{")
      const end = text.lastIndexOf("}")
      if (start < 0 || end <= start) return undefined
      let parsed: unknown
      try {
        parsed = JSON.parse(text.slice(start, end + 1))
      } catch {
        return undefined
      }
      const { title, body } = (parsed ?? {}) as Record<string, unknown>
      if (typeof title !== "string" || typeof body !== "string") return undefined
      const clean = { title: clip(title, options.limits.title), body: clip(body, options.limits.body) }
      return clean.title && clean.body ? clean : undefined
    }

    const compose = async (
      sessionID: string,
      session: SessionLike,
      status: FinishStatus,
    ): Promise<{ title: string; body: string }> => {
      if (options.generate) {
        const generated = await generateSummary(sessionID, status)
        if (generated) return generated
      }
      const started = startedAt.get(sessionID)
      const at = Date.now()
      const values = {
        session: clip(session?.title ?? "OpenCode", options.limits.title),
        status: STATUS_WORDS[status],
        duration: started !== undefined ? formatDuration(Math.max(0, at - started)) : "",
        time: localTime(at),
        date: localDate(at),
      }
      return {
        title: render(options.templates.title, values),
        body: render(options.templates.body[status], values),
      }
    }

    // ---- the run finished -------------------------------------------------

    const finish = async (eventID: string, sessionID: string, status: FinishStatus): Promise<void> => {
      try {
        if (!claim(`finish:${eventID}`)) return
        const session = await sessions.get(sessionID)
        if (!session || !owns(session) || session.parentID) return
        startedAt.delete(sessionID)

        const pending = await get<PendingRecord>(`pending:${sessionID}`)
        await drop(`pending:${sessionID}`)
        const pendingUrl = pending ? accept(pending.url) : undefined
        const url =
          pendingUrl ?? (options.notifyMode === "all" ? (await storedPhone(sessionID)) ?? alwaysPhone(session) : undefined)
        if (!url) return
        // The tool already told the phone about this run.
        if (shared.messaged.delete(sessionID)) return

        const message = await compose(sessionID, session, status)
        const payload = buildPayload({ ...message, sessionID, status })
        const result = await push(url, payload)
        if (result.status === 410) await forget(sessionID, url)
      } catch (cause) {
        warn(`could not notify the end of ${sessionID}: ${cause instanceof Error ? cause.message : String(cause)}`)
      }
    }

    // ---- surfaces ---------------------------------------------------------

    await ctx.rpc.register(PhoneNotify, {
      pair: async (input, handler) => {
        try {
          return await pairDevice(input)
        } catch {
          return handler.error("pairing_failed", "Could not pair the phone", {})
        }
      },
      send: async (rawInput, handler) => {
        const input = (rawInput ?? {}) as { title?: unknown; body?: unknown; sessionID?: unknown }
        const title = clip(typeof input.title === "string" ? input.title : "", HARD_LIMITS.title)
        const body = clip(typeof input.body === "string" ? input.body : "", HARD_LIMITS.body)
        if (!title || !body) {
          throw handler.error("invalid_payload", "The title and the body must not be empty", { reason: "empty" })
        }
        const targets: { url: string; sessionID?: string }[] = []
        if (typeof input.sessionID === "string" && input.sessionID) {
          const phone = await phoneFor(input.sessionID)
          if (phone) targets.push(phone)
        } else {
          const latest = await latestPhone()
          if (latest) targets.push(latest)
        }
        let sent = 0
        let encrypted = false
        for (const target of targets) {
          if (!target.url || !target.sessionID) continue
          const payload = buildPayload({ title, body, sessionID: target.sessionID, status: "succeeded" })
          const result = await push(target.url, payload)
          if (result.sent) sent += 1
          encrypted = encrypted || result.encrypted
          if (result.status === 410) await forget(target.sessionID, target.url)
        }
        return { sent: sent > 0, encrypted, targets: sent }
      },
    }).catch(() => warn("could not register the mobile-notifications RPC; notifications will be generic only"))

    if (options.tool) {
      await ctx.tool
        .transform((tools) => {
          tools.add({
            name: "notify_phone",
            options: { codemode: false },
            description:
              "Send a push notification to the user's phone with a custom title and body. " +
              "Use it when the user asked to be told about something, or for news they'd want while away. " +
              "Requires this session or a parent to have a paired phone. A successful alert replaces this run's automatic completion alert.",
            input: {
              type: "object",
              properties: {
                title: { type: "string", description: "A few words, at most 80 characters." },
                body: { type: "string", description: "What happened or what to do next, at most 300 characters." },
              },
              required: ["title", "body"],
              additionalProperties: false,
            },
            execute: async (raw: unknown, toolContext) => {
              const input = (raw ?? {}) as Record<string, unknown>
              const title = clip(typeof input.title === "string" ? input.title : "", HARD_LIMITS.title)
              const body = clip(typeof input.body === "string" ? input.body : "", HARD_LIMITS.body)
              if (!title || !body) return { content: "Not sent: the title and the body must not be empty." }
              const phone = await phoneFor(toolContext.sessionID)
              if (!phone) {
                return {
                  content:
                    "Not sent: no phone to notify. Pushes reach a phone only for sessions that started from the phone app with notifications on.",
                }
              }
              const payload = buildPayload({ title, body, sessionID: phone.sessionID, status: "succeeded" })
              const result = await push(phone.url, payload)
              if (result.status === 410) await forget(phone.sessionID, phone.url)
              if (!result.sent) return { content: "Not sent: the notification relay did not accept it." }
              shared.messaged.add(phone.sessionID)
              return {
                content: result.encrypted
                  ? "Encrypted notification sent."
                  : "A generic alert was sent; the phone is not paired, so the title and body were not delivered.",
              }
            },
          })
        })
        .catch(() => warn("could not register the notify_phone tool"))
    }

    // ---- progress pushes --------------------------------------------------

    /** One announcement mid-run: a lock-screen push and/or a line in the chat. */
    const pushProgress = async (sessionID: string, tool: string, input: unknown): Promise<void> => {
      const now = Date.now()
      const last = lastProgressAt.get(sessionID) ?? 0
      if (now - last < options.progress.minIntervalMs) return
      const count = progressCount.get(sessionID) ?? 0
      if (count >= options.progress.maxPerTurn) return
      const hint = options.progress.includeInput ? toolHint(input, options.progress.inputLimit) : ""
      const body = render(options.progress.body, {
        session: "",
        status: "",
        duration: "",
        time: "",
        date: "",
        tool,
        input: hint,
      }).trim()
      if (!body) return

      let announced = false
      if (options.progress.toChat) {
        await ctx.session
          .synthetic({ sessionID, text: body, description: "ferramenta" })
          .then(() => {
            announced = true
          })
          .catch(() => undefined)
      }
      if (options.progress.toPhone) {
        const phone = await phoneFor(sessionID)
        if (phone) {
          const session = await sessions.get(sessionID)
          const payload = buildPayload({
            title: clip(session?.title ?? "OpenCode", HARD_LIMITS.title),
            body,
            sessionID: phone.sessionID,
            status: "succeeded",
          })
          const result = await push(phone.url, payload)
          if (result.status === 410) await forget(phone.sessionID, phone.url)
          if (result.sent) announced = true
        }
      }
      if (announced) {
        lastProgressAt.set(sessionID, now)
        progressCount.set(sessionID, count + 1)
      }
    }

    // ---- event loop -------------------------------------------------------

    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({ signal: controller.signal })) {
          if (controller.signal.aborted) break
          switch (event.type) {
            case "session.execution.started": {
              if (startedAt.size > 500) startedAt.clear()
              startedAt.set(event.data.sessionID, event.created)
              progressCount.delete(event.data.sessionID)
              break
            }
            case "session.tool.input.started": {
              callNames.set(event.data.id, { sessionID: event.data.sessionID, name: event.data.name })
              if (callNames.size > 500) {
                for (const [key] of callNames) {
                  callNames.delete(key)
                  if (callNames.size <= 250) break
                }
              }
              break
            }
            case "session.tool.called": {
              if (!options.progress.enabled) break
              const call = callNames.get(event.data.id)
              const session = await sessions.get(event.data.sessionID)
              // Subagents inherit the phone binding: their tools would double-buzz parallel work.
              if (!call || !session || session.parentID) break
              void pushProgress(event.data.sessionID, call.name, event.data.input).catch(() => undefined)
              break
            }
            case "session.inbox.enqueued": {
              if (event.data.item.type !== "user") break
              const url = accept(notificationMetadata(event.data.item.payload?.metadata)?.callbackURL)
              if (!url) break
              const session = await sessions.get(event.data.sessionID)
              if (!owns(session)) break
              const record: PhoneRecord = { url, savedAt: Date.now(), owner: event.data.sessionID }
              await save(`pending:${event.data.sessionID}`, { url, inboxID: event.data.inboxID })
              await save(`phone:${event.data.sessionID}`, record)
              await save("latest-phone", record)
              break
            }
            case "session.inbox.cancelled": {
              const key = `pending:${event.data.sessionID}`
              const pending = await get<PendingRecord>(key)
              if (pending?.inboxID === event.data.inboxID) await drop(key)
              break
            }
            case "session.execution.succeeded":
              void finish(event.id, event.data.sessionID, "succeeded")
              break
            case "session.execution.failed":
              void finish(event.id, event.data.sessionID, "failed")
              break
            case "session.execution.interrupted":
              // A shutdown keeps the run claimed for the restart; the in-memory start time cannot survive it anyway.
              if (event.data.reason !== "shutdown") void finish(event.id, event.data.sessionID, "interrupted")
              break
          }
        }
      } catch (cause) {
        if (!controller.signal.aborted) warn(`event stream ended: ${cause instanceof Error ? cause.message : String(cause)}`)
      }
    })()

    // Sessions with Always Notify on already carry their callback in the
    // session metadata: bind them at startup so restarts keep notifying.
    void (async () => {
      try {
        for (const session of await sessions.list()) {
          if (!session) continue
          const url = alwaysPhone(session)
          if (!url || !owns(session) || !session.id) continue
          if (!claim(`bootstrap:${session.id}`)) break
          await save(`phone:${session.id}`, { url, savedAt: Date.now(), owner: session.id })
        }
      } catch {
        // Best effort: the next prompt from the phone binds the session anyway.
      }
    })()

    return () => controller.abort()
  },
})
