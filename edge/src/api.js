/**
 * Workers-native /api/* handler for MonadBuilder+.
 * Uses Cloudflare KV (env.APP_KV) when bound, with an in-memory fallback
 * for local development or before KV is provisioned.
 */
import { json } from "./lib/http.js";
import { runAiChain, configuredProviders, getBudgetStatus, AiUnavailableError } from "./lib/providers.js";
import { STARTER_TEMPLATES, SEEDED_DEMO_PROJECT } from "./templates.js";

const PROJECTS_KEY = "mb:projects:v1";
const SESSION_COOKIE = "mb_session";
const OAUTH_STATE_COOKIE = "mb_oauth_state";
const MONAD_DEFAULT_RPC = "https://testnet-rpc.monad.xyz";
const MONAD_CHAIN_ID = 10143;

// In-memory fallback when APP_KV is not bound (e.g. local dev without KV)
let memoryProjects = null;

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

async function loadProjects(env) {
  if (env.APP_KV) {
    const raw = await env.APP_KV.get(PROJECTS_KEY, "json");
    if (Array.isArray(raw) && raw.length > 0) return raw;
    const initial = [clone(SEEDED_DEMO_PROJECT)];
    await env.APP_KV.put(PROJECTS_KEY, JSON.stringify(initial));
    return initial;
  }
  if (!memoryProjects) {
    memoryProjects = [clone(SEEDED_DEMO_PROJECT)];
  }
  return memoryProjects;
}

async function saveProjects(env, projects) {
  if (env.APP_KV) {
    await env.APP_KV.put(PROJECTS_KEY, JSON.stringify(projects));
  } else {
    memoryProjects = projects;
  }
}

// ── Cookies & HMAC session signing (Web Crypto, zero deps) ───────────────────

function parseCookies(request) {
  const header = request.headers.get("cookie") || "";
  const out = {};
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

function b64urlEncode(bytes) {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function b64urlDecode(str) {
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function signPayload(payloadObj, secret) {
  const enc = new TextEncoder();
  const payload = b64urlEncode(enc.encode(JSON.stringify(payloadObj)));
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return `${payload}.${b64urlEncode(new Uint8Array(sig))}`;
}

async function verifySession(token, secret) {
  if (!token || !secret) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const ok = await crypto.subtle.verify("HMAC", key, b64urlDecode(sig), enc.encode(payload));
  if (!ok) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(b64urlDecode(payload)));
    if (data.exp && Date.now() > data.exp) return null;
    return data.user || null;
  } catch {
    return null;
  }
}

async function getSessionUser(request, env) {
  const secret = env.SESSION_SECRET;
  if (!secret) return null;
  const cookies = parseCookies(request);
  return verifySession(cookies[SESSION_COOKIE], secret);
}

function cookieHeader(name, value, { maxAge = 604800, secure = true } = {}) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

// ── AI helper (provider chain: Gemini → Workers AI → Groq → OpenRouter → OpenAI → xAI) ──

async function callAiJson(env, systemPrompt, userPrompt) {
  const result = await runAiChain(env, {
    system: systemPrompt,
    messages: [{ role: "user", content: userPrompt }],
    json: true,
  });
  return result.json;
}

async function callAiText(env, systemPrompt, messages) {
  const result = await runAiChain(env, { system: systemPrompt, messages, json: false });
  return result.text;
}

function sseError(message, cors) {
  const body = `data: ${JSON.stringify({ error: message })}\n\ndata: ${JSON.stringify({ done: true })}\n\n`;
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
      ...cors,
    },
  });
}

function keywordRecommendTemplate(description, templates) {
  const q = String(description || "").toLowerCase();
  const list = Array.isArray(templates) && templates.length > 0 ? templates : STARTER_TEMPLATES;
  const rules = [
    { keys: ["poll", "vote", "dao", "survey", "proposal", "governance"], cat: "dao", reason: "Matches a group poll or voting workflow." },
    { keys: ["creator", "artist", "nft", "drop", "gallery", "bio", "showcase"], cat: "nft", reason: "Matches a creator page or visual showcase." },
    { keys: ["lesson", "quiz", "learn", "course", "teach", "tutorial", "education"], cat: "custom", reason: "Matches an interactive lesson and quiz page." },
    { keys: ["swap", "dex", "defi", "trade", "liquidity"], cat: "defi", reason: "Matches a token swap interface." },
    { keys: ["token", "launch", "coin", "supply"], cat: "token", reason: "Matches a token overview page." },
    { keys: ["portfolio", "wallet", "balance", "track", "activity"], cat: "portfolio", reason: "Matches a portfolio and activity tracker." },
  ];
  for (const r of rules) {
    if (r.keys.some((k) => q.includes(k))) {
      const hit = list.find((t) => t.category === r.cat);
      if (hit) return { templateId: hit.id, reason: r.reason };
    }
  }
  return { templateId: list[0].id, reason: "A versatile starter template you can customize in the editor." };
}

// ── Main /api/* router ───────────────────────────────────────────────────────

export async function handleApi(request, env, cors) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();
  const isHttps = url.protocol === "https:";

  // 1. Health
  if (path === "/api/health" && method === "GET") {
    return json(
      {
        ok: true,
        status: "ok",
        service: "MonadBuilder+ Edge API",
        storage: env.APP_KV ? "kv" : "memory",
        aiConfigured: configuredProviders(env).length > 0,
        aiProviders: configuredProviders(env),
        authConfigured: Boolean(env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET && env.SESSION_SECRET),
      },
      200,
      cors,
    );
  }

  // 2. Auth
  if (path === "/api/auth/me" && method === "GET") {
    const user = await getSessionUser(request, env);
    if (!user) {
      return json({ authenticated: false, user: null }, 401, cors);
    }
    return json({ authenticated: true, user }, 200, cors);
  }

  if (path === "/api/auth/logout" && method === "POST") {
    return json(
      { ok: true },
      200,
      {
        ...cors,
        "Set-Cookie": cookieHeader(SESSION_COOKIE, "", { maxAge: 0, secure: isHttps }),
      },
    );
  }

  if (path === "/api/auth/github" && method === "GET") {
    if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET || !env.SESSION_SECRET) {
      return json(
        {
          error: "GitHub OAuth is not configured on this deployment.",
          required: ["GITHUB_CLIENT_ID", "GITHUB_CLIENT_SECRET", "SESSION_SECRET"],
        },
        503,
        cors,
      );
    }
    const baseUrl = (env.PUBLIC_APP_URL || url.origin).replace(/\/+$/, "");
    const redirectUri = `${baseUrl}/api/auth/github/callback`;
    const state = crypto.randomUUID();
    const params = new URLSearchParams({
      client_id: env.GITHUB_CLIENT_ID,
      redirect_uri: redirectUri,
      scope: "read:user user:email",
      state,
    });
    return new Response(null, {
      status: 302,
      headers: {
        Location: `https://github.com/login/oauth/authorize?${params.toString()}`,
        "Set-Cookie": cookieHeader(OAUTH_STATE_COOKIE, state, { maxAge: 600, secure: isHttps }),
        ...cors,
      },
    });
  }

  if (path === "/api/auth/github/callback" && method === "GET") {
    const baseUrl = (env.PUBLIC_APP_URL || url.origin).replace(/\/+$/, "");
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const cookies = parseCookies(request);

    if (!code || !state || state !== cookies[OAUTH_STATE_COOKIE] || !env.SESSION_SECRET) {
      return Response.redirect(`${baseUrl}/?auth=error&reason=state_mismatch`, 302);
    }
    try {
      const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({
          client_id: env.GITHUB_CLIENT_ID,
          client_secret: env.GITHUB_CLIENT_SECRET,
          code,
          redirect_uri: `${baseUrl}/api/auth/github/callback`,
        }),
      });
      const tokenData = await tokenRes.json();
      if (!tokenRes.ok || !tokenData.access_token) {
        return Response.redirect(`${baseUrl}/?auth=error&reason=token_exchange`, 302);
      }
      const userRes = await fetch("https://api.github.com/user", {
        headers: { Authorization: `Bearer ${tokenData.access_token}`, "User-Agent": "MonadBuilder+" },
      });
      if (!userRes.ok) {
        return Response.redirect(`${baseUrl}/?auth=error&reason=user_fetch`, 302);
      }
      const ghUser = await userRes.json();
      const user = {
        id: ghUser.id,
        login: ghUser.login,
        name: ghUser.name || ghUser.login,
        avatarUrl: ghUser.avatar_url || "",
        email: ghUser.email || null,
        provider: "github",
      };
      const sessionToken = await signPayload(
        { user, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 },
        env.SESSION_SECRET,
      );
      const headers = new Headers({ Location: `${baseUrl}/dashboard?auth=success` });
      headers.append("Set-Cookie", cookieHeader(SESSION_COOKIE, sessionToken, { maxAge: 604800, secure: isHttps }));
      headers.append("Set-Cookie", cookieHeader(OAUTH_STATE_COOKIE, "", { maxAge: 0, secure: isHttps }));
      return new Response(null, { status: 302, headers });
    } catch {
      return Response.redirect(`${baseUrl}/?auth=error&reason=server`, 302);
    }
  }

  // 3. Templates
  if (path === "/api/templates" && method === "GET") {
    const category = url.searchParams.get("category");
    const list = category
      ? STARTER_TEMPLATES.filter((t) => t.category === category)
      : STARTER_TEMPLATES;
    return json(list, 200, cors);
  }

  const tplMatch = path.match(/^\/api\/templates\/(\d+)$/);
  if (tplMatch && method === "GET") {
    const id = Number(tplMatch[1]);
    const tpl = STARTER_TEMPLATES.find((t) => t.id === id);
    if (!tpl) return json({ error: "Template not found" }, 404, cors);
    return json(tpl, 200, cors);
  }

  // 4. Projects
  if (path === "/api/projects" && method === "GET") {
    const projects = await loadProjects(env);
    const sorted = [...projects].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return json(sorted, 200, cors);
  }

  if (path === "/api/projects" && method === "POST") {
    const body = await request.json().catch(() => null);
    if (!body || typeof body.name !== "string" || !body.name.trim()) {
      return json({ error: "Project name is required" }, 400, cors);
    }
    const projects = await loadProjects(env);
    const user = await getSessionUser(request, env);
    const nextId = projects.reduce((max, p) => Math.max(max, Number(p.id) || 0), 7) + 1;
    const templateId = body.templateId != null ? Number(body.templateId) : null;
    const template = templateId ? STARTER_TEMPLATES.find((t) => t.id === templateId) : null;
    const now = new Date().toISOString();

    const project = {
      id: nextId,
      name: body.name.trim(),
      description: typeof body.description === "string" ? body.description : "",
      templateId,
      components: Array.isArray(body.components)
        ? body.components
        : template
          ? clone(template.components)
          : [],
      theme: body.theme && typeof body.theme === "object"
        ? body.theme
        : { primaryColor: "#836EF9", backgroundColor: "#0a0a0f", fontFamily: "Inter" },
      status: "draft",
      publishedSlug: null,
      contractAddress: null,
      deployTxHash: null,
      ownerId: user ? String(user.id) : null,
      createdAt: now,
      updatedAt: now,
    };
    projects.push(project);
    await saveProjects(env, projects);
    return json(project, 201, cors);
  }

  const projAction = path.match(/^\/api\/projects\/(\d+)(?:\/(publish|unpublish))?$/);
  if (projAction) {
    const id = Number(projAction[1]);
    const action = projAction[2] || null;
    const projects = await loadProjects(env);
    const idx = projects.findIndex((p) => Number(p.id) === id);
    if (idx === -1) return json({ error: "Project not found" }, 404, cors);

    if (!action && method === "GET") {
      return json(projects[idx], 200, cors);
    }

    // Enforce ownership when a project belongs to a signed-in user
    const existing = projects[idx];
    if (existing.ownerId) {
      const user = await getSessionUser(request, env);
      if (!user || String(user.id) !== String(existing.ownerId)) {
        return json({ error: "Forbidden: you do not own this project" }, 403, cors);
      }
    }

    if (!action && method === "PUT") {
      const body = await request.json().catch(() => ({}));
      const updated = {
        ...existing,
        name: typeof body.name === "string" ? body.name : existing.name,
        description: typeof body.description === "string" ? body.description : existing.description,
        components: Array.isArray(body.components) ? body.components : existing.components,
        theme: body.theme && typeof body.theme === "object" ? body.theme : existing.theme,
        updatedAt: new Date().toISOString(),
      };
      projects[idx] = updated;
      await saveProjects(env, projects);
      return json(updated, 200, cors);
    }

    if (!action && method === "DELETE") {
      projects.splice(idx, 1);
      await saveProjects(env, projects);
      return new Response(null, { status: 204, headers: cors });
    }

    if (action === "publish" && method === "POST") {
      const body = await request.json().catch(() => ({}));
      const slug = existing.publishedSlug || `app-${id}-${Date.now().toString(36)}`;
      const updated = {
        ...existing,
        status: "published",
        publishedSlug: slug,
        contractAddress: typeof body.contractAddress === "string" ? body.contractAddress : existing.contractAddress,
        deployTxHash: typeof body.deployTxHash === "string" ? body.deployTxHash : existing.deployTxHash,
        updatedAt: new Date().toISOString(),
      };
      projects[idx] = updated;
      await saveProjects(env, projects);
      return json(updated, 200, cors);
    }

    if (action === "unpublish" && method === "POST") {
      const updated = {
        ...existing,
        status: "draft",
        updatedAt: new Date().toISOString(),
      };
      projects[idx] = updated;
      await saveProjects(env, projects);
      return json(updated, 200, cors);
    }
  }

  // 5. Stats
  if (path === "/api/stats" && method === "GET") {
    const projects = await loadProjects(env);
    const sorted = [...projects].sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
    return json(
      {
        totalProjects: projects.length,
        publishedProjects: projects.filter((p) => p.status === "published").length,
        draftProjects: projects.filter((p) => p.status === "draft").length,
        totalTemplates: STARTER_TEMPLATES.length,
        recentProjects: sorted.slice(0, 5),
      },
      200,
      cors,
    );
  }

  // 6. Live Monad Testnet chain block
  if (path === "/api/chain/block" && method === "GET") {
    const rpc = env.MONAD_RPC_URL || MONAD_DEFAULT_RPC;
    try {
      const res = await fetch(rpc, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_blockNumber", params: [] }),
      });
      const data = await res.json();
      const blockNumber = data?.result ? parseInt(data.result, 16) : null;
      return json(
        {
          ok: blockNumber !== null,
          blockNumber,
          chainId: MONAD_CHAIN_ID,
          network: "Monad Testnet",
          fetchedAt: new Date().toISOString(),
        },
        200,
        { ...cors, "Cache-Control": "no-store" },
      );
    } catch {
      return json({ ok: false, blockNumber: null, chainId: MONAD_CHAIN_ID, network: "Monad Testnet" }, 200, cors);
    }
  }

  // 7. Workspace (Cloudflare Workers edge-safe response, no Replit stub)
  if (path === "/api/workspace" || path === "/api/workspace/files") {
    return json(
      {
        ok: true,
        mode: "edge-readonly",
        runtime: "cloudflare-workers",
        notice: "Interactive Python execution is not available on Cloudflare Workers edge. Use the visual Builder and Templates to create apps.",
        files: [
          { name: "README.md", type: "file", path: "README.md", size: 256 },
        ],
      },
      200,
      cors,
    );
  }
  if (path.startsWith("/api/workspace/")) {
    return json(
      {
        ok: false,
        error: "Code workspace execution is not enabled on Cloudflare Workers edge.",
      },
      503,
      cors,
    );
  }

  // 8. AI endpoints (gated behind OPENAI_API_KEY / XAI_API_KEY)
  if (path === "/api/ai/budget" && method === "GET") {
    const status = await getBudgetStatus(env);
    return json(
      {
        ok: true,
        configured: status.configuredProviders.length > 0,
        // Provider names only — keys are never included.
        configuredProviders: status.configuredProviders,
        providerOrder: status.order,
        providers: status.providers.map((p) => ({
          name: p.name,
          configured: p.configured,
          model: p.model,
          usedToday: p.usedToday,
          dailyLimit: p.dailyLimit,
        })),
        callCount: status.callCount,
        limit: status.limit,
        remaining: status.remaining,
        warnThreshold: status.warnThreshold,
        secondsUntilReset: status.secondsUntilReset,
        storage: status.storage,
        day: status.day,
      },
      200,
      cors,
    );
  }

  if (path === "/api/ai/recommend-template" && method === "POST") {
    const body = await request.json().catch(() => ({}));
    const rec = keywordRecommendTemplate(body.description, body.templates);
    return json({ ok: true, ...rec }, 200, cors);
  }

  if (path === "/api/ai/chat" && method === "POST") {
    const body = await request.json().catch(() => ({}));
    try {
      const text = await callAiText(
        env,
        `You are the MonadBuilder+ assistant. ${body.context || ""}`,
        Array.isArray(body.messages) ? body.messages : [],
      );
      const sse = `data: ${JSON.stringify({ content: text })}\n\ndata: ${JSON.stringify({ done: true })}\n\n`;
      return new Response(sse, {
        status: 200,
        headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache", ...cors },
      });
    } catch (err) {
      return sseError(String(err?.message || err), cors);
    }
  }

  if ((path === "/api/ai/analyze" || path === "/api/ai/audit-dapp") && method === "POST") {
    const body = await request.json().catch(() => ({}));
    try {
      const text = await callAiText(
        env,
        `Analyze the user's ${body.type || "dapp"} concisely.`,
        [{ role: "user", content: typeof body.data === "string" ? body.data : JSON.stringify({ projectName: body.projectName, components: body.components, data: body.data }) }],
      );
      const sse = `data: ${JSON.stringify({ content: text })}\n\ndata: ${JSON.stringify({ done: true })}\n\n`;
      return new Response(sse, {
        status: 200,
        headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache", ...cors },
      });
    } catch (err) {
      return sseError(String(err?.message || err), cors);
    }
  }

  if (path === "/api/ai/build-dapp" && method === "POST") {
    const body = await request.json().catch(() => ({}));
    try {
      const result = await callAiJson(env,
        'Return JSON: { "name": string, "description": string, "enrichedPrompt": string, "components": [{ "id": string, "type": "hero-section"|"heading"|"paragraph"|"button"|"card"|"stats-row"|"dao-vote"|"nft-gallery"|"learn-card"|"quiz-widget"|"reward-badge"|"wallet-connect"|"token-swap"|"token-balance"|"price-chart", "props": object, "order": number }] }',
        String(body.prompt || body.idea || ""),
      );
      return json({ ok: true, projectName: result.projectName || result.name || "AI Generated App", warnings: [], ...result }, 200, cors);
    } catch (err) {
      if (err instanceof AiUnavailableError) return json({ ok: false, error: err.message, reason: err.reason }, 503, cors);
      return json({ ok: false, error: String(err?.message || err) }, 502, cors);
    }
  }

  if ((path === "/api/ai/generate-component" || path === "/api/ai/refine-dapp" || path === "/api/ai/script") && method === "POST") {
    const body = await request.json().catch(() => ({}));
    try {
      const result = await callAiJson(env,
        "Return valid JSON matching the requested MonadBuilder+ schema.",
        JSON.stringify(body),
      );
      return json({ ok: true, warnings: [], ...result }, 200, cors);
    } catch (err) {
      if (err instanceof AiUnavailableError) return json({ ok: false, error: err.message, reason: err.reason }, 503, cors);
      return json({ ok: false, error: String(err?.message || err) }, 502, cors);
    }
  }

  // 9. Wallets (never store plaintext private keys on the server)
  if (path === "/api/wallets" && method === "GET") {
    return json([], 200, cors);
  }
  if (path === "/api/wallets/seed-agents" && method === "POST") {
    return json({ ok: true, seeded: 0 }, 200, cors);
  }
  if (path === "/api/wallets/generate" && method === "POST") {
    return json(
      {
        error: "Server-side custodial wallet generation is disabled for security. Connect your own wallet (e.g. MetaMask) when you want to test on-chain.",
      },
      501,
      cors,
    );
  }

  // 10. Merkl proxy graceful fallback
  if (path === "/api/proxy/merkl" && method === "GET") {
    return json({ ok: true, opportunities: [] }, 200, cors);
  }

  return json({ ok: false, error: "API route not found", path }, 404, cors);
}
