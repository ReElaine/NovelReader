'use strict';
// AI 找书：生成提示词、解析 AI 回复（只保存为「待核实」候选）。
const { normalizeCandidate } = require('./library');

const AI_FIND_SYSTEM_PROMPT = '你是一名严谨的中文网络小说检索助手。绝对禁止编造不存在的书名、作者、原站链接或章节情节；不确定的信息必须明确说明，并严格在回复末尾输出符合要求的 ```json 代码块。';

function buildPrompt(rec, opts = {}) {
  const L = [];
  const apiMode = !!opts.apiMode;
  const webSearch = opts.webSearch !== undefined ? !!opts.webSearch : !apiMode;
  if (webSearch) {
    L.push('你是一名擅长检索中文网络小说的研究助手。请联网搜索，帮我找出符合下面记忆的小说。');
  } else {
    L.push('你是一名擅长检索与辨识中文网络小说的研究助手。请结合你的知识（若具备联网检索能力请先联网核实），帮我找出符合下面记忆的小说。');
  }
  L.push('');
  L.push('## 我记得的内容');
  if (rec.genre) L.push(`- 类型/题材：${rec.genre}`);
  if (rec.platformHints.length) L.push(`- 可能的平台：${rec.platformHints.join('、')}（不确定，其他平台也可以）`);
  for (const c of rec.clues) L.push(`- 【${c.certainty === '模糊' ? '模糊记忆，可能记错' : '确定'}】${c.text}`);
  if (rec.notes) L.push(`- 补充：${rec.notes}`);
  if (opts.extraNote && String(opts.extraNote).trim()) {
    L.push('');
    L.push('## 本轮补充提示');
    L.push(String(opts.extraNote).trim());
  }
  L.push('');
  if (rec.excluded.length) {
    L.push('## 已经排除的作品（不要再推荐）');
    for (const e of rec.excluded) {
      L.push(`- 《${e.title}》${e.author ? `（${e.author}）` : ''}${e.reason ? `：${e.reason}` : ''}`);
    }
    L.push('');
  }
  L.push('## 要求');
  if (webSearch) {
    L.push('1. 只推荐你实际检索到、能给出原站作品页链接的作品。找不到就直接说找不到，不要编造书名、作者、链接或章节。');
  } else {
    L.push('1. 只推荐你确信真实存在的作品；找不到就直接说找不到。无法确认原站链接或章节链接时请将对应 url 留空字符串 ""，绝对不要编造书名、作者、链接或章节。');
  }
  L.push('2. 每个候选必须给出：书名、作者、平台和原站作品页链接；同一本书在多个平台都有的，全部列出。');
  const must = rec.evidenceRequired.length ? rec.evidenceRequired : rec.clues.filter((c) => c.certainty !== '模糊').map((c) => c.text);
  if (must.length) {
    L.push('3. 对下面这些线索，必须给出支持它的具体章节（章节号或章节标题）、简要描述或原文片段，能给章节链接最好：');
    for (const m of must) L.push(`   - ${m}`);
  }
  L.push('4. 逐条说明哪些线索吻合、哪些不吻合或无法核实，并给出可信度（高/中/低）。模糊记忆不吻合不要直接否定候选。');
  L.push('5. 最多 5 个候选，按可信度从高到低排列。');
  L.push('');
  L.push('## 输出格式');
  L.push('先用几句话说明检索过程和结论，然后在最后给出一个 ```json 代码块，严格使用下面的结构（没有候选时 candidates 为空数组）：');
  L.push('```json');
  L.push(JSON.stringify({
    candidates: [{
      title: '书名',
      author: '作者',
      sources: [{ platform: '平台名', url: 'https://原站作品页' }],
      evidence: [{ clue: '对应的线索', chapter: '第N章 章节名', detail: '情节简述或原文片段', url: 'https://章节链接（可选）' }],
      matched: ['吻合的线索'],
      unmatched: ['不吻合或无法核实的线索'],
      confidence: '高|中|低',
      note: '其他说明',
    }],
  }, null, 2));
  L.push('```');
  return L.join('\n');
}

function extractJsonBlocks(text) {
  const blocks = [];
  for (const m of text.matchAll(/```(?:json|JSON)?\s*\n?([\s\S]*?)```/g)) blocks.push(m[1]);
  const first = text.search(/[[{]/);
  const last = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'));
  if (first >= 0 && last > first) blocks.push(text.slice(first, last + 1));
  return blocks;
}

/** 返回规范化后的候选数组；无法解析时抛错。 */
function parseAiReply(text) {
  const src = String(text || '').trim();
  if (!src) throw Object.assign(new Error('内容为空'), { status: 400 });
  for (const block of extractJsonBlocks(src).reverse()) {
    let data;
    try { data = JSON.parse(block); } catch { continue; }
    const list = Array.isArray(data) ? data : Array.isArray(data.candidates) ? data.candidates : null;
    if (!list) continue;
    return list.filter((c) => c && typeof c === 'object').map((c) => normalizeCandidate({ ...c, status: '待核实', id: undefined }, 'ai')).filter((c) => c.title);
  }
  throw Object.assign(new Error('没有在回复里找到符合格式的 JSON（candidates 数组）。请让 AI 按提示词末尾的格式重新输出，或手动添加候选。'), { status: 422 });
}

const keyOf = (c) => `${c.title}|${c.author}`.replace(/\s+/g, '').toLowerCase();

/** 合并候选：同名同作者的合并链接和证据，已排除的作品不再加入。 */
function mergeCandidates(rec, incoming) {
  const excluded = new Set(rec.excluded.map((e) => keyOf({ title: e.title, author: e.author || '' })));
  const excludedTitles = new Set(rec.excluded.filter((e) => !e.author).map((e) => e.title.replace(/\s+/g, '').toLowerCase()));
  let added = 0;
  let merged = 0;
  let skipped = 0;
  for (const c of incoming) {
    if (excluded.has(keyOf(c)) || excludedTitles.has(c.title.replace(/\s+/g, '').toLowerCase())) { skipped++; continue; }
    const hit = rec.candidates.find((x) => keyOf(x) === keyOf(c));
    if (hit) {
      const urls = new Set(hit.sources.map((s) => s.url));
      hit.sources.push(...c.sources.filter((s) => !urls.has(s.url)));
      hit.evidence.push(...c.evidence);
      if (c.confidence) hit.confidence = c.confidence;
      merged++;
    } else {
      rec.candidates.push(c);
      added++;
    }
  }
  return { added, merged, skipped };
}

function extractProseSummary(text) {
  return String(text || '')
    .replace(/```(?:json|JSON)?[\s\S]*?```/g, '')
    .trim()
    .slice(0, 1200);
}

module.exports = { AI_FIND_SYSTEM_PROMPT, buildPrompt, parseAiReply, mergeCandidates, extractProseSummary };
