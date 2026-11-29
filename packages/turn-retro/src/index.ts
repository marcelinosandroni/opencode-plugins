import { Plugin } from "@opencode/plugin"
import { resolveOptions, type ResolvedOptions } from "./options.js"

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

type MessageLike = {
  type?: string
  text?: string
  content?: unknown
  tokens?: { output?: number }
}

const textOf = (message: MessageLike): string => {
  if (typeof message.text === "string") return message.text
  const parts = Array.isArray(message.content) ? message.content : []
  return parts
    .map((part) => {
      if (part && typeof part === "object") {
        const p = part as { type?: string; text?: string; name?: string }
        if (p.type === "text" && typeof p.text === "string") return p.text
        if (p.type === "tool" && typeof p.name === "string") return `[tool:${p.name}]`
      }
      return ""
    })
    .filter(Boolean)
    .join(" ")
}

/** Builds a compact, bounded digest of the session for the analyst. */
const digest = (messages: ReadonlyArray<MessageLike>, maxChars: number): string => {
  const lines: string[] = []
  for (const m of messages) {
    if (m.type === "user" || m.type === "assistant") {
      const t = textOf(m).trim()
      if (t) lines.push(`${m.type === "user" ? "usuário" : "agente"}: ${t}`)
    }
  }
  let text = lines.slice(-40).join("\n")
  if (text.length > maxChars) text = `...\n${text.slice(-maxChars)}`
  return text
}

export default Plugin.define({
  id: "opencode.turn-retro",
  async setup(ctx) {
    const options: ResolvedOptions = resolveOptions(ctx.options)
    if (!options.enabled) {
      log("info", "disabled by configuration")
      return
    }

    const controller = new AbortController()
    const inflight = new Set<string>()

    const lastRunAt = async (sessionID: string): Promise<number> => {
      const stored = (await ctx.storage.get(`last-retro:${sessionID}`).catch(() => undefined)) as
        | { at?: number }
        | undefined
      return stored?.at ?? 0
    }

    const markRun = async (sessionID: string): Promise<void> => {
      await ctx.storage.set(`last-retro:${sessionID}`, { at: Date.now() }).catch(() => undefined)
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
        if (!text || text === "SEM MELHORIAS") return

        await ctx.session.synthetic({
          sessionID,
          text: `**Retro do turno (análise em background):**\n${text}`,
          description: "Retro de melhoria",
        })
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
    void (async () => {
      for await (const event of events) {
        if (event.type !== "session.execution.succeeded") continue
        const sessionID = (event.data as { sessionID?: string }).sessionID
        if (!sessionID) continue
        void runRetro(sessionID, false).catch(() => undefined)
      }
    })().catch((cause) =>
      log("warn", `event loop ended: ${cause instanceof Error ? cause.message : String(cause)}`),
    )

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

    return async () => {
      controller.abort()
    }
  },
})