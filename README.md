# NovelReader：Windows 本地小说库 + 独立阅读器

阅读器（本仓库）和书库（另一个文件夹，单独做成私有 Git 仓库）分开管理。
阅读器零第三方依赖，只需要 Node.js 18+。

## Windows 启动

1. 安装 Node.js 18 或更新版本（https://nodejs.org/）。
2. 双击 `start.cmd`（或者在本目录运行 `npm start`）。
3. 会弹出一个 Edge/Chrome 应用窗口（地址是 `http://127.0.0.1:17890/`，只监听本机）。命令行窗口保持打开，关掉它就退出阅读器。
4. 第一次使用：直接在首页输入你的远端 Git 书库仓库地址（例如 `https://github.com/<你>/novel-library.git`），点「连接远端书库」即可自动拉取并托管，**无需手动选择本地目录**。
   - 还没有远端仓库时，可点「先新建空白托管书库」，以后在「设置」里随时绑定远端地址并推送。
   - 想先体验，可直接点「体验内置示例书库」（`sample-library/`，全自编内容）。
5. 日常同步与软件自动更新：
   - **书库同步**：顶栏刷新按钮在绑定远端后会自动执行 `git pull` 并刷新书库；有新增或改动时，顶栏会出现「推送」按钮，一键提交并推送到远端书库仓库。
   - **软件自动更新**：阅读器启动后会在后台静默检查自身 Git 仓库是否有新提交（断网不影响离线阅读）。检测到新版本时顶栏会出现「新版本」提示胶囊，点「立即更新并重启」即可自动拉取更新并原地重启刷新，无需手动关闭窗口。可在「设置 → 软件更新」中调整自动检查 / 自动应用开关。

可选参数：`start.cmd --port 18000`、`--library D:\NovelLibrary`、`--data D:\ReaderData`。

## 书库结构（独立 Git 仓库）

```
NovelLibrary/
  library.json        书库标识（id、名称）
  books/              正文：UTF-8 TXT；排版好的 EPUB 保留原文件；一书一文件，只保留一个主版本
  catalog/<id>.json   每本书一个书目文件：id、书名、作者、别名、标签、原站/资源站入口(多个)、本地正文路径
  to-find/<id>.json   待找记录：剧情线索、候选、证据链接、已排除作品
  sites.json          站内书源清单（支持内置直连源、OPDS 1.2/2.0 电子书库、自定义 JSON/HTML 规则与外链导航，随仓库同步）
  README.md / .gitattributes
```

书目示例（路径全部相对书库根目录，支持中文文件名）：

```json
{
  "id": "bk-sample-xingsha",
  "title": "星砂旅人",
  "author": "示例作者甲",
  "aliases": ["沙海拾灯"],
  "tags": ["奇幻", "完结"],
  "sources": [{ "platform": "示例平台A", "url": "https://example.com/novel/xingsha" }],
  "file": "books/星砂旅人 - 示例作者甲.txt"
}
```

- `id` 生成后不要改：阅读进度按它记录，所以 `git pull`、改文件名、换正文都不会丢进度。
- 没有本地正文的书省略 `file` 即可（只记录原站入口）。
- 阅读进度、界面设置、TXT 目录缓存保存在 `%LOCALAPPDATA%\NovelReader\`，不会出现在书库里。

建立私有仓库：

```powershell
cd D:\NovelLibrary
git init; git add .; git commit -m "init library"
git remote add origin git@github.com:<你>/novel-library.git   # 在 GitHub 上先建一个 Private 仓库
git push -u origin main
```

换电脑：打开阅读器，直接填入你的远端仓库地址点「连接远端书库」即可自动拉取；平时点顶栏刷新按钮即可 `git pull` 并标出新书。

## 导入现有书库 / 现有电子书

- **一批现成文件**：把 `.txt` / `.epub` 复制进 `books/`（可以有子文件夹），点「重新扫描」。
  它们会显示为「未编目」并且已经可以直接阅读；书名作者会根据 `书名 - 作者.txt`、`《书名》作者：xx.txt` 这样的文件名猜测。
  点「加入书目」生成 `catalog/` 记录，补上作者、别名、标签和原站链接；已经产生的阅读进度会自动迁移。
- **单本书**：先「＋」新增书目（或从找书结果转正），再在详情里点「导入正文…」。TXT 会自动识别 GBK/GB18030/UTF-16/Big5 并统一转为 UTF-8；EPUB 原样保存。文件名统一为 `books/书名 - 作者.txt`。
- 已经有自己的书目表格？可以按上面的 JSON 格式每本写一个 `catalog/*.json`，`file` 指向 `books/` 里的文件。格式错误的文件在扫描时会在书目列表下方提示，不会影响其他书。

## AI 找书流程（不需要 API Key）

1. 「找书 → ＋ 新建待找」：写线索（每行一条，行首 `?` 表示模糊记忆）、可能的平台、必须给章节证据的线索、已排除作品。
2. 「生成搜索提示词」→ 复制给任意联网 AI。提示词要求 AI 只给能检索到的作品，给出书名、作者、原站链接和章节证据，并在末尾输出固定格式的 JSON。
3. 把 AI 的完整回复粘贴回来 →「解析并保存为待核实候选」。候选只会写进 `to-find/`，标记「待核实」，原始回复也会存档。
4. 亲自打开原站核对 →「已核对，转为正式书目」写入 `catalog/`；不对就「排除」，排除的作品会写进下次的提示词。
5. 找到电子书后，在书目详情里「导入正文…」。

## 开发

```powershell
npm test                              # 单元测试 + 端到端接口测试
node tools/build-sample-library.js    # 重新生成 sample-library
node app/server.js --port 17891       # 只启动服务，不开窗口
```

代码结构：`app/server.js`（本地 HTTP 服务与接口）、`app/lib/`（书库、TXT、EPUB、ZIP、找书、本地数据）、`app/public/`（界面）。
