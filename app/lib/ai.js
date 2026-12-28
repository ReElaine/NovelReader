'use strict';
// 零依赖 AI API 客户端：支持 OpenAI 兼容（含 DeepSeek / Kimi / 豆包 / Ollama / 中转站）、Google Gemini 原生、Anthropic Claude 原生。
// API Key 与配置仅存储在阅读器本机数据目录（settings.json），绝不写入书库。
const { getProxyUrl, fetchWithProxy } = require('./proxy');
const { str } = require('./util');
const { isCloudMetadataHost } = require('./script-sandbox');

const AI_PROVIDERS = {
  openai: {
    label: 'OpenAI 兼容',
    defaultBaseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
  },
  gemini: {
    label: 'Google Gemini',
    defaultBaseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
  },
  anthropic: {
    label: 'Anthropic Claude',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514',
  },
};

function maskSecret(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.length <= 8) return '••••••';
  return `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

function isLocalHostUrl(urlStr) {
  try {
    const h = new URL(urlStr).hostname.toLowerCase();
    return h === 'localhost' || h === '127.0.0.1' || h === '::1' || h === '[::1]';
  } catch {
    return false;
  }
}

function normalizeAiConfig(raw = {}) {
  const provider = AI_PROVIDERS[raw.aiProvider || raw.provider] ? (raw.aiProvider || raw.provider) : 'openai';
  const def = AI_PROVIDERS[provider];
  const baseUrl = str(raw.aiBaseUrl ?? raw.baseUrl) || def.defaultBaseUrl;
  const model = str(raw.aiModel ?? raw.model);
  const apiKey = str(raw.aiApiKey ?? raw.apiKey);
  const webSearch = !!(raw.aiWebSearch ?? raw.webSearch);
  const tempNum = Number(raw.aiTemperature ?? raw.temperature);
  const temperature = Number.isFinite(tempNum) ? Math.min(1.5, Math.max(0, tempNum)) : 0.3;
  return { provider, baseUrl, model, apiKey, webSearch, temperature };
}

function validateAiConfig(cfg) {
  let u;
  try {
    u = new URL(cfg.baseUrl);
  } catch {
    throw Object.assign(new Error('AI 接口地址（Base URL）格式无效，请填写以 http:// 或 https:// 开头的完整地址'), { status: 400 });
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw Object.assign(new Error('AI 接口地址仅支持 http:// 或 https:// 协议'), { status: 400 });
  }
  if (isCloudMetadataHost(u.hostname)) {
    throw Object.assign(new Error('出于安全限制，禁止将 AI 接口指向云元数据服务地址'), { status: 403 });
  }
  if (!cfg.model) {
    throw Object.assign(new Error('请先填写模型名称（例如 gpt-4o-mini / deepseek-chat / gemini-2.5-flash）'), { status: 400 });
  }
  if (!cfg.apiKey && !isLocalHostUrl(cfg.baseUrl)) {
    throw Object.assign(new Error('请先在「设置 → AI 找书 API」填写 API Key（本地 Ollama/localhost 可留空）'), { status: 400 });
  }
  return u;
}

function buildRequest(cfg, { system, prompt, maxTokens = 4096 }) {
  const base = cfg.baseUrl.replace(/\/+$/, '');
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };

  if (cfg.provider === 'gemini') {
    const url = /\/models\/[^/]+:generateContent$/i.test(base)
      ? base
      : `${base}/models/${encodeURIComponent(cfg.model)}:generateContent`;
    if (cfg.apiKey) headers['x-goog-api-key'] = cfg.apiKey;
    const payload = {
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: cfg.temperature,
        maxOutputTokens: maxTokens,
      },
      ...(cfg.webSearch ? { tools: [{ google_search: {} }] } : {}),
    };
    return { url, headers, body: JSON.stringify(payload) };
  }

  if (cfg.provider === 'anthropic') {
    const url = /\/messages$/i.test(base) ? base : `${base}/messages`;
    if (cfg.apiKey) headers['x-api-key'] = cfg.apiKey;
    headers['anthropic-version'] = '2023-06-01';
    const payload = {
      model: cfg.model,
      max_tokens: maxTokens,
      temperature: cfg.temperature,
      ...(system ? { system } : {}),
      messages: [{ role: 'user', content: prompt }],
    };
    return { url, headers, body: JSON.stringify(payload) };
  }

  // OpenAI Chat Completions 兼容
  const url = /\/chat\/completions$/i.test(base) ? base : `${base}/chat/completions`;
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
  const messages = [];
  if (system) messages.push({ role: 'system', content: system });
  messages.push({ role: 'user', content: prompt });
  const payload = {
    model: cfg.model,
    messages,
    temperature: cfg.temperature,
    max_tokens: maxTokens,
  };
  return { url, headers, body: JSON.stringify(payload) };
}

function extractApiError(status, rawText) {
  let msg = '';
  try {
    const data = JSON.parse(rawText);
    msg = (data && data.error && (data.error.message || data.error.msg))
      || (data && (data.message || data.msg || data.detail))
      || '';
    if (typeof msg === 'object') msg = JSON.stringify(msg);
  } catch {
    msg = String(rawText || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
  }
  if (status === 401 || status === 403) return `API 鉴权失败（HTTP ${status}）：${msg || '请检查 API Key 是否有效'}`;
  if (status === 404) return `接口或模型不存在（HTTP 404）：${msg || '请检查 Base URL 和模型名称'}`;
  if (status === 429) return `请求频率或额度受限（HTTP 429）：${msg || '请稍后重试或检查账户余额'}`;
  return `AI 接口返回 HTTP ${status}${msg ? '：' + msg : ''}`;
}

function extractReplyText(provider, data) {
  if (!data || typeof data !== 'object') return '';
  if (provider === 'gemini') {
    const cand = Array.isArray(data.candidates) ? data.candidates[0] : null;
    const parts = cand && cand.content && Array.isArray(cand.content.parts) ? cand.content.parts : [];
    const text = parts.map((p) => (p && typeof p.text === 'string' && !p.thought ? p.text : '')).filter(Boolean).join('');
    if (!text && cand && cand.finishReason && cand.finishReason !== 'STOP') {
      throw Object.assign(new Error(`Gemini 未返回正文（finishReason: ${cand.finishReason}）`), { status: 502 });
    }
    return text;
  }
  if (provider === 'anthropic') {
    const blocks = Array.isArray(data.content) ? data.content : [];
    return blocks.filter((b) => b && b.type === 'text' && typeof b.text === 'string').map((b) => b.text).join('\n');
  }
  // OpenAI 兼容
  const choice = Array.isArray(data.choices) ? data.choices[0] : null;
  const msg = choice && (choice.message || choice.delta);
  if (!msg) return '';
  if (typeof msg.content === 'string') return msg.content;
  if (Array.isArray(msg.content)) {
    return msg.content.map((p) => (typeof p === 'string' ? p : (p && typeof p.text === 'string' ? p.text : ''))).filter(Boolean).join('\n');
  }
  return '';
}

async function postJson(url, { headers, body, timeoutMs = 90000, fetchImpl = null }) {
  if (typeof fetchImpl === 'function') {
    const res = await fetchImpl(url, { method: 'POST', headers, body, timeoutMs });
    return { status: res.status, text: typeof res.text === 'function' ? await res.text() : String(res.text || '') };
  }
  const isLocal = isLocalHostUrl(url);
  if (!isLocal && getProxyUrl()) {
    try {
      const pr = await fetchWithProxy(url, { method: 'POST', headers, body, timeoutMs, maxBytes: 8 * 1024 * 1024 });
      if (pr) return { status: pr.status, text: pr.buf.toString('utf8') };
    } catch { /* fallback to direct */ }
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method: 'POST', headers, body, redirect: 'follow', signal: ctrl.signal });
    const text = await res.text();
    return { status: res.status, text };
  } catch (e) {
    if (e && e.name === 'AbortError') throw Object.assign(new Error('AI 接口请求超时，请检查网络或代理设置'), { status: 504 });
    const cause = e && e.cause && (e.cause.code || e.cause.message);
    throw Object.assign(new Error(`连接 AI 接口失败${cause ? ` (${cause})` : ''}`), { status: 502 });
  } finally {
    clearTimeout(timer);
  }
}

async function callAi(rawCfg, { system = '', prompt = '', maxTokens = 4096, timeoutMs = 90000, fetchImpl = null } = {}) {
  const cfg = normalizeAiConfig(rawCfg);
  validateAiConfig(cfg);
  const req = buildRequest(cfg, { system, prompt, maxTokens });
  const t0 = Date.now();
  const res = await postJson(req.url, { headers: req.headers, body: req.body, timeoutMs, fetchImpl });
  const latencyMs = Date.now() - t0;
  if (res.status < 200 || res.status >= 300) {
    throw Object.assign(new Error(extractApiError(res.status, res.text)), { status: res.status >= 400 && res.status < 500 ? 400 : 502 });
  }
  let data;
  try {
    data = JSON.parse(res.text);
  } catch {
    throw Object.assign(new Error('AI 接口返回的不是有效的 JSON 响应，请检查 Base URL 是否正确'), { status: 502 });
  }
  const text = extractReplyText(cfg.provider, data).trim();
  if (!text) {
    throw Object.assign(new Error('AI 接口返回了空内容，请重试或更换模型'), { status: 502 });
  }
  return {
    text,
    provider: cfg.provider,
    model: cfg.model,
    latencyMs,
    usage: data.usage || data.usageMetadata || null,
  };
}

async function testAiConnection(rawCfg, { fetchImpl = null } = {}) {
  const out = await callAi(rawCfg, {
    system: 'You are a connectivity test.',
    prompt: 'Reply with OK.',
    maxTokens: 32,
    timeoutMs: 30000,
    fetchImpl,
  });
  return {
    ok: true,
    provider: out.provider,
    model: out.model,
    latencyMs: out.latencyMs,
    reply: out.text.slice(0, 60),
  };
}

module.exports = {
  AI_PROVIDERS,
  maskSecret,
  normalizeAiConfig,
  validateAiConfig,
  buildRequest,
  callAi,
  testAiConnection,
};
