import { Rpc } from "@opencode/plugin/rpc"

/**
 * The RPC surface of this plugin.
 *
 * - `pair` is the method the OpenCode iOS app calls when it pairs a phone; its
 *   input and output shapes are the app's own contract and must stay as they
 *   are.
 * - `send` is this plugin's own addition: other plugins and clients push a
 *   custom notification through the same phone (used by the daily usage
 *   summary in `opencode-model-usage`).
 */
export const PhoneNotify = Rpc.define({
  id: "mobile-notifications",
  methods: {
    pair: {
      input: {
        type: "object",
        properties: {
          callbackURL: { type: "string" },
          ref: { type: "string" },
          publicKey: { type: "string" },
        },
        required: ["callbackURL", "ref", "publicKey"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: { publicKey: { type: "string" } },
        required: ["publicKey"],
        additionalProperties: false,
      },
      errors: {
        pairing_failed: {
          type: "object",
          properties: {},
          additionalProperties: false,
        },
      },
    },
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
          additionalProperties: false,
        },
      },
    },
  },
  events: {},
})

export type PhoneNotifySendInput = {
  title?: string
  body?: string
  sessionID?: string
}
