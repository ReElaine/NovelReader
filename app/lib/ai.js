'use strict';
// 零依赖 AI API 客户端：支持 OpenAI 兼容（含 DeepSeek / Kimi / 豆包 / Ollama / 中转站）、Google Gemini 原生、Google Vertex AI（GCP 服务账号 JSON / OAuth2）、Anthropic Claude 原生。
// API Key / 服务账号私钥与配置仅存储在阅读器本机数据目录（settings.json），绝不写入书库。
const crypto = require('crypto');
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
  vertex: {
    label: 'Google Vertex AI (GCP)',
    defaultBaseUrl: 'https://aiplatform.googleapis.com/v1',
    defaultModel: 'gemini-4-carbon',
  },
  anthropic: {
    label: 'Anthropic Claude',
    defaultBaseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-20250514',
  },
};

const VERTEX_ALLOWED_TOKEN_URIS = new Set([
  'https://oauth2.googleapis.com/token',
  'https://accounts.google.com/o/oauth2/token',
]);

const VERTEX_DEFAULT_MODELS = [
  { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon（四代旗舰 · 深度联网检索）' },
  { id: 'gemini-4-neon', label: 'Gemini 4 Neon（四代主力）' },
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen（四代快速）' },
  { id: 'gemini-3.1-pro-preview', label: 'Gemini 3.1 Pro Preview（三代旗舰）' },
  { id: 'gemini-3-flash-preview', label: 'Gemini 3 Flash Preview（三代轻量）' },
  { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
  { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
];

const vertexTokenCache = new Map();

function tryParseServiceAccount(raw) {
  const s = String(raw || '').trim();
  if (!s.startsWith('{')) return null;
  try {
    const obj = JSON.parse(s);
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
    if (!obj.client_email && !obj.private_key && obj.type !== 'service_account') return null;
    return obj;
  } catch {
    return null;
  }
}

function parseServiceAccountStrict(raw) {
  const sa = tryParseServiceAccount(raw);
  if (!sa) {
    throw Object.assign(new Error('请导入或粘贴有效的 GCP 服务账号 JSON 文件（需包含 project_id、client_email、private_key）'), { status: 400 });
  }
  const clientEmail = str(sa.client_email);
  const privateKey = String(sa.private_key || '').replace(/\\n/g, '\n').trim();
  const projectId = str(sa.project_id);
  const rawTokenUri = str(sa.token_uri) || 'https://oauth2.googleapis.com/token';
  if (!clientEmail || !clientEmail.includes('@')) {
    throw Object.assign(new Error('服务账号 JSON 缺少有效的 client_email'), { status: 400 });
  }
  if (!privateKey || !/BEGIN [A-Z ]*PRIVATE KEY/.test(privateKey)) {
    throw Object.assign(new Error('服务账号 JSON 缺少有效的 private_key'), { status: 400 });
  }
  if (!VERTEX_ALLOWED_TOKEN_URIS.has(rawTokenUri)) {
    throw Object.assign(new Error(`出于安全限制，服务账号 token_uri 仅允许 Google 官方地址（${rawTokenUri}）`), { status: 400 });
  }
  return {
    projectId,
    clientEmail,
    privateKey,
    privateKeyId: str(sa.private_key_id),
    tokenUri: rawTokenUri,
  };
}

function isAllowedVertexHost(hostname) {
  const h = String(hostname || '').toLowerCase();
  return h === 'aiplatform.googleapis.com'
    || h.endsWith('-aiplatform.googleapis.com')
    || h === 'localhost'
    || h === '127.0.0.1'
    || h === '::1'
    || h === '[::1]';
}

function b64url(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), 'utf8');
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function signServiceAccountJwt(sa, nowSec = Math.floor(Date.now() / 1000)) {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT', ...(sa.privateKeyId ? { kid: sa.privateKeyId } : {}) }));
  const claims = b64url(JSON.stringify({
    iss: sa.clientEmail,
    scope: 'https://www.googleapis.com/auth/cloud-platform',
    aud: sa.tokenUri,
    iat: nowSec,
    exp: nowSec + 3600,
  }));
  const unsigned = `${header}.${claims}`;
  let sig;
  try {
    const signer = crypto.createSign('RSA-SHA256');
    signer.update(unsigned);
    signer.end();
    sig = signer.sign(sa.privateKey);
  } catch (e) {
    throw Object.assign(new Error('服务账号 private_key 签名失败，请确认导入的是完整的 GCP JSON 密钥文件：' + e.message), { status: 400 });
  }
  return `${unsigned}.${b64url(sig)}`;
}

function isExpressApiKey(rawKey) {
  const s = String(rawKey || '').trim();
  return /^AQ\.|^AIza/i.test(s);
}

async function getVertexAccessToken(rawKey, { fetchImpl = null } = {}) {
  const s = String(rawKey || '').trim();
  if (isExpressApiKey(s)) {
    return { token: '', apiKey: s, projectId: '', express: true };
  }
  if (s && !s.startsWith('{')) {
    return { token: s, apiKey: '', projectId: '', express: false };
  }
  const sa = parseServiceAccountStrict(s);
  const cacheKey = crypto.createHash('sha256')
    .update(`${sa.clientEmail}\0${sa.privateKeyId}\0${sa.tokenUri}\0${sa.privateKey.slice(0, 80)}`)
    .digest('hex');
  const cached = vertexTokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now() + 60000) {
    return { token: cached.token, apiKey: '', projectId: sa.projectId, express: false };
  }
  const assertion = signServiceAccountJwt(sa);
  const body = `grant_type=${encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer')}&assertion=${encodeURIComponent(assertion)}`;
  const res = await requestJson(sa.tokenUri, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body,
    timeoutMs: 25000,
    fetchImpl,
  });
  if (res.status < 200 || res.status >= 300) {
    throw Object.assign(new Error('获取 Google Cloud OAuth2 令牌失败：' + extractApiError(res.status, res.text)), { status: res.status >= 400 && res.status < 500 ? 400 : 502 });
  }
  let data;
  try { data = JSON.parse(res.text); } catch {
    throw Object.assign(new Error('Google OAuth2 接口返回的不是有效 JSON'), { status: 502 });
  }
  const token = str(data && data.access_token);
  if (!token) throw Object.assign(new Error('Google OAuth2 未返回 access_token'), { status: 502 });
  const ttlSec = Math.max(60, Number(data.expires_in) || 3600);
  vertexTokenCache.set(cacheKey, { token, expiresAt: Date.now() + ttlSec * 1000 });
  if (vertexTokenCache.size > 16) vertexTokenCache.delete(vertexTokenCache.keys().next().value);
  return { token, apiKey: '', projectId: sa.projectId, express: false };
}

function resolveVertexModelUrl(baseUrl, model, projectId, { express = false } = {}) {
  let base = String(baseUrl || AI_PROVIDERS.vertex.defaultBaseUrl).trim().replace(/\/+$/, '');
  if (projectId) base = base.replace(/\{project(?:_id)?\}/gi, encodeURIComponent(projectId));
  if (/\/models\/[^/]+:generateContent$/i.test(base)) return base;
  if (/\/publishers\/google$/i.test(base)) return `${base}/models/${encodeURIComponent(model)}:generateContent`;
  if (/\/projects\/[^/]+\/locations\/[^/]+$/i.test(base)) {
    return `${base}/publishers/google/models/${encodeURIComponent(model)}:generateContent`;
  }
  if (express) {
    const root = /\/v\d+(?:beta\d*)?$/i.test(base) ? base : `${base}/v1`;
    return `${root}/publishers/google/models/${encodeURIComponent(model)}:generateContent`;
  }
  if (!projectId) {
    throw Object.assign(new Error('Vertex AI 缺少 GCP 项目 ID（project_id），请导入完整的服务账号 JSON 或在接口地址中填入 /projects/<项目ID>/locations/global'), { status: 400 });
  }
  let location = 'global';
  try {
    const host = new URL(base).hostname.toLowerCase();
    const m = /^([a-z0-9-]+)-aiplatform\.googleapis\.com$/i.exec(host);
    if (m && m[1]) location = m[1];
  } catch { /* keep global */ }
  const root = /\/v\d+(?:beta\d*)?$/i.test(base) ? base : `${base}/v1`;
  return `${root}/projects/${encodeURIComponent(projectId)}/locations/${encodeURIComponent(location)}/publishers/google/models/${encodeURIComponent(model)}:generateContent`;
}

function maskSecret(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  const sa = tryParseServiceAccount(s);
  if (sa) {
    const email = str(sa.client_email);
    const proj = str(sa.project_id);
    if (email) {
      const [user, dom] = email.split('@');
      const shortUser = user.length > 10 ? `${user.slice(0, 6)}…` : user;
      return `GCP 服务账号 · ${shortUser}@${dom ? dom.slice(0, 12) + '…' : ''}${proj ? ` (${proj})` : ''}`;
    }
    return 'GCP 服务账号 JSON';
  }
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

function validateAiConfig(cfg, { requireModel = true } = {}) {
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
  if (cfg.provider === 'vertex' && !isAllowedVertexHost(u.hostname)) {
    throw Object.assign(new Error('出于安全限制，Vertex AI（服务账号 OAuth2）接口地址仅允许 Google 官方 aiplatform.googleapis.com 域名'), { status: 400 });
  }
  if (requireModel && !cfg.model) {
    throw Object.assign(new Error('请先填写模型名称（例如 gpt-4o-mini / deepseek-chat / gemini-2.5-flash）'), { status: 400 });
  }
  if (!cfg.apiKey && !isLocalHostUrl(cfg.baseUrl)) {
    throw Object.assign(new Error(cfg.provider === 'vertex'
      ? '请先导入 GCP 服务账号 JSON 文件（设置 → AI 找书接口）'
      : '请先在「设置 → AI 找书接口」填写 API Key（本地 Ollama/localhost 可留空）'), { status: 400 });
  }
  if (cfg.provider === 'vertex' && cfg.apiKey && cfg.apiKey.trim().startsWith('{')) {
    parseServiceAccountStrict(cfg.apiKey);
  }
  return u;
}

function buildModelsRequest(cfg) {
  let base = cfg.baseUrl.replace(/\/+$/, '');
  const headers = { Accept: 'application/json' };

  if (cfg.provider === 'gemini') {
    base = base.replace(/\/models\/[^/]+:generateContent$/i, '');
    const u = new URL(`${base}/models`);
    if (!u.searchParams.has('pageSize')) u.searchParams.set('pageSize', '100');
    if (cfg.apiKey) headers['x-goog-api-key'] = cfg.apiKey;
    return { url: u.href, headers };
  }

  if (cfg.provider === 'anthropic') {
    base = base.replace(/\/messages$/i, '');
    const u = new URL(`${base}/models`);
    if (!u.searchParams.has('limit')) u.searchParams.set('limit', '100');
    if (cfg.apiKey) headers['x-api-key'] = cfg.apiKey;
    headers['anthropic-version'] = '2023-06-01';
    return { url: u.href, headers };
  }

  base = base.replace(/\/chat\/completions$/i, '');
  const url = /\/models$/i.test(base) ? base : `${base}/models`;
  if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
  return { url, headers };
}

const NON_CHAT_MODEL_RE = /(?:^|[-/_:])(embedding|text-embedding|whisper|tts|dall-e|moderation|omni-moderation|transcribe|imagen|veo|aqa|babbage|davinci)(?:$|[-/_:\d])/i;

function parseModelsResponse(provider, data) {
  const seen = new Set();
  const out = [];
  const push = (id, label = '') => {
    const cleanId = str(id);
    if (!cleanId || seen.has(cleanId)) return;
    seen.add(cleanId);
    const cleanLabel = str(label);
    out.push({ id: cleanId, ...(cleanLabel && cleanLabel !== cleanId ? { label: cleanLabel } : {}) });
  };

  if (provider === 'gemini') {
    const list = Array.isArray(data && data.models) ? data.models : (Array.isArray(data && data.data) ? data.data : []);
    for (const m of list) {
      if (!m || typeof m !== 'object') continue;
      if (Array.isArray(m.supportedGenerationMethods) && m.supportedGenerationMethods.length && !m.supportedGenerationMethods.includes('generateContent')) {
        continue;
      }
      const id = str(m.name || m.id).replace(/^models\//i, '');
      if (!id || NON_CHAT_MODEL_RE.test(id)) continue;
      push(id, m.displayName || m.display_name || '');
    }
    const gemRank = (id) => {
      const ver = /gemini-(\d+(?:\.\d+)?)/i.exec(id);
      const vNum = ver ? Number(ver[1]) : 0;
      const isFlash = /flash/i.test(id) ? 0.2 : 0;
      const isPro = /pro/i.test(id) ? 0.15 : 0;
      const isPreview = /exp|preview|latest/i.test(id) ? -0.02 : 0.05;
      return vNum * 10 + isFlash + isPro + isPreview;
    };
    out.sort((a, b) => (gemRank(b.id) - gemRank(a.id)) || a.id.localeCompare(b.id));
    return out.slice(0, 200);
  }

  const rawList = Array.isArray(data && data.data)
    ? data.data
    : (Array.isArray(data && data.models) ? data.models : (Array.isArray(data) ? data : []));
  const all = [];
  for (const m of rawList) {
    if (typeof m === 'string') { all.push({ id: m, label: '' }); continue; }
    if (!m || typeof m !== 'object') continue;
    const id = str(m.id || m.name || m.model);
    if (id) all.push({ id, label: str(m.display_name || m.displayName || '') });
  }
  const chatOnly = all.filter((m) => !NON_CHAT_MODEL_RE.test(m.id));
  const picked = chatOnly.length ? chatOnly : all;
  for (const m of picked) push(m.id, m.label);
  if (provider === 'openai') {
    out.sort((a, b) => a.id.localeCompare(b.id));
  }
  return out.slice(0, 200);
}

function buildRequest(cfg, { system, prompt, maxTokens = 8192, accessToken = '', projectId = '', express = false }) {
  const base = cfg.baseUrl.replace(/\/+$/, '');
  const headers = { 'Content-Type': 'application/json', Accept: 'application/json' };

  if (cfg.provider === 'vertex') {
    const sa = tryParseServiceAccount(cfg.apiKey);
    const isExp = express || isExpressApiKey(cfg.apiKey);
    const pid = str(projectId) || (sa && str(sa.project_id)) || '';
    const url = resolveVertexModelUrl(base, cfg.model, pid, { express: isExp });
    if (isExp && cfg.apiKey) headers['x-goog-api-key'] = cfg.apiKey;
    else if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
    const payload = {
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: cfg.temperature,
        maxOutputTokens: maxTokens,
      },
      ...(cfg.webSearch ? { tools: [{ googleSearch: {} }] } : {}),
    };
    return { url, headers, body: JSON.stringify(payload) };
  }

  if (cfg.provider === 'gemini') {
    const url = /\/models\/[^/]+:generateContent$/i.test(base)
      ? base
      : `${base}/models/${encodeURIComponent(cfg.model)}:generateContent`;
    if (cfg.apiKey) headers['x-goog-api-key'] = cfg.apiKey;
    const isVertexEndpoint = /(?:^|\/\/)(?:[a-z0-9-]+-)?aiplatform\.googleapis\.com(?:\/|$)/i.test(base);
    const searchTool = isVertexEndpoint ? { googleSearch: {} } : { google_search: {} };
    const payload = {
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: cfg.temperature,
        maxOutputTokens: maxTokens,
      },
      ...(cfg.webSearch ? { tools: [searchTool] } : {}),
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
  if (status === 429) return `请求频率或并发额度受限（HTTP 429）：${msg || '请稍后重试或切换其他模型'}`;
  return `AI 接口返回 HTTP ${status}${msg ? '：' + msg : ''}`;
}

function extractReplyText(provider, data) {
  if (!data || typeof data !== 'object') return '';
  if (provider === 'gemini' || provider === 'vertex') {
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

async function requestJson(url, { method = 'POST', headers, body, timeoutMs = 180000, fetchImpl = null }) {
  if (typeof fetchImpl === 'function') {
    const res = await fetchImpl(url, { method, headers, ...(body !== undefined ? { body } : {}), timeoutMs });
    return { status: res.status, text: typeof res.text === 'function' ? await res.text() : String(res.text || '') };
  }
  const isLocal = isLocalHostUrl(url);
  if (!isLocal && getProxyUrl({ fresh: true })) {
    try {
      const pr = await fetchWithProxy(url, {
        method,
        headers,
        ...(body !== undefined ? { body } : {}),
        timeoutMs,
        idleTimeoutMs: timeoutMs,
        maxBytes: 8 * 1024 * 1024,
        freshProxy: true,
      });
      if (pr) return { status: pr.status, text: pr.buf.toString('utf8') };
    } catch (e) {
      // 仅在本地代理端口本身连不上（例如代理软件已关闭）时回退直连；
      // 代理已连上但在请求过程中超时或断连，必须直接报错，不能静默切回直连
      if (!e || !e.isProxyConnectError) {
        if (e && e.code === 'ETIMEDOUT') {
          throw Object.assign(new Error(`AI 接口请求超时（超过 ${Math.round(timeoutMs / 1000)} 秒未返回），思考或联网模型耗时较长，请重试或切换更轻量的模型`), { status: 504 });
        }
        throw Object.assign(new Error(`经代理连接 AI 接口失败：${(e && e.message) || '未知错误'}`), { status: 502 });
      }
    }
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { method, headers, ...(body !== undefined ? { body } : {}), redirect: 'follow', signal: ctrl.signal });
    const text = await res.text();
    return { status: res.status, text };
  } catch (e) {
    if (e && e.name === 'AbortError') throw Object.assign(new Error(`AI 接口请求超时（超过 ${Math.round(timeoutMs / 1000)} 秒未返回），请检查网络或代理设置`), { status: 504 });
    const cause = e && e.cause && (e.cause.code || e.cause.message);
    throw Object.assign(new Error(`连接 AI 接口失败${cause ? ` (${cause})` : ''}`), { status: 502 });
  } finally {
    clearTimeout(timer);
  }
}

async function listAiModels(rawCfg, { fetchImpl = null } = {}) {
  const cfg = normalizeAiConfig(rawCfg);
  validateAiConfig(cfg, { requireModel: false });
  const t0 = Date.now();
  if (cfg.provider === 'vertex') {
    const auth = await getVertexAccessToken(cfg.apiKey, { fetchImpl });
    const latencyMs = Date.now() - t0;
    // Vertex AI 官方 publisher 模型目录不开放标准 REST list，返回常用 Vertex Gemini 模型列表
    return {
      ok: true,
      provider: cfg.provider,
      projectId: auth.projectId,
      models: VERTEX_DEFAULT_MODELS.map((m) => ({ ...m })),
      count: VERTEX_DEFAULT_MODELS.length,
      latencyMs,
      verifiedAuth: !!auth.token,
    };
  }
  const req = buildModelsRequest(cfg);
  const res = await requestJson(req.url, { method: 'GET', headers: req.headers, timeoutMs: 25000, fetchImpl });
  const latencyMs = Date.now() - t0;
  if (res.status < 200 || res.status >= 300) {
    if (res.status === 404) {
      throw Object.assign(new Error('当前接口不支持自动获取模型列表（HTTP 404），请手动填写模型名称'), { status: 400 });
    }
    throw Object.assign(new Error(extractApiError(res.status, res.text)), { status: res.status >= 400 && res.status < 500 ? 400 : 502 });
  }
  let data;
  try {
    data = JSON.parse(res.text);
  } catch {
    throw Object.assign(new Error('模型列表接口返回的不是有效的 JSON，请检查接口地址'), { status: 502 });
  }
  const models = parseModelsResponse(cfg.provider, data);
  return {
    ok: true,
    provider: cfg.provider,
    models,
    count: models.length,
    latencyMs,
  };
}

function sleepMs(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function callAi(rawCfg, { system = '', prompt = '', maxTokens = 8192, timeoutMs = 180000, retries = 2, retryBaseMs = 2500, fetchImpl = null } = {}) {
  const cfg = normalizeAiConfig(rawCfg);
  validateAiConfig(cfg);
  let accessToken = '';
  let projectId = '';
  let express = false;
  if (cfg.provider === 'vertex') {
    const auth = await getVertexAccessToken(cfg.apiKey, { fetchImpl });
    accessToken = auth.token;
    projectId = auth.projectId;
    express = !!auth.express;
  }
  const req = buildRequest(cfg, { system, prompt, maxTokens, accessToken, projectId, express });
  const t0 = Date.now();
  const maxAttempts = Math.max(1, 1 + Math.max(0, Number(retries) || 0));
  let res;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    res = await requestJson(req.url, { method: 'POST', headers: req.headers, body: req.body, timeoutMs, fetchImpl });
    if ((res.status === 429 || res.status === 503) && attempt + 1 < maxAttempts) {
      const wait = Math.max(0, Number(retryBaseMs) || 0) * (attempt + 1);
      if (wait > 0) await sleepMs(wait);
      continue;
    }
    break;
  }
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
  // 连通性测试关闭联网搜索并给足 maxTokens（1024），避免 Gemini 2.5 / 推理模型在思考阶段耗尽额度触发 MAX_TOKENS
  const testCfg = { ...(rawCfg || {}), aiWebSearch: false, webSearch: false };
  const out = await callAi(testCfg, {
    system: 'You are a connectivity test.',
    prompt: 'Reply with OK.',
    maxTokens: 1024,
    timeoutMs: 30000,
    retries: 0,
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
  buildModelsRequest,
  parseModelsResponse,
  parseServiceAccountStrict,
  signServiceAccountJwt,
  resolveVertexModelUrl,
  listAiModels,
  callAi,
  testAiConnection,
};
