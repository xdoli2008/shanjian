# Repository Guidelines

## 当前运行方式

膳笺现在是一个**健康助手**：入口是飞书健康记录 Agent（见 [Agent.md](Agent.md)），数据都在飞书多维表格「膳笺 · 健康日记」里。仓库里是围绕它的本地脚本——导入连续血糖 Excel、导出日报/周报、重建并发布健康看板。

原来的膳笺 Web/PWA 应用（React + Vite 前端和它专用的两个 TypeScript 包）以及本地看板原型（`server.mjs` 和它伺服的静态页）已于 2026-12-10 删除，需要回溯时看 git 历史。

## Project Structure

```
apps/health-diary/               健康助手的数据管线（ESM，Node.js 22 或更新，无第三方 npm 依赖）
  feishu.mjs                     飞书多维表格读写：按工作区绑定的链接解析 base、按表名查表、分页、限流与重试。所有飞书访问都走这里
  excel.mjs / read-glucose.py    血糖仪导出的 Excel → JSON（采样、运动、饮食事件）；Python 只做 openpyxl 的薄封装
  glucose.mjs                    血糖统计（TIR/TAR/TBR、八点血糖、餐次反应），diary.mjs 与 report.mjs 共用
  import-glucose.mjs             连续血糖 Excel → 飞书：算派生指标、幂等写入、归档附件
  diary.mjs                      日记的视图与保存逻辑（餐次、食物明细、购物、常吃食物）
  food-parse.mjs                 餐次备注 → 食物清单
  food-import.mjs                食物清单 → 飞书食物明细
  food-prices.mjs                价格补全
  pricing.mjs                    成本计算（每份、每餐、每日预算）
  cache.mjs                      本机快照缓存与导入状态目录
  report.mjs                     日报/周报 Markdown 导出
  fix-swing-text.mjs             一次性修数脚本：把旧的「波动值」文本改成「餐后2h − 餐前」
  dashboard/                     健康看板：build.mjs + template.html + deploy.sh，数据流与依赖见其 README
  *.test.mjs                     与被测模块同目录的测试
design/、design.md、PRODUCT.md、膳笺_产品需求文档_v1.0.docx
                                 原膳笺应用的设计稿与需求文档，已不参与任何构建，是否保留待定
```

## Build, Test, and Development Commands

在仓库根目录执行。运行只需要 Node.js、Python 3 + openpyxl（读 Excel）、已登录的 lark-cli（飞书 CLI）；发布另需 wrangler。

- `npm install`：核对锁文件。当前没有任何第三方 npm 依赖。
- `npm run test:diary`：全部测试（`node --test`，不联网）。
- `npm run diary:import -- --file <xlsx> [--dry-run] [--overwrite] …`：把连续血糖 Excel 写进飞书健康日记。
- `npm run diary:report -- --date YYYY-MM-DD`（或 `--week …`）：导出日报/周报 Markdown。
- `npm run diary:dash`：从 `apps/health-diary/dashboard/data/*.xlsx` + 飞书重建 `apps/health-diary/dashboard/dist/index.html`。
- `npm run diary:deploy`：把 dist 发布到 Cloudflare Pages；加 `-- --dry-run` 只做准备不上传。

第一次在一个工作区使用前先绑定多维表格：`git config --local shanjian.feishu-base-url <飞书多维表格链接>`。链接只存在本地 Git 配置里，不入库。

## Coding Style & Naming Conventions

ESM `.mjs`，单引号、分号、`camelCase`；消息和注释用中文，沿用现有的紧凑排版。业务代码只通过 `feishu.mjs` 访问飞书：不写死 base token 和表 id（表按名字解析），不改飞书表结构。餐次记录、食物明细里「网页录入编号」「网页食品编号」这类标记是历史上网页端写入、现在用来做幂等匹配的，不要改。

看板 `dashboard/build.mjs` 的数字输出必须与 Python 版 `json.dumps` 逐字节一致（整数 `5`、浮点 `5.0`），页面脚本和历史版本比对都依赖这一点；改了算法要同步更新 `dashboard/testdata/` 里的金标准，并在说明里写明。

## Testing Guidelines

测试用 `node --test`，与被测模块同目录，`npm run test:diary` 递归匹配 `apps/health-diary/**/*.test.mjs`。测试不联网：lark-cli 用环境变量 `SHANJIAN_LARK_CLI` 指向桩脚本。改飞书读写、导入幂等、价格或看板算法时都要带上对应的测试。

## Commit & Pull Request Guidelines

提交信息用 `type: 中文说明`，例如 `feat: 健康看板搬进仓库——…`。PR 写明意图、涉及哪些表和脚本、验证命令与结果；看板有视觉改动时附前后截图。
