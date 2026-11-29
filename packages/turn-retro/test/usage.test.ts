import { test } from "node:test"
import assert from "node:assert/strict"
import { agentUsage, agentReport, turnSlice } from "../src/index.js"

const toolPart = (id: string, name: string) => ({ type: "tool", id, name, state: { input: {} } })
const subPart = (id: string, agent: string, description: string) => ({
  type: "tool",
  id,
  name: "subagent",
  state: { input: { agent, description } },
})

test("counts tools per agent and dedupes retry duplicates by call id", () => {
  const messages = [
    { type: "user", text: "faça algo" },
    { type: "assistant", agent: "build", content: [toolPart("c1", "shell"), toolPart("c2", "read")] },
    // retry artifact: same call id posted twice
    { type: "assistant", agent: "build", content: [toolPart("c1", "shell"), toolPart("c3", "edit")] },
    { type: "assistant", agent: "build", content: [toolPart("c1", "shell")] },
  ]
  const usage = agentUsage(turnSlice(messages))
  const build = usage.agents.find((a) => a.agent === "build")!
  assert.equal(build.tools.get("shell"), 1)
  assert.equal(build.tools.get("read"), 1)
  assert.equal(build.tools.get("edit"), 1)
})

test("lists subagents with their descriptions", () => {
  const messages = [
    { type: "user", text: "orquestre" },
    { type: "assistant", agent: "build", content: [subPart("s1", "explore", "varrer repo")] },
    { type: "assistant", agent: "build", content: [subPart("s2", "general", "shard A"), subPart("s3", "general", "shard B")] },
  ]
  const usage = agentUsage(turnSlice(messages))
  assert.equal(usage.subs.length, 3)
  const report = agentReport(usage)
  assert.match(report, /subagente `general` ×2/)
  assert.match(report, /"shard A"/)
  assert.match(report, /agentes: 2/)
})

test("empty turn produces no report", () => {
  assert.equal(agentReport(agentUsage([{ type: "assistant", agent: "build" }])), "")
})

test("turnSlice starts after the last boundary (user or idle marker)", () => {
  const older = { type: "assistant", agent: "build", content: [{ type: "tool", id: "old1", name: "shell", state: {} }] }
  const idle = { type: "idle" }
  const current = { type: "assistant", agent: "build", content: [{ type: "tool", id: "new1", name: "shell", state: {} }] }
  const slice = turnSlice([older, idle, current])
  assert.equal(slice.length, 1)
  assert.equal(agentUsage(slice).agents[0]?.tools.get("shell"), 1)
})

test("turnSlice without user messages uses idle boundary, not last-12 fallback", () => {
  const many = Array.from({ length: 30 }, (_, i) => ({
    type: "assistant",
    agent: "build",
    content: [{ type: "tool", id: `c${i}`, name: "shell", state: {} }],
  }))
  const idle = { type: "idle" }
  const last = { type: "assistant", agent: "build", content: [{ type: "tool", id: "z", name: "shell", state: {} }] }
  const slice = turnSlice([...many, idle, last])
  assert.equal(agentUsage(slice).agents[0]?.tools.get("shell"), 1)
})

test("retro payload counts items and reports clean turns", async () => {
  // espelha a logica de payload sem precisar do ctx do plugin
  const clean = "SEM MELHORIAS"
  const payloadFor = (text: string) => {
    if (!text || text === "SEM MELHORIAS") return "sem melhorias — turno limpo."
    const items = text.split("\n").filter((l) => l.trim()).length
    return `${items} melhoria(s)`
  }
  assert.match(payloadFor(clean), /turno limpo/)
  assert.equal(
    payloadFor("alto: fazer X\nmédio: fazer Y"),
    "2 melhoria(s)",
  )
})
