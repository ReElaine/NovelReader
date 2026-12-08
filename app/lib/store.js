'use strict';
// 阅读器本地数据：设置、阅读进度、缓存。默认 %LOCALAPPDATA%\NovelReader，与书库分离。
const fs = require('fs');
const os = require('os');
const path = require('path');
const { readJson, writeJson, nowIso } = require('./util');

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
};

function defaultDataDir() {
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(base, 'NovelReader');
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
    this.settings = { ...DEFAULTS, ...readJson(this.settingsFile, {}) };
    this.progress = readJson(this.progressFile, {});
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
    writeJson(this.settingsFile, s);
    return s;
  }

  getProgress(libId) {
    return this.progress[libId] || {};
  }

  setProgress(libId, key, p) {
    const lib = (this.progress[libId] = this.progress[libId] || {});
    lib[key] = {
      unit: Math.max(0, Math.floor(Number(p.unit) || 0)),
      ratio: clamp(p.ratio, 0, 1, 0),
      title: String(p.title || '').slice(0, 200),
      percent: clamp(p.percent, 0, 100, 0),
      file: p.file ? String(p.file) : undefined,
      updatedAt: nowIso(),
    };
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
}

module.exports = { Store, defaultDataDir };
