/**
 * Pairing and delivery for the phone push relay.
 *
 * Pairing: the phone sends a relay callback URL, a device reference (UUID) and
 * its P-256 public key (uncompressed, base64). The server answers with its own
 * uncompressed P-256 public key. Both sides derive the same 32-byte key:
 * HKDF-SHA256 over the ECDH shared secret, with the device reference as salt
 * and the protocol label as info.
 *
 * Delivery: the payload JSON is sealed with AES-256-GCM (random 12-byte nonce,
 * the protocol label plus the device reference as associated data) and POSTed
 * to the callback URL as `{"box": "<base64(nonce | ciphertext | tag)>"}`.
 * Callbacks without a stored pairing — and v1 callbacks — receive `{}`, which
 * the relay turns into a generic alert carrying no session content.
 *
 * All of this mirrors the wire format the app and the relay already speak; the
 * implementation here uses WebCrypto only.
 */

export const PROTOCOL_LABEL = "OpenCode mobile notifications v2"
export const DEFAULT_RELAY_ORIGINS = ["https://opencode-notify-relay.anomalyco.workers.dev"]

/** The relay caps a box at 2700 bytes; the nonce and the auth tag ride along. */
export const MAX_PAYLOAD_BYTES = 2700 - 12 - 16

export const SESSION_ID_PATTERN = /^ses[A-Za-z0-9_]{1,197}$/
export const DEVICE_REF_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export type FinishStatus = "succeeded" | "failed" | "interrupted"

export const FINISH_STATUSES: readonly FinishStatus[] = ["succeeded", "failed", "interrupted"]

/** The plaintext the phone decrypts on the lock screen. */
export type PushPayload = {
  title: string
  body: string
  sessionID: string
  status: FinishStatus
}

export type Delivery = {
  sent: boolean
  encrypted: boolean
  status?: number
}

const encoder = new TextEncoder()

const toBase64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64")

const fromBase64 = (value: string) => new Uint8Array(Buffer.from(value, "base64"))

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(text))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("")
}

/** Maps a callback URL to its storage key. The URL itself is never stored. */
export async function pairingKey(url: string): Promise<string> {
  return `pairing:${await sha256Hex(url)}`
}

export type StoredPairing = {
  /** Device reference the phone paired with. */
  ref: string
  /** The phone's uncompressed P-256 public key, base64. */
  publicKey: string
  /** This server's matching public key, base64. */
  serverKey: string
  /** The derived AES-256-GCM key, base64. */
  key: string
  createdAt: number
}

export type StorageLike = {
  get: (key: string) => Promise<unknown>
  set: (key: string, value: unknown) => Promise<void>
  remove: (key: string) => Promise<void>
}

/**
 * Accepts a callback URL only when it looks exactly like the relay issues
 * them: an allowed origin, no credentials, query or fragment, and the exact
 * `/v1/notify/:token` or `/v2/notify/:token` path.
 */
export function callbackUrl(
  value: unknown,
  origins: ReadonlySet<string>,
  allowHTTP = false,
): string | undefined {
  if (typeof value !== "string" || value.length === 0 || value.length > 4096) return undefined
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return undefined
  }
  const schemeOk = url.protocol === "https:" || (allowHTTP && url.protocol === "http:")
  if (!schemeOk) return undefined
  if (url.username || url.password || url.search || url.hash) return undefined
  if (!origins.has(url.origin)) return undefined
  if (!/^\/v[12]\/notify\/[A-Za-z0-9_-]+$/.test(url.pathname)) return undefined
  if (url.origin + url.pathname !== value) return undefined
  return value
}

/**
 * Imports and validates the phone's public key: uncompressed P-256, 65 bytes,
 * canonical base64, and a real curve point (the import itself rejects the
 * rest).
 */
export async function importPhoneKey(value: unknown): Promise<CryptoKey> {
  if (typeof value !== "string") throw new Error("The phone public key must be a base64 string")
  const raw = fromBase64(value)
  if (raw.length !== 65 || raw[0] !== 4) throw new Error("The phone public key must be an uncompressed P-256 point")
  const key = await crypto.subtle.importKey("raw", raw, { name: "ECDH", namedCurve: "P-256" }, true, [])
  if (toBase64(new Uint8Array(await crypto.subtle.exportKey("raw", key))) !== value) {
    throw new Error("The phone public key is not in canonical base64")
  }
  return key
}

/** Generates this side of the pairing and returns the exported public key. */
export async function generateServerKey(): Promise<{ privateKey: CryptoKey; publicKey: string }> {
  const pair = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey))
  return { privateKey: pair.privateKey, publicKey: toBase64(raw) }
}

/** Derives the shared AES key exactly the way the phone does. */
export async function deriveSharedKey(
  serverKey: CryptoKey,
  phonePublicBase64: string,
  ref: string,
): Promise<string> {
  const phoneKey = await importPhoneKey(phonePublicBase64)
  const secret = await crypto.subtle.deriveBits({ name: "ECDH", public: phoneKey }, serverKey, 256)
  const hkdf = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"])
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: encoder.encode(ref), info: encoder.encode(PROTOCOL_LABEL) },
    hkdf,
    256,
  )
  return toBase64(new Uint8Array(bits))
}

/** The phone derives the same key from this side's public key and its own private key. */
export async function derivePeerKey(
  phonePrivateKey: CryptoKey,
  serverPublicBase64: string,
  ref: string,
): Promise<string> {
  const raw = fromBase64(serverPublicBase64)
  const serverKey = await crypto.subtle.importKey("raw", raw, { name: "ECDH", namedCurve: "P-256" }, false, [])
  const secret = await crypto.subtle.deriveBits({ name: "ECDH", public: serverKey }, phonePrivateKey, 256)
  const hkdf = await crypto.subtle.importKey("raw", secret, "HKDF", false, ["deriveBits"])
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: encoder.encode(ref), info: encoder.encode(PROTOCOL_LABEL) },
    hkdf,
    256,
  )
  return toBase64(new Uint8Array(bits))
}

/** Normalizes the lock-screen payload and fails when it cannot be represented. */
export function buildPayload(input: {
  title: string
  body: string
  sessionID: string
  status: FinishStatus
}): PushPayload {
  if (!SESSION_ID_PATTERN.test(input.sessionID)) throw new Error("Invalid session id for a push payload")
  if (!FINISH_STATUSES.includes(input.status)) throw new Error("Invalid status for a push payload")
  const payload: PushPayload = {
    title: input.title.trim() || "OpenCode",
    body: input.body.trim() || ".",
    sessionID: input.sessionID,
    status: input.status,
  }
  return payload
}

/** Seals the payload into the base64 box the relay expects. */
export async function seal(keyBase64: string, ref: string, payload: PushPayload): Promise<string> {
  const plain = encoder.encode(JSON.stringify(payload))
  if (plain.length > MAX_PAYLOAD_BYTES) throw new Error("Push payload exceeds the relay limit")
  const key = await crypto.subtle.importKey("raw", fromBase64(keyBase64), "AES-GCM", false, ["encrypt"])
  const nonce = crypto.getRandomValues(new Uint8Array(12))
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce, additionalData: encoder.encode(`${PROTOCOL_LABEL}:${ref}`), tagLength: 128 },
      key,
      plain,
    ),
  )
  const box = new Uint8Array(nonce.length + sealed.length)
  box.set(nonce, 0)
  box.set(sealed, nonce.length)
  return toBase64(box)
}

/** Opens a sealed box with the shared key — used by tests to prove interop. */
export async function open(keyBase64: string, ref: string, boxBase64: string): Promise<PushPayload> {
  const box = fromBase64(boxBase64)
  const nonce = box.slice(0, 12)
  const sealed = box.slice(12)
  const key = await crypto.subtle.importKey("raw", fromBase64(keyBase64), "AES-GCM", false, ["decrypt"])
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: nonce, additionalData: encoder.encode(`${PROTOCOL_LABEL}:${ref}`), tagLength: 128 },
    key,
    sealed,
  )
  return JSON.parse(new TextDecoder().decode(plain)) as PushPayload
}

/** POSTs the body to the relay. A failed request never throws. */
export async function deliver(url: string, body: string, signal?: AbortSignal): Promise<Delivery> {
  const encrypted = body !== "{}"
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
      redirect: "error",
      signal: AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(10_000)]),
    })
    return { sent: response.ok, encrypted, status: response.status }
  } catch {
    return { sent: false, encrypted }
  }
}
