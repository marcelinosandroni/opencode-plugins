import assert from "node:assert/strict"
import { describe, it } from "node:test"
import { clip, DEFAULT_TEMPLATES, formatDuration, localDate, localTime, render, STATUS_WORDS } from "../src/message.ts"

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
