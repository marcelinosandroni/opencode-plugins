import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { clip, DEFAULT_TEMPLATES, formatDuration, localDate, localTime, render, STATUS_WORDS, toolHint } from "../src/message.ts"

describe("message helpers", () => {
  it("clips at a word boundary and marks the cut", () => {
    assert.equal(clip("curto", 40), "curto")
    assert.equal(clip("  um   texto  com espaços ", 40), "um texto com espaços")
    const long = clip("palavra ".repeat(30), 20)
    assert.ok(long.length <= 20)
    assert.ok(long.endsWith("…"))
    assert.ok(!long.endsWith(" …"))
  })

  it("formats durations", () => {
    assert.equal(formatDuration(45_000), "45s")
    assert.equal(formatDuration(192_000), "3m 12s")
    assert.equal(formatDuration(3_900_000), "1h 05m")
    assert.equal(formatDuration(0), "0s")
    assert.equal(formatDuration(Number.NaN), "0s")
  })

  it("renders the placeholders and leaves unknown names alone", () => {
    const context = {
      session: "Deploy da API",
      status: STATUS_WORDS.succeeded,
      duration: "3m 12s",
      time: "19:58",
      date: "27/11/2026",
    }
    assert.equal(render("{session}: {status} em {duration}", context), "Deploy da API: concluído em 3m 12s")
    assert.equal(render("{data}", context), "{data}")
  })

  it("renders the default templates", () => {
    const context = { session: "Minha sessão", status: STATUS_WORDS.failed, duration: "12s", time: "20:00", date: "27/11/2026" }
    assert.equal(render(DEFAULT_TEMPLATES.title, context), "Minha sessão")
    assert.equal(render(DEFAULT_TEMPLATES.body.failed, context), "Turno falhou · 12s")
  })

  it("formats the local time and date", () => {
    const at = new Date(2026, 10, 27, 20, 5).getTime()
    assert.equal(localTime(at), "20:05")
    assert.equal(localDate(at), "27/11/2026")
  })
})

describe("tool hint", () => {
  it("prefers the usual argument names", () => {
    assert.equal(toolHint({ command: "npm run test", description: "roda os testes" }, 48), "npm run test")
    assert.equal(toolHint({ filePath: "src/index.ts", oldString: "x" }, 48), "src/index.ts")
    assert.equal(toolHint({ description: "busca o plugin", pattern: "x" }, 48), "busca o plugin")
  })

  it("falls back to the first string value and collapses whitespace", () => {
    assert.equal(toolHint({ anything: "  primeiro   valor  " }, 48), "primeiro valor")
    assert.equal(toolHint({ nested: { deep: ["valor interno"] } }, 48), "valor interno")
  })

  it("clips, strips control characters and returns empty when there is nothing", () => {
    const long = toolHint({ command: "x".repeat(100) }, 20)
    assert.ok(long.length <= 20)
    assert.ok(!long.includes("\n"))
    assert.equal(toolHint({ command: "quebra\nde\nlinha" }, 48), "quebra de linha")
    assert.equal(toolHint({ count: 3, flag: true }, 48), "")
    assert.equal(toolHint(undefined, 48), "")
  })
})
