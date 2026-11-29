import { Plugin } from "@opencode/plugin"
import { resolveOptions, type ResolvedOptions } from "./options.js"
import { PhoneNotifySend, type PhoneSendResult } from "./notify.js"

const log = (level: "info" | "warn", message: string, details: Record<string, unknown> = {}) => {
  const line = `[opencode.turn-retro] ${message}`
  if (level === "warn") console.warn(line, details)
  else console.info(line, details)
}

/** Directive, cold, no-praise. The analyst sees only the digest, never invents. */
const instructions = (maxItems: number): string =>
  [
    "Você é um analista de retrospectiva de uma sessão de agente de coding (OpenCode).",
    `Aponte no máximo ${maxItems} melhorias ACIONÁVEIS para a PRÓXIMA interação.`,
    "Formato: uma linha por melhoria, começando com IMPACTO (alto|médio|baixo): <ação concreta>.",
    "Foque em:",
    "1. erros cometidos nesta interação e como evitá-los da próxima vez;",
    "2. trabalho repetido ou retrying que uma skill, script ou abordagem diferente evitaria;",
    "3. skills ou ferramentas do harness que deveriam ser criadas ou atualizadas com o que foi aprendido;",
    "4. oportunidades de orquestração (subagentes, paralelismo, perfil de modelo) não aproveitadas.",
    "REGRAS: sem elogios; sem repetir o que já foi dito; sem texto fora das linhas; português do Brasil.",
    "Se não houver melhoria real, responda exatamente: SEM MELHORIAS",
  ].join("\n")

// ---------------------------------------------------------------- digest ----

export type PartLike = { type?: string; text?: string; name?: string; id?: string; state?: { input?: unknown } }
export type MessageLike = {
  type?: string
  text?: string
  content?: unknown
  agent?: string
  tokens?: { output?: number }
}

const textOf = (message: MessageLike): string => {
  if (typeof message.text === "string") return message.text
  const parts = Array.isArray(message.content) ? message.content : []
  return parts
    .map((part) => {
      if (part && typeof part === "object") {
        const p = part as PartLike
        if (p.type === "text" && typeof p.text === "string") return p.text
      }
      return ""
    })
    .filter(Boolean)
    .join(" ")
}

export const toolCalls = (message: MessageLike): PartLike[] => {
  const parts = Array.isArray(message.content) ? message.content : []
  return parts.filter(
    (part): part is PartLike =>
      !!part && typeof part === "object" && (part as PartLike).type === "tool",
  )
}

const inputOf = (part: PartLike): Record<string, unknown> => {
  const input = part.state?.input
  return input && typeof input === "object" ? (input as Record<string, unknown>) : {}
}

const str = (value: unknown): string | undefined =>
  typeof value === "string" && value.trim() ? value.trim() : undefined

/** Compact, bounded digest of the CURRENT turn (via turnSlice) for the analyst. */
const digest = (messages: ReadonlyArray<MessageLike>, maxChars: number): string => {
  const lines: string[] = []
  for (const m of turnSlice(messages)) {
    if (m.type === "user" || m.type === "assistant") {
      const t = textOf(m).trim()
      if (t) lines.push(`${m.type === "user" ? "usuário" : "agente"}: ${t}`)
    }
  }
  let text = lines.slice(-40).join("\n")
  if (text.length > maxChars) text = `...\n${text.slice(-maxChars)}`
  return text
}

// ------------------------------------------------------------ agent usage ---

type SubUse = { agent: string; description: string }
type AgentUse = { agent: string; tools: Map<string, number>; steps: number }

/** Extracts, from this turn's messages, who worked and doing what. */
export const agentUsage = (messages: ReadonlyArray<MessageLike>): {
  agents: AgentUse[]
  subs: SubUse[]
} => {
  const byAgent = new Map<string, AgentUse>()
  const subs: SubUse[] = []
  const seen = new Set<string>()
  for (const m of messages) {
    if (m.type !== "assistant") continue
    const agent = str(m.agent) ?? "principal"
    let entry = byAgent.get(agent)
    if (!entry) {
      entry = { agent, tools: new Map(), steps: 0 }
      byAgent.set(agent, entry)
    }
    entry.steps += 1
    for (const call of toolCalls(m)) {
      const name = str(call.name) ?? "tool"
      const id = str(call.id)
      if (id) {
        if (seen.has(id)) continue // retry duplicate of the same call
        seen.add(id)
      }
      entry.tools.set(name, (entry.tools.get(name) ?? 0) + 1)
      if (name === "subagent") {
        const input = inputOf(call)
        const sub = str(input.agent) ?? "subagente"
        const desc = str(input.description) ?? "sem descrição"
        subs.push({ agent: sub, description: desc })
      }
    }
  }
  return { agents: [...byAgent.values()], subs }
}

const toolsSummary = (tools: Map<string, number>): string =>
  [...tools.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([name, count]) => `${name}×${count}`)
    .join(", ")

/** One-line-per-agent roster of the turn. Empty string when nothing notable. */
export const agentReport = (usage: { agents: AgentUse[]; subs: SubUse[] }): string => {
  const { agents, subs } = usage
  const toolTotal = agents.reduce(
    (sum, a) => sum + [...a.tools.values()].reduce((s, n) => s + n, 0),
    0,
  )
  if (toolTotal === 0 && subs.length === 0) return ""
  const lines: string[] = [`**Turno — agentes: ${agents.length + (subs.length ? 1 : 0)}**`]
  for (const a of agents) {
    const tools = toolsSummary(a.tools)
    lines.push(`• \`${a.agent}\` — ${tools || "sem ferramentas"}`)
  }
  if (subs.length) {
    const grouped = new Map<string, string[]>()
    for (const s of subs) {
      const list = grouped.get(s.agent) ?? []
      list.push(s.description)
      grouped.set(s.agent, list)
    }
    for (const [agent, descs] of grouped) {
      const total = descs.length
      const shown = descs.slice(0, 3).map((d) => `"${d}"`).join(", ")
      lines.push(`• subagente \`${agent}\` ×${total} — ${shown}${total > 3 ? ", …" : ""}`)
    }
  }
  return lines.join("\n")
}

/** Messages belonging to the current turn. The turn starts after the last
 * boundary marker: a user message or an "idle" marker (the server emits one
 * when a turn ends). Falls back to the last few messages. */
export const turnSlice = (messages: ReadonlyArray<MessageLike>): ReadonlyArray<MessageLike> => {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const type = messages[i]?.type
    if (type === "user" || type === "idle") return messages.slice(i + 1)
  }
  return messages.slice(-12)
}

export default Plugin.define({
  id: "opencode.turn-retro",
  async setup(ctx) {
    const options: ResolvedOptions = resolveOptions(ctx.options)
    if (!options.enabled) {
      log("info", "disabled by configuration")
      return
    }

    // The server loads every plugin more than once on startup (observed: all
    // packages appear 2-3x in the load log). Each load would create its own
    // event subscription and post twice. The loads share one process (one
    // globalThis), so the first instance claims the slot and the rest no-op.
    const CLAIM = "__opencode_turn_retro_claimed__"
    if ((globalThis as Record<string, unknown>)[CLAIM]) {
      log("info", "duplicate load detected — skipping second subscription")
      return
    }
    ;(globalThis as Record<string, unknown>)[CLAIM] = true
    log("info", "setup: claim taken")

    const controller = new AbortController()
    const inflight = new Set<string>()

    // Mirror to the phone: iOS renders only the chat (user+assistant), so the
    // synthetic posts are invisible there. The push carries the same content.
    const push = async (title: string, body: string): Promise<void> => {
      if (!options.push) return
      try {
        const client = ctx.rpc(PhoneNotifySend)
        const result = (await client.send({ title, body: body.slice(0, 900) })) as PhoneSendResult
        if (!result?.sent) log("warn", "push not delivered", { targets: result?.targets })
      } catch (cause) {
        log("warn", `push failed: ${cause instanceof Error ? cause.message : String(cause)}`)
      }
    }

    const lastRunAt = async (sessionID: string): Promise<number> => {
      const stored = (await ctx.storage.get(`last-retro:${sessionID}`).catch(() => undefined)) as
        | { at?: number }
        | undefined
      return stored?.at ?? 0
    }

    const markRun = async (sessionID: string): Promise<void> => {
      await ctx.storage.set(`last-retro:${sessionID}`, { at: Date.now() }).catch(() => undefined)
    }

    /** Skips the post when the identical text is already the last synthetic
     * message. Guards against double-posted events (e.g. a plugin loaded
     * twice by the server on startup). */
    const alreadyPosted = async (
      sessionID: string,
      text: string,
    ): Promise<boolean> => {
      try {
        const messages = (await ctx.session
          .context({ sessionID }, { signal: controller.signal })
          .catch(() => undefined)) as ReadonlyArray<MessageLike> | undefined
        if (!messages || messages.length === 0) return false
        for (let i = messages.length - 1; i >= 0; i -= 1) {
          const m = messages[i]
          if (m?.type === "synthetic") {
            return typeof m.text === "string" && m.text.trim() === text.trim()
          }
        }
        return false
      } catch {
        return false
      }
    }

    /** Cheap, instant bookkeeping: who worked this turn, doing what. */
    const reportAgents = async (sessionID: string): Promise<void> => {
      if (!options.agentReport) return
      try {
        const messages = (await ctx.session
          .context({ sessionID }, { signal: controller.signal })
          .catch(() => undefined)) as ReadonlyArray<MessageLike> | undefined
        if (!messages) return
        const usage = agentUsage(turnSlice(messages))
        const text = agentReport(usage)
        if (!text) return
        if (await alreadyPosted(sessionID, text)) return
        await ctx.session.synthetic({
          sessionID,
          text,
          description: "Agentes do turno",
        })
        void push("Agentes do turno", text.replace(/\*\*/g, "").slice(0, 900))
      } catch (cause) {
        log("warn", `agent report failed: ${cause instanceof Error ? cause.message : String(cause)}`, {
          sessionID,
        })
      }
    }

    /** Runs the analysis in the BACKGROUND: never blocks the chat. */
    const runRetro = async (sessionID: string, force: boolean): Promise<void> => {
      if (inflight.has(sessionID)) return
      inflight.add(sessionID)
      try {
        if (!force) {
          const last = await lastRunAt(sessionID)
          if (Date.now() - last < options.cooldownMs) return
        }
        const session = (await ctx.session
          .get({ sessionID }, { signal: controller.signal })
          .catch(() => undefined)) as { parentID?: string } | undefined
        if (!session || session.parentID) return // subagents já têm dono; retro só do topo

        const messages = (await ctx.session
          .context({ sessionID }, { signal: controller.signal })
          .catch(() => undefined)) as ReadonlyArray<MessageLike> | undefined
        if (!messages || messages.length < options.minMessages) return

        const body = digest(messages, options.maxDigestChars)
        if (body.length < 40) return

        const result = await ctx.generate.text({
          prompt: `${instructions(options.maxItems)}\n\n--- INTERAÇÃO ---\n${body}`,
          model: options.model,
        })
        const text = result?.text?.trim()
        let payload: string
        const items = (!text || text === "SEM MELHORIAS") ? 0 : text.split("\n").filter((l) => l.trim()).length
        if (!text || text === "SEM MELHORIAS") {
          // Informa tambem quando nao ha melhoria: silencio seria ambiguo.
          payload = "**Retro do turno (análise em background): sem melhorias — turno limpo.**"
        } else {
          payload = `**Retro do turno (análise em background): ${items} melhoria(s)**\n${text}`
        }
        if (await alreadyPosted(sessionID, payload)) return
        await ctx.session.synthetic({
          sessionID,
          text: payload,
          description: "Retro de melhoria",
        })
        void push(`Retro do turno (${items} melhoria(s))`, payload.replace(/\*\*/g, "").slice(0, 900))
        await markRun(sessionID)
        log("info", "retro posted", { sessionID, items: text.split("\n").length })
      } catch (cause) {
        log("warn", `retro failed: ${cause instanceof Error ? cause.message : String(cause)}`, {
          sessionID,
        })
      } finally {
        inflight.delete(sessionID)
      }
    }

    // ---- hook: fim de cada turno ------------------------------------------
    const events = ctx.event.subscribe({
      types: ["session.execution.succeeded"],
      signal: controller.signal,
    })
    log("info", "setup: events subscribed")

    // ---- comando manual: /retro -------------------------------------------
    await ctx.command.transform((editor) => {
      editor.add({
        name: "retro",
        description: "Analisa a sessão atual e sugere melhorias (retro em background)",
        execute: async (input: { sessionID: string }) => {
          void runRetro(input.sessionID, true).catch(() => undefined)
        },
      })
    })

    log("info", "setup: complete — blocking on the event stream")

    // The plugin host tears the event stream down when setup RETURNS (matches
    // opencode-model-usage, which never returns: it blocks on the for-await).
    // Blocking here is what keeps the subscription alive; the abort signal
    // (fires on unload) ends the stream and lets setup finish.
    try {
      for await (const event of events) {
        if (event.type !== "session.execution.succeeded") continue
        const sessionID = (event.data as { sessionID?: string }).sessionID
        if (!sessionID) continue
        void reportAgents(sessionID).catch(() => undefined)
        void runRetro(sessionID, false).catch(() => undefined)
      }
    } catch (cause) {
      log("warn", `event loop ended: ${cause instanceof Error ? cause.message : String(cause)}`)
    }
  },
})