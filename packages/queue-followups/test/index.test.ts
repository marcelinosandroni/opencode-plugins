import assert from "node:assert/strict"
import { describe, it } from "node:test"
import plugin from "../src/index.ts"

type PromptEvent = {
  sessionID: string
  delivery: "steer" | "queue"
}

type HookRegistration = { dispose(): Promise<void> }

async function setup(options: Record<string, unknown> = {}) {
  let callback: ((event: PromptEvent) => void | Promise<void>) | undefined
  let registeredName: string | undefined

  await plugin.setup({
    options,
    session: {
      hook: async (name: string, next: (event: PromptEvent) => void | Promise<void>) => {
        registeredName = name
        callback = next
        return { dispose: async () => undefined } satisfies HookRegistration
      },
    },
  } as never)

  assert.equal(registeredName, "prompt")
  assert.ok(callback)

  return async (event: PromptEvent) => {
    await callback?.(event)
    return event
  }
}

describe("opencode.queue-followups", () => {
  it("registers a prompt hook", async () => {
    await setup()
  })

  it("queues prompts by default", async () => {
    const admit = await setup()

    const event = await admit({ sessionID: "ses_example", delivery: "steer" })

    assert.equal(event.delivery, "queue")
  })

  it("can be disabled", async () => {
    const admit = await setup({ enabled: false })

    const event = await admit({ sessionID: "ses_example", delivery: "steer" })

    assert.equal(event.delivery, "steer")
  })

  it("can be limited to selected sessions", async () => {
    const admit = await setup({ sessions: ["ses_included"] })

    const included = await admit({ sessionID: "ses_included", delivery: "steer" })
    const excluded = await admit({ sessionID: "ses_other", delivery: "steer" })

    assert.equal(included.delivery, "queue")
    assert.equal(excluded.delivery, "steer")
  })

  it("does not fall back to global scope for an invalid session list", async () => {
    const admit = await setup({ sessions: [42] })

    const event = await admit({ sessionID: "ses_example", delivery: "steer" })

    assert.equal(event.delivery, "steer")
  })

  it("can exclude selected sessions", async () => {
    const admit = await setup({ excludeSessions: ["ses_excluded"] })

    const included = await admit({ sessionID: "ses_other", delivery: "steer" })
    const excluded = await admit({ sessionID: "ses_excluded", delivery: "steer" })

    assert.equal(included.delivery, "queue")
    assert.equal(excluded.delivery, "steer")
  })
})
