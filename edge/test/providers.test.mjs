// Unit tests for the AI provider chain with mocked fetch / Workers AI.
import { test } from "node:test";
import assert from "node:assert/strict";
import { beforeEach } from "node:test";
import {
  runAiChain,
  configuredProviders,
  providerOrder,
  getBudgetStatus,
  AiUnavailableError,
  extractJson,
  resetMemoryBudgetForTests,
} from "../src/lib/providers.js";

beforeEach(() => resetMemoryBudgetForTests());

const jsonRes = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const geminiOk = (text) => jsonRes(200, { candidates: [{ content: { parts: [{ text }] } }] });
const chatOk = (text) => jsonRes(200, { choices: [{ message: { content: text } }] });

function mockFetch(routes) {
  const calls = [];
  const fn = async (url, init) => {
    const u = String(url);
    calls.push({ url: u, headers: init?.headers || {}, body: init?.body });
    for (const [needle, handler] of routes) {
      if (u.includes(needle)) return typeof handler === "function" ? handler(init) : handler;
    }
    throw new Error("unexpected fetch " + u);
  };
  fn.calls = calls;
  return fn;
}

const host = (calls) => calls.map((c) => new URL(c.url).hostname + new URL(c.url).pathname);

test("default order is gemini, workers-ai, groq, openrouter, openai, xai", () => {
  assert.deepEqual(providerOrder({}), ["gemini", "workers-ai", "groq", "openrouter", "openai", "xai"]);
});

test("AI_PROVIDER_ORDER overrides order and ignores unknown names", () => {
  assert.deepEqual(providerOrder({ AI_PROVIDER_ORDER: "groq, bogus, gemini" }), ["groq", "gemini"]);
  assert.deepEqual(providerOrder({ AI_PROVIDER_ORDER: "nope" }), ["gemini", "workers-ai", "groq", "openrouter", "openai", "xai"]);
});

test("no providers configured -> friendly 503 error, no fetch", async () => {
  const f = mockFetch([]);
  await assert.rejects(
    runAiChain({}, { messages: [{ role: "user", content: "hi" }] }, { fetchImpl: f }),
    (e) => e instanceof AiUnavailableError && e.status === 503 && e.reason === "not_configured" && /starter templates/.test(e.message),
  );
  assert.equal(f.calls.length, 0);
});

test("unconfigured providers are skipped; first configured success wins", async () => {
  const f = mockFetch([["api.groq.com", chatOk("from groq")]]);
  const env = { GROQ_API_KEY: "g" };
  assert.deepEqual(configuredProviders(env), ["groq"]);
  const r = await runAiChain(env, { messages: [{ role: "user", content: "hi" }] }, { fetchImpl: f });
  assert.equal(r.provider, "groq");
  assert.equal(r.text, "from groq");
  assert.deepEqual(host(f.calls), ["api.groq.com/openai/v1/chat/completions"]);
});

test("gemini success uses generativelanguage endpoint and header key", async () => {
  const f = mockFetch([["generativelanguage.googleapis.com", geminiOk("hello from gemini")]]);
  const r = await runAiChain({ GEMINI_API_KEY: "k", GROQ_API_KEY: "g" }, { system: "sys", messages: [{ role: "user", content: "hi" }] }, { fetchImpl: f });
  assert.equal(r.provider, "gemini");
  assert.equal(r.model, "gemini-helium");
  assert.equal(r.text, "hello from gemini");
  assert.match(f.calls[0].url, /\/v1beta\/models\/gemini-helium:generateContent$/);
  assert.equal(f.calls[0].headers["x-goog-api-key"], "k");
  assert.equal(f.calls.length, 1);
});

test("429 on gemini falls back to groq", async () => {
  const f = mockFetch([
    ["generativelanguage.googleapis.com", jsonRes(429, { error: "rate limited" })],
    ["api.groq.com", chatOk("groq after 429")],
  ]);
  const r = await runAiChain({ GEMINI_API_KEY: "k", GROQ_API_KEY: "g" }, { messages: [{ role: "user", content: "hi" }] }, { fetchImpl: f });
  assert.equal(r.provider, "groq");
  assert.equal(r.attempts[0].ok, false);
  assert.match(r.attempts[0].error, /429/);
});

test("500 on gemini and workers AI error falls back to groq", async () => {
  const f = mockFetch([
    ["generativelanguage.googleapis.com", jsonRes(500, { error: "boom" })],
    ["api.groq.com", chatOk("groq ok")],
  ]);
  const AI = { run: async () => { throw new Error("workers ai down"); } };
  const r = await runAiChain({ GEMINI_API_KEY: "k", AI, GROQ_API_KEY: "g" }, { messages: [{ role: "user", content: "hi" }] }, { fetchImpl: f });
  assert.equal(r.provider, "groq");
  assert.deepEqual(r.attempts.map((a) => a.provider), ["gemini", "workers-ai", "groq"]);
});

test("workers AI success (mocked binding) is used when gemini is not configured", async () => {
  const seen = [];
  const AI = { run: async (model, input) => { seen.push({ model, input }); return { response: "workers ai answer" }; } };
  const f = mockFetch([]);
  const r = await runAiChain({ AI }, { system: "s", messages: [{ role: "user", content: "hi" }] }, { fetchImpl: f });
  assert.equal(r.provider, "workers-ai");
  assert.equal(r.text, "workers ai answer");
  assert.equal(seen[0].model, "@cf/meta/llama-3.3-70b-instruct-fp8-fast");
  assert.equal(f.calls.length, 0);
});

test("network error falls back; openrouter free model used", async () => {
  const f = mockFetch([
    ["api.groq.com", () => { throw new TypeError("fetch failed"); }],
    ["openrouter.ai", chatOk("openrouter ok")],
  ]);
  const r = await runAiChain({ GROQ_API_KEY: "g", OPENROUTER_API_KEY: "o" }, { messages: [{ role: "user", content: "hi" }] }, { fetchImpl: f });
  assert.equal(r.provider, "openrouter");
  assert.equal(r.model, "nvidia/nemotron-3.5-super-vl:free");
});

test("invalid JSON from a provider falls back when JSON is requested", async () => {
  const f = mockFetch([
    ["generativelanguage.googleapis.com", geminiOk("sorry, no json here")],
    ["api.groq.com", chatOk('```json\n{"name":"Poll"}\n```')],
  ]);
  const r = await runAiChain({ GEMINI_API_KEY: "k", GROQ_API_KEY: "g" }, { messages: [{ role: "user", content: "hi" }], json: true }, { fetchImpl: f });
  assert.equal(r.provider, "groq");
  assert.deepEqual(r.json, { name: "Poll" });
});

test("all configured providers failing -> 503 all_failed", async () => {
  const f = mockFetch([
    ["generativelanguage.googleapis.com", jsonRes(500, {})],
    ["api.groq.com", jsonRes(429, {})],
    ["api.openai.com", jsonRes(503, {})],
  ]);
  await assert.rejects(
    runAiChain({ GEMINI_API_KEY: "k", GROQ_API_KEY: "g", OPENAI_API_KEY: "o" }, { messages: [{ role: "user", content: "hi" }] }, { fetchImpl: f }),
    (e) => e instanceof AiUnavailableError && e.status === 503 && e.reason === "all_failed" && e.attempts.length === 3,
  );
});

test("custom order is respected", async () => {
  const f = mockFetch([
    ["api.groq.com", chatOk("groq first")],
    ["generativelanguage.googleapis.com", geminiOk("gemini")],
  ]);
  const r = await runAiChain({ AI_PROVIDER_ORDER: "groq,gemini", GEMINI_API_KEY: "k", GROQ_API_KEY: "g" }, { messages: [{ role: "user", content: "hi" }] }, { fetchImpl: f });
  assert.equal(r.provider, "groq");
});

test("daily budget stops calls and reports providers by name only", async () => {
  const f = mockFetch([["api.groq.com", chatOk("ok")]]);
  const env = { GROQ_API_KEY: "secret-groq-value", AI_DAILY_REQUEST_LIMIT: "1" };
  await runAiChain(env, { messages: [{ role: "user", content: "1" }] }, { fetchImpl: f });
  await assert.rejects(
    runAiChain(env, { messages: [{ role: "user", content: "2" }] }, { fetchImpl: f }),
    (e) => e instanceof AiUnavailableError && e.reason === "budget",
  );
  const status = await getBudgetStatus(env);
  assert.equal(status.callCount, 1);
  assert.equal(status.limit, 1);
  assert.deepEqual(status.configuredProviders, ["groq"]);
  assert.ok(!JSON.stringify(status).includes("secret-groq-value"));
});

test("extractJson handles fences and prose", () => {
  assert.deepEqual(extractJson('{"a":1}'), { a: 1 });
  assert.deepEqual(extractJson('Here:\n```json\n{"a":2}\n```'), { a: 2 });
  assert.deepEqual(extractJson('Result {"a":3} done'), { a: 3 });
});
