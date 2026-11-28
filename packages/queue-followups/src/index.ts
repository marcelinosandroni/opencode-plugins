import { Plugin } from "@opencode/plugin"

type Options = {
  enabled?: boolean
  sessions?: string[]
  excludeSessions?: string[]
}

function stringSet(value: unknown): Set<string> {
  if (!Array.isArray(value)) return new Set()
  return new Set(value.filter((item): item is string => typeof item === "string"))
}

/**
 * Queue follow-up prompts instead of steering the active model turn.
 *
 * OpenCode exposes two prompt delivery modes:
 *
 * - `steer`: inject the prompt into the active turn and interrupt its current step.
 * - `queue`: keep the prompt in the durable inbox until the active turn finishes.
 *
 * This plugin changes the mode during prompt admission, before the prompt is
 * persisted. It is intentionally small: no prompts are read, stored, rewritten,
 * or sent anywhere else by the plugin.
 */
export default Plugin.define({
  id: "opencode.queue-followups",
  async setup(ctx) {
    const options = (ctx.options ?? {}) as Options
    const enabled = options.enabled !== false
    const includedSessions = stringSet(options.sessions)
    const excludedSessions = stringSet(options.excludeSessions)
    const restrictToIncluded = Array.isArray(options.sessions) && options.sessions.length > 0

    await ctx.session.hook("prompt", (event) => {
      if (!enabled) return
      if (restrictToIncluded && !includedSessions.has(event.sessionID)) return
      if (excludedSessions.has(event.sessionID)) return

      event.delivery = "queue"
    })
  },
})
