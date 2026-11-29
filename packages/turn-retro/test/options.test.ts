import { test } from "node:test"
import assert from "node:assert/strict"
import { resolveOptions } from "../src/options.js"

test("defaults with empty config", () => {
  const o = resolveOptions({})
  assert.equal(o.enabled, true)
  assert.equal(o.cooldownMs, 120_000)
  assert.equal(o.maxItems, 5)
  assert.equal(o.model, undefined)
})

test("parses model ref and clamps numbers", () => {
  const o = resolveOptions({
    enabled: false,
    maxItems: 99,
    cooldownMs: -5,
    model: { id: "stepfun-ai/step-5-preview", providerID: "nvidia" },
  })
  assert.equal(o.enabled, false)
  assert.equal(o.maxItems, 20)
  assert.equal(o.cooldownMs, 0)
  assert.deepEqual(o.model, { id: "stepfun-ai/step-5-preview", providerID: "nvidia" })
})

test("ignores malformed model", () => {
  const o = resolveOptions({ model: { id: 42 } })
  assert.equal(o.model, undefined)
})

test("agentReport default true and parseable", () => {
  const o = resolveOptions({})
  assert.equal(o.agentReport, true)
  assert.equal(resolveOptions({ agentReport: false }).agentReport, false)
})

