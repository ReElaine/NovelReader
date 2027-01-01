'use strict';
// 阅读器本地数据：设置、阅读进度、缓存。默认 %LOCALAPPDATA%\NovelReader，与书库分离。
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readJson, writeJson, nowIso } = require('./util');
const { maskSecret } = require('./ai');

const DEFAULTS = {
  libraryPath: '',
  remoteUrl: '',
  recentRemotes: [],
  recentLibraries: [],
  fontSize: 20,
  lineHeight: 1.8,
  contentWidth: 760,
  theme: 'light',
  fontFamily: 'serif',
  autoCheckUpdate: true,
  autoApplyUpdate: false,
  enableSourceScripts: false,
  aiProvider: 'openai',
  aiBaseUrl: '',
  aiModel: '',
  aiApiKey: '',
  aiWebSearch: false,
  aiTemperature: 0.3,
};

function defaultDataDir() {
  if (process.platform === 'win32') {
    const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
    return path.join(base, 'NovelReader');
  }
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'NovelReader');
  }
  const xdg = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(xdg, 'NovelReader');
}

const clamp = (v, lo, hi, d) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d;
};

class Store {
  constructor(dir) {
    this.dir = path.resolve(dir || process.env.NOVELREADER_DATA || defaultDataDir());
    this.cacheDir = path.join(this.dir, 'cache');
    this.librariesDir = path.join(this.dir, 'libraries');
    fs.mkdirSync(this.cacheDir, { recursive: true });
    fs.mkdirSync(this.librariesDir, { recursive: true });
    this.settingsFile = path.join(this.dir, 'settings.json');
    this.progressFile = path.join(this.dir, 'progress.json');
    this.sourceStateFile = path.join(this.dir, 'source-state.json');
    this.corruptWarnings = [];
    const loadSafe = (file, label) => readJson(file, {}, {
      backupCorrupt: true,
      onCorrupt: (backup) => {
        this.corruptWarnings.push(`${label} 文件损坏，已自动备份到 ${path.basename(backup)} 并重置为默认值`);
      },
    });
    this.settings = { ...DEFAULTS, ...loadSafe(this.settingsFile, '本机设置 (settings.json)') };
    this.progress = loadSafe(this.progressFile, '阅读进度 (progress.json)');
    this.sourceState = loadSafe(this.sourceStateFile, '书源状态 (source-state.json)');
  }

  saveSettings(patch) {
    const s = this.settings;
    if ('libraryPath' in patch) {
      s.libraryPath = String(patch.libraryPath || '');
      if (s.libraryPath) {
        s.recentLibraries = [s.libraryPath, ...s.recentLibraries.filter((p) => p.toLowerCase() !== s.libraryPath.toLowerCase())].slice(0, 8);
      }
    }
    if ('remoteUrl' in patch) {
      s.remoteUrl = String(patch.remoteUrl || '').trim();
      if (s.remoteUrl) {
        s.recentRemotes = [s.remoteUrl, ...s.recentRemotes.filter((u) => u.toLowerCase() !== s.remoteUrl.toLowerCase())].slice(0, 8);
      }
    }
    if ('fontSize' in patch) s.fontSize = clamp(patch.fontSize, 12, 40, DEFAULTS.fontSize);
    if ('lineHeight' in patch) s.lineHeight = clamp(patch.lineHeight, 1.2, 2.8, DEFAULTS.lineHeight);
    if ('contentWidth' in patch) s.contentWidth = clamp(patch.contentWidth, 480, 1600, DEFAULTS.contentWidth);
    if ('theme' in patch && ['light', 'dark', 'sepia'].includes(patch.theme)) s.theme = patch.theme;
    if ('fontFamily' in patch && ['serif', 'sans'].includes(patch.fontFamily)) s.fontFamily = patch.fontFamily;
    if ('autoCheckUpdate' in patch) s.autoCheckUpdate = !!patch.autoCheckUpdate;
    if ('autoApplyUpdate' in patch) s.autoApplyUpdate = !!patch.autoApplyUpdate;
    if ('enableSourceScripts' in patch) s.enableSourceScripts = !!patch.enableSourceScripts;
    if ('aiProvider' in patch && ['openai', 'gemini', 'vertex', 'anthropic'].includes(patch.aiProvider)) s.aiProvider = patch.aiProvider;
    if ('aiBaseUrl' in patch) s.aiBaseUrl = String(patch.aiBaseUrl || '').trim().slice(0, 500);
    if ('aiModel' in patch) s.aiModel = String(patch.aiModel || '').trim().slice(0, 160);
    if (patch.aiClearApiKey === true) {
      s.aiApiKey = '';
    } else if ('aiApiKey' in patch && String(patch.aiApiKey || '').trim()) {
      s.aiApiKey = String(patch.aiApiKey).trim().slice(0, 16384);
    }
    if ('aiWebSearch' in patch) s.aiWebSearch = !!patch.aiWebSearch;
    if ('aiTemperature' in patch) s.aiTemperature = clamp(patch.aiTemperature, 0, 1.5, DEFAULTS.aiTemperature);
    writeJson(this.settingsFile, s, { mode: 0o600 });
    return s;
  }

  publicSettings() {
    const s = this.settings;
    return {
      ...s,
      aiApiKey: '',
      aiHasApiKey: !!s.aiApiKey,
      aiApiKeyMasked: maskSecret(s.aiApiKey),
    };
  }

  getProgress(libId) {
    return this.progress[libId] || {};
  }

  setProgress(libId, key, p) {
    const lib = (this.progress[libId] = this.progress[libId] || {});
    const prev = lib[key] || {};
    const nextSourceId = p.sourceId !== undefined ? (String(p.sourceId || '').trim() || undefined) : prev.sourceId;
    lib[key] = {
      unit: Math.max(0, Math.floor(Number(p.unit) || 0)),
      ratio: clamp(p.ratio, 0, 1, 0),
      title: String(p.title || '').slice(0, 200),
      percent: clamp(p.percent, 0, 100, 0),
      file: p.file ? String(p.file) : undefined,
      ...(nextSourceId ? { sourceId: nextSourceId } : {}),
      updatedAt: nowIso(),
    };
    writeJson(this.progressFile, this.progress);
    return lib[key];
  }

  setPreferredSource(libId, key, sourceId) {
    const lib = (this.progress[libId] = this.progress[libId] || {});
    const prev = lib[key];
    const sid = String(sourceId || '').trim();
    if (!sid) {
      if (prev && prev.sourceId) {
        delete prev.sourceId;
        writeJson(this.progressFile, this.progress);
      }
      return prev || null;
    }
    if (prev) {
      prev.sourceId = sid;
    } else {
      lib[key] = { unit: 0, ratio: 0, title: '', percent: 0, sourceId: sid, updatedAt: nowIso() };
    }
    writeJson(this.progressFile, this.progress);
    return lib[key];
  }

  moveProgress(libId, from, to) {
    const lib = this.progress[libId];
    if (!lib || !lib[from] || from === to) return;
    lib[to] = lib[from];
    delete lib[from];
    writeJson(this.progressFile, this.progress);
  }

  deleteProgress(libId, keys) {
    const lib = libId && this.progress[libId];
    if (!lib) return false;
    const list = Array.isArray(keys) ? keys : [keys];
    let changed = false;
    for (const k of list) {
      if (k && Object.prototype.hasOwnProperty.call(lib, k)) {
        delete lib[k];
        changed = true;
      }
    }
    if (changed) writeJson(this.progressFile, this.progress);
    return changed;
  }

  getSourceState(key) {
    const k = String(key || '').trim();
    const raw = k && this.sourceState[k];
    if (!raw || typeof raw !== 'object') {
      return { variable: '', loginInfo: {}, loginHeader: '', cookies: {} };
    }
    return {
      variable: typeof raw.variable === 'string' ? raw.variable : '',
      loginInfo: raw.loginInfo && typeof raw.loginInfo === 'object' && !Array.isArray(raw.loginInfo) ? { ...raw.loginInfo } : {},
      loginHeader: typeof raw.loginHeader === 'string' ? raw.loginHeader : '',
      cookies: raw.cookies && typeof raw.cookies === 'object' && !Array.isArray(raw.cookies) ? { ...raw.cookies } : {},
    };
  }

  saveSourceState(key, patch = {}) {
    const k = String(key || '').trim();
    if (!k) return this.getSourceState('');
    const cur = this.getSourceState(k);
    if ('variable' in patch) cur.variable = String(patch.variable ?? '').slice(0, 64 * 1024);
    if ('loginHeader' in patch) cur.loginHeader = String(patch.loginHeader ?? '').slice(0, 16 * 1024);
    if ('loginInfo' in patch) {
      const next = {};
      if (patch.loginInfo && typeof patch.loginInfo === 'object' && !Array.isArray(patch.loginInfo)) {
        for (const [pk, pv] of Object.entries(patch.loginInfo)) {
          const nk = String(pk || '').trim().slice(0, 120);
          if (!nk) continue;
          next[nk] = pv === undefined || pv === null ? '' : String(pv).slice(0, 8192);
        }
      }
      cur.loginInfo = patch.mergeLoginInfo ? { ...cur.loginInfo, ...next } : next;
    }
    if ('cookies' in patch && patch.cookies && typeof patch.cookies === 'object' && !Array.isArray(patch.cookies)) {
      const nextC = {};
      for (const [ck, cv] of Object.entries(patch.cookies)) {
        const nk = String(ck || '').trim().slice(0, 200);
        if (nk && cv !== undefined && cv !== null && String(cv).trim()) nextC[nk] = String(cv).slice(0, 16 * 1024);
      }
      cur.cookies = nextC;
    }
    const isEmpty = !cur.variable && !cur.loginHeader && !Object.keys(cur.loginInfo).length && !Object.keys(cur.cookies).length;
    if (isEmpty) {
      delete this.sourceState[k];
    } else {
      this.sourceState[k] = { ...cur, updatedAt: nowIso() };
    }
    writeJson(this.sourceStateFile, this.sourceState, { mode: 0o600 });
    return cur;
  }

  clearSourceState(key) {
    const k = String(key || '').trim();
    if (!k || !Object.prototype.hasOwnProperty.call(this.sourceState, k)) return false;
    delete this.sourceState[k];
    writeJson(this.sourceStateFile, this.sourceState, { mode: 0o600 });
    return true;
  }
}

module.exports = { Store, defaultDataDir };
