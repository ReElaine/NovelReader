# AGENTS.md

本仓库是 **NovelReader 阅读器**。书库是另一个独立文件夹/仓库（结构见 README），`sample-library/` 只是自编示例。

## 约定
- 运行时：Node.js 18+，**零第三方依赖**（不要引入 npm 包，除非用户同意）。界面是 `app/public/` 下的原生 HTML/CSS/JS，无构建步骤。
- 服务只监听 `127.0.0.1`；POST 接口要求 `X-NovelReader: 1` 请求头并校验 Host，保持这个约束。
- 书库只放用户内容（`books/`、`catalog/`、`to-find/`、`sites.json`、`library.json`）。阅读进度、设置、缓存一律写到阅读器数据目录（`%LOCALAPPDATA%\NovelReader` 或 `NOVELREADER_DATA` / `--data`），不能写进书库。由阅读器自动托管的远端书库克隆在 `<dataDir>/libraries/` 子目录下，依然与进度/设置分离。
- 书库文件：UTF-8、LF、2 空格缩进 JSON、相对路径用 `/`；字段顺序固定（见 `library.js` 的 `BOOK_ORDER` / `FIND_ORDER` / `SITE_ORDER`），保证 Git diff 清晰。
- Git 同步全部通过 `app/lib/git.js` 以 `execFile('git', ...)` 调用，必须校验远端 URL 防止参数注入。
- 书籍 `id` 一旦生成不可修改；进度以 `id` 为键，未编目文件以 `file:<相对路径>` 为键，编目时迁移。
- AI 候选只能以「待核实」写入 `to-find/`，必须由用户显式确认（`verified: true`）才能生成 `catalog/` 书目。不要把候选伪装成已确认结果。
- 示例内容必须自编，链接使用 example.com/org/net。

## 验证
- `npm test`（`tests/core.test.js`，端到端测试直接调用 HTTP handler，不占用端口）。
- 修改书库格式后运行 `node tools/build-sample-library.js` 重新生成示例。
- 测试会在 `.tmp-test/` 生成临时文件（已 gitignore）。
