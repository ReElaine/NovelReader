<div align="center">

# NovelReader

**零依赖本地小说库阅读器 · 书库与阅读器彻底分离 · Windows 11 原生无边框窗口**

![Node.js](https://img.shields.io/badge/Node.js-18%2B-5e50c4?style=flat-square)
![Dependencies](https://img.shields.io/badge/npm%20dependencies-0-3b82c4?style=flat-square)
![Shell](https://img.shields.io/badge/Win11-Frameless%20WebView2-2b2542?style=flat-square)
![Sync](https://img.shields.io/badge/Library%20Sync-Git%20Private%20Repo-1f7a49?style=flat-square)

</div>

---

**NovelReader** 把**「书库」**（私有 Git 仓库）和**「阅读器」**（本机服务 + 原生无边框桌面壳）彻底拆开：书、书目、书源和找书记录跟随你的私有 Git 仓库多端同步；阅读进度、排版偏好、在线章节缓存和窗口数据单独留在本机，**零第三方 npm 依赖**，开箱即用。

## 核心特性

| 模块 | 能力亮点 |
| --- | --- |
| **Paper & Dusk 界面** | 画廊式 `3:4` 精装书架与 3D 书脊质感、封面悬停直达阅读；提供「素纸浅色」「暖纸护眼」「暗夜深色」三套主题，隐藏多余滚动条同时保留滚轮与触控滑动。 |
| **Win11 无边框窗口** | 自动基于 Windows 11 自带 WebView2 Runtime 与 .NET 编译器构建原生无边框窗口（`NovelReaderShell.exe`，存放在本机数据目录），按屏幕工作区自适应默认尺寸，支持拖边缩放、Aero 贴靠与一键最小化 / 最大化 / 关闭；环境不满足时自动回退 Edge/Chrome `--app=` 窗口。 |
| **Git 托管同步 & 自更新** | 在界面输入远端 Git 书库地址即可自动克隆托管（无需手动挑本地目录）；支持一键 Pull / Push，阅读器自身启动时可静默检查源码更新并原地重启生效。 |
| **站内挑书 & 书架直读** | 挑书页支持搜索、推荐 / 分类 / 排行浏览并**一键加入书架**；加入书架后可直接在内置阅读器**逐章在线阅读**（章节缓存仅写入本机缓存目录），也可将整书拉取/复用已读缓存转存为 UTF-8 TXT 入库或导出到电脑。 |
| **书源解析与安全隔离** | 支持标准 Legado 2.0/3.0、OPDS 1.2/2.0、自定义 JSON/HTML 规则与外链导航；含 `<js>` / `@js:` 脚本书源默认关闭、仅本机开启、运行在禁用 `eval` / `Function` / 内网 SSRF 的 `node:vm` 沙盒中，始终拒绝 `webView` 与验证码绕过。 |
| **TXT / EPUB 一键导入** | 支持全窗口拖拽与批量导入；TXT 自动探测 GBK / GB18030 / UTF-16 / Big5 并转为 UTF-8，EPUB 原样保留并用书内导航目录渲染。 |
| **AI 辅助找书** | 不需要配置 API Key：记录确定/模糊剧情线索 → 生成结构化提示词 → 粘贴任意联网 AI 回复解析为「待核实」候选 → 人工核对原站后才转为正式书目。 |

---

## 快速开始

### 1. 运行环境
- Windows 10 / Windows 11（Windows 11 默认内置 WebView2 Runtime，可自动启用原生无边框窗口）
- [Node.js 18 或更新版本](https://nodejs.org/)
- Git（用于同步书库或应用自动更新）

### 2. 启动阅读器
双击根目录的 **`start.cmd`**，或在终端运行：

```powershell
npm start
```

- 后台服务只监听 **`127.0.0.1:17890`**（POST 请求校验 `Host` 与 `X-NovelReader: 1` 请求头）。
- 首次启动可选择：
  1. **连接远端书库**：输入你的私有 Git 仓库地址（如 `https://github.com/<你的用户名>/novel-library.git`），阅读器会自动克隆到本机托管目录；
  2. **先新建空白托管书库**：后续随时在「设置」中绑定远端仓库；
  3. **体验内置示例书库**：打开内置全自编的 `sample-library/` 快速上手。

可选启动参数：

```powershell
start.cmd --port 18000                  # 指定端口
start.cmd --library D:\NovelLibrary     # 指定本地书库目录
start.cmd --data D:\ReaderData          # 指定本机数据与缓存目录
```

### 3. 阅读器快捷键与操作

| 操作 | 效果 |
| --- | --- |
| `←` / `→` | 上一章 / 下一章 |
| `T` | 打开或收起章节目录 |
| `Esc` | 依次关闭排版浮层、目录或退出阅读器（书架页取消选中） |
| **双击顶部空白栏** | 最大化 / 还原窗口（按住拖动顶部空白可移动窗口） |
| **拖拽 `.txt` / `.epub` 到窗口** | 批量识别书名与作者并导入书库 |

---

## 书库与本机数据分离

阅读器严格区分**用户内容仓库**与**本机阅读数据**：

```text
你的私有书库仓库（Git 同步）              本机数据目录（%LOCALAPPDATA%\NovelReader，不入库）
├── library.json   书库 id 与名称         ├── settings.json      主题、排版、本机脚本开关
├── books/         UTF-8 TXT 与 EPUB      ├── progress.json      按书库与 book.id 保存阅读进度
├── catalog/       <id>.json 正式书目      ├── cache/
├── to-find/       <id>.json 找书记录      │   ├── online/<id>/   在线目录与已读章节缓存
├── sites.json     已配置书源清单         │   └── ...            TXT 分章索引缓存
└── .gitattributes                       ├── shell/             WebView2 原生窗口壳与官方 DLL
                                         └── libraries/         自动托管克隆的书库副本
```

> 书籍 `id` 一旦生成不要手动修改；阅读进度以 `id` 为键（未编目本地文件以 `file:<相对路径>` 为键，编目或下载本地 TXT 后自动保留无缝衔接）。

### 书目 JSON 示例（`catalog/<id>.json`）

书库 JSON 采用 UTF-8、LF、2 空格缩进与固定字段顺序，路径均使用相对路径与 `/`，保证 Git diff 干净：

```json
{
  "id": "bk-sample-xingsha",
  "title": "星砂旅人",
  "author": "示例作者甲",
  "aliases": [
    "沙海拾灯"
  ],
  "tags": [
    "奇幻",
    "完结"
  ],
  "status": "完结",
  "coverUrl": "https://example.com/covers/xingsha.jpg",
  "sources": [
    {
      "platform": "示例书源",
      "url": "https://example.com/novel/xingsha",
      "sourceId": "site-example"
    }
  ],
  "file": "books/星砂旅人 - 示例作者甲.txt"
}
```

### 新建私有书库仓库

```powershell
cd D:\NovelLibrary
git init; git add .; git commit -m "init library"
git remote add origin https://github.com/<你的用户名>/novel-library.git
git push -u origin main
```

换新电脑时，打开 NovelReader 直接填入仓库地址点击「连接远端书库」即可；日常点顶栏刷新（Pull）或「推送」（Push）即可同步。

---

## 书源与安全策略

- **不内置任何第三方书源**：可通过「挑书 → 书源管理 → 导入书源」导入你自己的 Legado JSON 链接 / 文件 / 文本，或配置 OPDS / 自定义 JSON / HTML 源。
- **脚本执行默认关闭**：含 `<js>` / `@js:` / `{{...}}` 的书源需要在「设置 → 书源与安全」显式开启，且开关只保存在本机 `settings.json`，不会随书库推送到远端。
- **沙盒限制**：脚本在独立 `node:vm` 上下文内以纯 JSON 字符串桥接运行，禁止动态代码生成、禁止文件系统与进程访问、内置执行超时、拦截内网/环回地址（SSRF 防护），并且始终跳过依赖 `webView` 无头浏览器或反爬人机验证的站点。

---

## AI 找书流程（无需 API Key）

1. 在「找书 → 新建」记录线索（行首 `?` 代表模糊记忆）、平台猜测、需要验证的章节证据及已知排除项。
2. 点击「生成搜索提示词」并复制给任意带联网搜索能力的 AI。
3. 将 AI 的完整回复粘贴回来点击「解析并保存」——系统只会将其以 **「待核实」** 状态存进 `to-find/`，并存档原始回复。
4. 亲自打开来源链接核对后，点击「转为正式书目」写入 `catalog/`；不符合的候选可直接排除并自动写入后续提示词避免重复推荐。

---

## 项目结构与开发

```text
NovelReader/
├── start.cmd                     Windows 一键启动脚本（支持更新自动重启）
├── package.json                  脚本入口（零第三方 dependencies）
├── app/
│   ├── server.js                 127.0.0.1 本地 HTTP 服务与 API 路由
│   ├── win-shell/
│   │   └── NovelReaderShell.cs   Win11 无边框 WebView2 窗口宿主源码
│   ├── lib/
│   │   ├── win-shell.js          WebView2 官方组件拉取与 csc.exe 自动编译
│   │   ├── library.js            书库扫描、编目、文件导入与书源配置读写
│   │   ├── legado.js             Legado 2.0/3.0 规则解析（CSS/XPath/JSONPath/JS）
│   │   ├── script-sandbox.js     node:vm 书源脚本隔离沙盒
│   │   ├── ajax-sync.js          沙盒同步 HTTP 与 Cookie 桥接
│   │   ├── sources.js            OPDS / 自定义源 / 封面代理 / 章节拉取
│   │   ├── proxy.js              系统代理自动识别与请求封装
│   │   ├── txt.js / epub.js      TXT 编码探测分章 & EPUB 解析
│   │   ├── zip.js                零依赖 ZIP 读写
│   │   ├── finder.js             找书提示词生成与候选解析
│   │   ├── git.js / updater.js   书库 Git 同步与阅读器自更新
│   │   ├── store.js / util.js    本机进度设置存储与通用工具
│   └── public/                   原生 HTML / CSS / JS 前端（无构建步骤）
├── sample-library/               自编示例书库
├── tools/build-sample-library.js 示例书库生成工具
└── tests/core.test.js            单元测试与端到端 HTTP 测试
```

常用开发与验证命令：

```powershell
npm test                              # 运行全套单元测试与端到端接口测试
node tools/build-sample-library.js    # 重新生成 sample-library/
node app/server.js --port 17891       # 仅启动服务，不自动打开窗口
```
