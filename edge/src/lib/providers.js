/**
 * AI provider chain for MonadBuilder+ (Cloudflare Worker).
 *
 * Order (override with AI_PROVIDER_ORDER, comma-separated):
 *   gemini      Google Gemini free tier        GEMINI_API_KEY      gemini-helium
 *   workers-ai  Cloudflare Workers AI binding  env.AI (no key)     @cf/meta/llama-3.3-70b-instruct-fp8-fast
 *   groq        Groq free tier                 GROQ_API_KEY        llama-3.3-70b-versatile
 *   openrouter  OpenRouter :free models        OPENROUTER_API_KEY  nvidia/nemotron-3.5-super-vl:free
 *   openai      OpenAI                         OPENAI_API_KEY      gpt-4o-mini
 *   xai         xAI                            XAI_API_KEY         grok-3-mini
 *
 * Unconfigured providers are skipped. A provider that errors, times out,
 * returns 429/5xx/other non-2xx, or returns an empty/unparseable answer is
 * skipped and the next provider is tried. A per-UTC-day request budget
 * (KV when APP_KV is bound, otherwise memory) keeps free tiers from being burned.
 * Keys are only ever sent to their provider; they are never returned or logged.
 */

export const DEFAULT_PROVIDER_ORDER = ["gemini", "workers-ai", "groq", "openrouter", "openai", "xai"];

const DEFAULT_MODELS = {
  gemini: "gemini-helium",
  "workers-ai": "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
  groq: "llama-3.3-70b-versatile",
  openrouter: "nvidia/nemotron-3.5-super-vl:free",
  openai: "gpt-4o-mini",
  xai: "grok-3-mini",
};

// Conservative per-provider daily caps (requests) so free tiers are not exhausted.
const DEFAULT_PROVIDER_DAILY_LIMITS = {
  gemini: 200,
  "workers-ai": 300,
  groq: 500,
  openrouter: 45,
  openai: 200,
  xai: 200,
};
const DEFAULT_DAILY_LIMIT = 500;
const PROVIDER_TIMEOUT_MS = 25000;

export const AI_UNAVAILABLE_MESSAGE =
  "AI is not available right now. Add a free AI key (GEMINI_API_KEY, GROQ_API_KEY, or OPENROUTER_API_KEY) or enable the Workers AI binding, then try again. You can still build right away using the starter templates.";
export const AI_FAILED_MESSAGE =
  "All AI providers are busy or unavailable right now. Please try again in a minute. Your work is safe, and you can keep building with the starter templates.";
export const AI_BUDGET_MESSAGE =
  "Today's AI request budget has been used up. It resets at midnight UTC. You can keep building with the starter templates.";

export class AiUnavailableError extends Error {
  constructor(message, { reason = "unavailable", attempts = [] } = {}) {
    super(message);
    this.name = "AiUnavailableError";
    this.reason = reason; // "not_configured" | "budget" | "all_failed"
    this.attempts = attempts;
    this.status = 503;
  }
}

function envInt(v, fallback) {
  const n = Number.parseInt(String(v ?? ""), 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function providerOrder(env) {
  const raw = String(env.AI_PROVIDER_ORDER || "").trim();
  if (!raw) return [...DEFAULT_PROVIDER_ORDER];
  const wanted = raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => DEFAULT_PROVIDER_ORDER.includes(s));
  const unique = [...new Set(wanted)];
  return unique.length > 0 ? unique : [...DEFAULT_PROVIDER_ORDER];
}

export function providerModel(env, name) {
  const key = {
    gemini: "GEMINI_MODEL",
    "workers-ai": "WORKERS_AI_MODEL",
    groq: "GROQ_MODEL",
    openrouter: "OPENROUTER_MODEL",
    openai: "OPENAI_MODEL",
    xai: "XAI_MODEL",
  }[name];
  return (key && env[key]) || DEFAULT_MODELS[name];
}

export function isProviderConfigured(env, name) {
  switch (name) {
    case "gemini": return Boolean(env.GEMINI_API_KEY);
    case "workers-ai": return Boolean(env.AI && typeof env.AI.run === "function");
    case "groq": return Boolean(env.GROQ_API_KEY);
    case "openrouter": return Boolean(env.OPENROUTER_API_KEY);
    case "openai": return Boolean(env.OPENAI_API_KEY);
    case "xai": return Boolean(env.XAI_API_KEY);
    default: return false;
  }
}

export function configuredProviders(env) {
  return providerOrder(env).filter((n) => isProviderConfigured(env, n));
}

// ── Daily budget ─────────────────────────────────────────────────────────────

let memoryBudget = null; // { day, total, providers: {} }

function utcDay(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

function secondsUntilUtcReset(now = new Date()) {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(0, Math.floor((next - now.getTime()) / 1000));
}

/** Test helper: clear the in-memory daily counter. */
export function resetMemoryBudgetForTests() {
  memoryBudget = null;
}

async function loadBudget(env) {
  const day = utcDay();
  if (env.APP_KV) {
    const raw = await env.APP_KV.get(`mb:ai:budget:${day}`, "json").catch(() => null);
    if (raw && raw.day === day) return { day, total: raw.total || 0, providers: raw.providers || {} };
    return { day, total: 0, providers: {} };
  }
  if (!memoryBudget || memoryBudget.day !== day) memoryBudget = { day, total: 0, providers: {} };
  return memoryBudget;
}

async function saveBudget(env, budget) {
  if (env.APP_KV) {
    // Keep the counter for two days, then let KV expire it.
    await env.APP_KV.put(`mb:ai:budget:${budget.day}`, JSON.stringify(budget), { expirationTtl: 172800 }).catch(() => {});
  } else {
    memoryBudget = budget;
  }
}

function providerLimit(env, name) {
  const key = `AI_DAILY_LIMIT_${name.toUpperCase().replace(/-/g, "_")}`;
  return envInt(env[key], DEFAULT_PROVIDER_DAILY_LIMITS[name]);
}

export async function getBudgetStatus(env) {
  const b = await loadBudget(env);
  const limit = envInt(env.AI_DAILY_REQUEST_LIMIT, DEFAULT_DAILY_LIMIT);
  const order = providerOrder(env);
  return {
    day: b.day,
    callCount: b.total,
    limit,
    remaining: Math.max(0, limit - b.total),
    warnThreshold: 0.8,
    secondsUntilReset: secondsUntilUtcReset(),
    storage: env.APP_KV ? "kv" : "memory",
    order,
    configuredProviders: order.filter((n) => isProviderConfigured(env, n)),
    providers: order.map((n) => ({
      name: n,
      configured: isProviderConfigured(env, n),
      model: providerModel(env, n),
      usedToday: b.providers[n] || 0,
      dailyLimit: providerLimit(env, n),
    })),
  };
}

// ── Provider calls ───────────────────────────────────────────────────────────

function withTimeout(promise, ms, label) {
  let t;
  const timeout = new Promise((_, reject) => {
    t = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
}

function normalizeMessages(messages) {
  return (Array.isArray(messages) ? messages : [])
    .filter((m) => m && typeof m.content === "string")
    .map((m) => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content }));
}

async function readError(res) {
  const t = await res.text().catch(() => "");
  return t.slice(0, 160);
}

async function callGemini(env, { system, messages, json: wantJson, fetchImpl }) {
  const model = providerModel(env, "gemini");
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const body = {
    contents: normalizeMessages(messages).map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts: [{ text: m.content }],
    })),
    generationConfig: { temperature: 0.3, ...(wantJson ? { responseMimeType: "application/json" } : {}) },
  };
  if (system) body.systemInstruction = { parts: [{ text: system }] };
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_API_KEY },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`gemini HTTP ${res.status}: ${await readError(res)}`);
  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  return parts.map((p) => p?.text || "").join("").trim();
}

async function callWorkersAi(env, { system, messages, json: wantJson }) {
  const model = providerModel(env, "workers-ai");
  const msgs = [];
  if (system) msgs.push({ role: "system", content: wantJson ? `${system}\nRespond with valid JSON only.` : system });
  msgs.push(...normalizeMessages(messages));
  const out = await env.AI.run(model, { messages: msgs, temperature: 0.3, max_tokens: 2048 });
  if (typeof out === "string") return out.trim();
  if (typeof out?.response === "string") return out.response.trim();
  if (out?.response && typeof out.response === "object") return JSON.stringify(out.response);
  const c = out?.choices?.[0]?.message?.content;
  return typeof c === "string" ? c.trim() : "";
}

async function callOpenAiCompatible(env, name, { system, messages, json: wantJson, fetchImpl }) {
  const cfg = {
    groq: { url: "https://api.groq.com/openai/v1/chat/completions", key: env.GROQ_API_KEY },
    openrouter: { url: "https://openrouter.ai/api/v1/chat/completions", key: env.OPENROUTER_API_KEY },
    openai: { url: `${(env.CF_AI_GATEWAY_URL || "https://api.openai.com/v1").replace(/\/+$/, "")}/chat/completions`, key: env.OPENAI_API_KEY },
    xai: { url: `${(env.XAI_BASE_URL || "https://api.x.ai/v1").replace(/\/+$/, "")}/chat/completions`, key: env.XAI_API_KEY },
  }[name];
  const msgs = [];
  if (system) msgs.push({ role: "system", content: system });
  msgs.push(...normalizeMessages(messages));
  const payload = { model: providerModel(env, name), temperature: 0.3, messages: msgs };
  if (wantJson) payload.response_format = { type: "json_object" };
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${cfg.key}` };
  if (name === "openrouter") {
    headers["HTTP-Referer"] = env.PUBLIC_APP_URL || "https://monados.medinatechlabs.net";
    headers["X-Title"] = "MonadBuilder+";
  }
  const res = await fetchImpl(cfg.url, { method: "POST", headers, body: JSON.stringify(payload) });
  if (!res.ok) throw new Error(`${name} HTTP ${res.status}: ${await readError(res)}`);
  const data = await res.json();
  const c = data?.choices?.[0]?.message?.content;
  return typeof c === "string" ? c.trim() : "";
}

/** Pull a JSON object out of a model answer (handles ```json fences and surrounding prose). */
export function extractJson(text) {
  const s = String(text || "").trim();
  try { return JSON.parse(s); } catch {}
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) { try { return JSON.parse(fenced[1].trim()); } catch {} }
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start !== -1 && end > start) { try { return JSON.parse(s.slice(start, end + 1)); } catch {} }
  throw new Error("model did not return valid JSON");
}

/**
 * Run a completion through the provider chain.
 * @returns {{ text: string, json?: any, provider: string, model: string, attempts: Array }}
 * @throws {AiUnavailableError} when no provider could answer.
 */
export async function runAiChain(env, { system = "", messages = [], json: wantJson = false } = {}, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const order = providerOrder(env);
  const configured = order.filter((n) => isProviderConfigured(env, n));
  if (configured.length === 0) {
    throw new AiUnavailableError(AI_UNAVAILABLE_MESSAGE, { reason: "not_configured" });
  }

  const budget = await loadBudget(env);
  const globalLimit = envInt(env.AI_DAILY_REQUEST_LIMIT, DEFAULT_DAILY_LIMIT);
  const attempts = [];

  for (const name of configured) {
    if (budget.total >= globalLimit) {
      attempts.push({ provider: name, skipped: "daily budget reached" });
      break;
    }
    if ((budget.providers[name] || 0) >= providerLimit(env, name)) {
      attempts.push({ provider: name, skipped: "provider daily limit reached" });
      continue;
    }

    budget.total += 1;
    budget.providers[name] = (budget.providers[name] || 0) + 1;
    await saveBudget(env, budget);

    try {
      const args = { system, messages, json: wantJson, fetchImpl };
      const call = name === "gemini"
        ? callGemini(env, args)
        : name === "workers-ai"
          ? callWorkersAi(env, args)
          : callOpenAiCompatible(env, name, args);
      const text = await withTimeout(call, envInt(env.AI_PROVIDER_TIMEOUT_MS, PROVIDER_TIMEOUT_MS), name);
      if (!text) throw new Error(`${name} returned an empty response`);
      const result = { text, provider: name, model: providerModel(env, name), attempts };
      if (wantJson) result.json = extractJson(text);
      attempts.push({ provider: name, ok: true });
      return result;
    } catch (err) {
      attempts.push({ provider: name, ok: false, error: String(err?.message || err).slice(0, 200) });
    }
  }

  const budgetHit = attempts.some((a) => a.skipped);
  const anyTried = attempts.some((a) => a.ok === false);
  if (budgetHit && !anyTried) {
    throw new AiUnavailableError(AI_BUDGET_MESSAGE, { reason: "budget", attempts });
  }
  throw new AiUnavailableError(AI_FAILED_MESSAGE, { reason: "all_failed", attempts });
}
