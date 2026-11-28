import assert from "node:assert/strict"
import { describe, it } from "node:test"
import {
  buildPayload,
  callbackUrl,
  DEFAULT_RELAY_ORIGINS,
  derivePeerKey,
  deriveSharedKey,
  generateServerKey,
  MAX_PAYLOAD_BYTES,
  open,
  pairingKey,
  seal,
} from "../src/protocol.ts"

const ORIGINS = new Set(DEFAULT_RELAY_ORIGINS)
const URL_OK = "https://opencode-notify-relay.anomalyco.workers.dev/v2/notify/AzXfkyQcv-oL6XUN0XwFhKja6EzaBFV8"

describe("callback URL validation", () => {
  it("accepts a well formed v2 callback", () => {
    assert.equal(callbackUrl(URL_OK, ORIGINS), URL_OK)
  })

  it("rejects foreign origins, query strings, fragments, credentials and traversal", () => {
    assert.equal(callbackUrl("https://evil.example/v2/notify/AzXfkyQcv-oL6XUN0XwFhKja6EzaBFV8", ORIGINS), undefined)
    assert.equal(callbackUrl(`${URL_OK}?x=1`, ORIGINS), undefined)
    assert.equal(callbackUrl(`${URL_OK}#y`, ORIGINS), undefined)
    assert.equal(callbackUrl("https://user:pw@opencode-notify-relay.anomalyco.workers.dev/v2/notify/AzXfkyQcv-oL6XUN0XwFhKja6EzaBFV8", ORIGINS), undefined)
    assert.equal(callbackUrl("https://opencode-notify-relay.anomalyco.workers.dev/v2/notify/../secret", ORIGINS), undefined)
    assert.equal(callbackUrl("https://opencode-notify-relay.anomalyco.workers.dev/v2/notify/a/b", ORIGINS), undefined)
  })

  it("rejects http unless the http origin is listed and explicitly allowed", () => {
    const http = "http://localhost:8787/v2/notify/AzXfkyQcv-oL6XUN0XwFhKja6EzaBFV8"
    assert.equal(callbackUrl(http, ORIGINS), undefined)
    assert.equal(callbackUrl(http, ORIGINS, true), undefined)
    const local = new Set(["http://localhost:8787"])
    assert.equal(callbackUrl(http, local, true), http)
    assert.equal(
      callbackUrl("https://opencode-notify-relay.anomalyco.workers.dev/v3/notify/AzXfkyQcv-oL6XUN0XwFhKja6EzaBFV8", ORIGINS),
      undefined,
    )
  })
})

describe("payload building", () => {
  it("normalizes and validates the lock screen payload", () => {
    const payload = buildPayload({ title: "  Título  ", body: " corpo ", sessionID: "ses_abc123", status: "succeeded" })
    assert.deepEqual(payload, { title: "Título", body: "corpo", sessionID: "ses_abc123", status: "succeeded" })
    assert.throws(() => buildPayload({ title: "t", body: "b", sessionID: "wrong", status: "succeeded" }))
    assert.throws(() => buildPayload({ title: "t", body: "b", sessionID: "ses_abc123", status: "queued" as never }))
  })

  it("fills the fallbacks and reports the payload budget", () => {
    const payload = buildPayload({ title: "", body: "", sessionID: "ses_abc123", status: "failed" })
    assert.equal(payload.title, "OpenCode")
    assert.ok(MAX_PAYLOAD_BYTES > 2000)
  })
})

describe("pairing and sealing", () => {
  it("derives the same key on both sides and opens the sealed box", async () => {
    // The phone side: its own ECDH keypair and its public key in base64.
    const phone = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])
    const phonePublic = Buffer.from(await crypto.subtle.exportKey("raw", phone.publicKey)).toString("base64")

    // The server side pairs and derives its copy of the shared key.
    const server = await generateServerKey()
    const ref = "c1397f34-1efa-43c7-8969-81e3589ff751"
    const serverKey = await deriveSharedKey(server.privateKey, phonePublic, ref)

    // The phone derives its copy from the server's public key.
    const phoneKey = await derivePeerKey(phone.privateKey, server.publicKey, ref)
    assert.equal(serverKey, phoneKey)

    const payload = buildPayload({
      title: "Deploy da API",
      body: "Terminou em 3m 12s",
      sessionID: "ses_de83bf88fffe7nSOdo049TkEa7",
      status: "succeeded",
    })
    const box = await seal(serverKey, ref, payload)
    assert.deepEqual(await open(phoneKey, ref, box), payload)
  })

  it("refuses to open a box sealed with another key", async () => {
    const phone = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])
    const phonePublic = Buffer.from(await crypto.subtle.exportKey("raw", phone.publicKey)).toString("base64")
    const server = await generateServerKey()
    const ref = "c1397f34-1efa-43c7-8969-81e3589ff751"
    const key = await deriveSharedKey(server.privateKey, phonePublic, ref)
    const box = await seal(key, ref, {
      title: "t",
      body: "b",
      sessionID: "ses_abc123",
      status: "succeeded",
    })
    await assert.rejects(() => open(key, "outro-ref-que-nao-bate", box))
  })

  it("rejects malformed phone public keys", async () => {
    const server = await generateServerKey()
    const ref = "c1397f34-1efa-43c7-8969-81e3589ff751"
    await assert.rejects(() => deriveSharedKey(server.privateKey, "not-base64!!", ref))
    const short = Buffer.from(new Uint8Array(64)).toString("base64")
    await assert.rejects(() => deriveSharedKey(server.privateKey, short, ref))
    const compressed = Buffer.concat([Uint8Array.of(2), new Uint8Array(64)]).toString("base64")
    await assert.rejects(() => deriveSharedKey(server.privateKey, compressed, ref))
  })

  it("maps a callback URL to a stable storage key without storing the URL", async () => {
    const key = await pairingKey(URL_OK)
    assert.match(key, /^pairing:[0-9a-f]{64}$/)
    assert.equal(key, await pairingKey(URL_OK))
  })
})
