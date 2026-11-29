import { Rpc } from "@opencode/plugin/rpc"

/**
 * Client-side mirror of the `send` method of
 * `github:marcelinosandroni/opencode-plugins#main::path:packages/phone-notify`
 * (RPC id `mobile-notifications`). RPC routing goes by id, so this definition
 * reaches the registered handler without a package dependency. Keep the shapes
 * in sync with `phone-notify/src/contract.ts`.
 *
 * Used to mirror the turn retro to the phone: the iOS app only renders the
 * chat (user + assistant messages), so synthetic posts are invisible there —
 * a push notification carries the same content to the device.
 */
export const PhoneNotifySend = Rpc.define({
  id: "mobile-notifications",
  methods: {
    send: {
      input: {
        type: "object",
        properties: {
          title: { type: "string" },
          body: { type: "string" },
          sessionID: { type: "string" },
        },
        required: ["title", "body"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          sent: { type: "boolean" },
          encrypted: { type: "boolean" },
          targets: { type: "number" },
        },
        required: ["sent", "encrypted", "targets"],
        additionalProperties: false,
      },
      errors: {
        invalid_payload: {
          type: "object",
          properties: { reason: { type: "string" } },
          required: ["reason"],
        },
      },
    },
  },
  events: {},
})

export type PhoneSendResult = { sent: boolean; encrypted: boolean; targets: number }