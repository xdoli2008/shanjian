# 健康看板

看板按[根目录设计基线](../../../design.md)展示飞书归档的连续血糖、餐次、体重、运动和升糖观测。页面由 `index.html`、内嵌的 `window.__D` 和 `window.SJ` 构成。飞书更新后需重新构建和手动发布。

## 目录

| 文件 | 作用 | 入库 |
|---|---|---|
| `build.mjs`、`source.mjs` | 从飞书恢复原件与表格 → 校验 → 算数据 → 套模板 → 写 `dist/index.html` | 是 |
| `template.html` | 页面模板，即看板 v55 的页面部分；数据位是一个空的 `window.__D = {};`，构建时整体替换 | 是 |
| `deploy.sh` | 发布到 Cloudflare Pages | 是 |
| `build.test.mjs`、`testdata/` | 回归测试：数字口径、ISO 周、以及与 Python 旧脚本逐字节一致的合成样例 | 是 |
| `data/` | 历史本地导出，构建不再读取 | **否**（个人数据） |
| `dist/` | 构建产物 | **否** |

`template.html` 不能直接打开看：它只有页面没有数据。要看最新的看板，跑一次 `npm run diary:dash` 再打开 `dist/index.html`。

## 数据流

```
飞书多维表格（工作区绑定的那一份：git config shanjian.feishu-base-url）
  ├─ 每日总览的「血糖 Excel」附件 → 临时下载、解析、清理
  ├─ 餐次记录、食物明细、每日总览、升糖记录、食物升糖档案
  ├─ 常吃食物、个人档案、价格记录、周报、血糖报告、时段达标
  └─ 购物记录和餐后曲线采样用于核对归档覆盖，不重复计入摄入与连续血糖
          ↓ source.mjs（采样冲突、运动冲突、逐日监测点数覆盖校验）
          ↓ build.mjs
template.html 里替换 window.__D
          ↓
     dist/index.html
          ↓ deploy.sh
 Cloudflare Pages
```

飞书这一步复用 `../feishu.mjs`：按工作区绑定的链接解析 base、按**表名**查表 id、分页读完、带限流和重试。脚本里不写任何表 id——2026-12-10 迁移后 `餐次记录`、`食物明细`、`每日总览` 的表 id 都换了，写死的旧脚本当场失效，按名字找的不受影响。

每日总览没有体脂率等结构化字段时，人体成分报告数值记在当天「数据来源和备注」里；`summary.mjs` 按固定标签提取白名单数值与分类供身体页展示，不把备注原文写入页面。

每日总览记录了活动、但 CGM 事件表当天没有对应运动时（例如设备或 APP 截图记录的健走），`build.mjs` 会把「运动明细」按其中时间、活动时长与项目补成一条运动事件；当天没有血糖采样时运动前后血糖留空，距离、配速、心率、步频步幅等白名单数值在身体页展示，原文不进入页面。

## 怎么跑

在仓库根目录：

```sh
npm run diary:dash                 # 重建 apps/health-diary/dashboard/dist/index.html
npm run diary:deploy               # 把 dist/ 发布到 Cloudflare Pages
bash apps/health-diary/dashboard/deploy.sh --dry-run   # 只做发布前准备、打印 wrangler 命令，不上传
```

`build.mjs` 也可以单独调用：

```sh
node apps/health-diary/dashboard/build.mjs \
  [--template <html>]             # 默认 apps/health-diary/dashboard/template.html
  [--out <html>]                  # 默认 apps/health-diary/dashboard/dist/index.html
  [--compare <html>]              # 额外把输出里的 window.__D 与这个 html 逐字节比对，不一致时退出码 2
```

相对路径按当前目录解析。一条命令从飞书重建：

```sh
npm run diary:dash
```

跑完会打印数据区间、整体 TIR/TBR、体重和最近四天的摘要，与旧脚本的输出格式一致。

## 依赖

- **Node.js**：`build.mjs` 只依赖仓库里的 `../feishu.mjs`、`../excel.mjs`，没有第三方 npm 包。
- **Python 3 + openpyxl**：读 Excel 用（`../read-glucose.py`，与 `npm run diary:import` 同一条路）。默认 `python`，可用环境变量 `SHANJIAN_PYTHON` 指定解释器。
- **lark-cli**（飞书 CLI）已登录：读表用，与健康日记共用 `feishu.mjs`；工作区要先绑定多维表格（`git config --local shanjian.feishu-base-url <链接>`）。
- **发布**另需 `wrangler`（`npm i -g wrangler`）已 `wrangler login`，或设置 `CLOUDFLARE_API_TOKEN`。

## 原件归档与恢复

先通过 `npm run diary:import -- --file <xlsx>` 把原件和统计导入飞书。看板每次重新查询飞书，原件按附件标识下载，不依赖文件名顺序。重复且一致的采样按时间戳去重，冲突时停止并指出时刻，逐日采样数必须与飞书监测点数一致。

本地保存附件解析缓存和派生的 `dist/`，可随时从飞书重新生成。每次构建仍实时读取全部飞书表格和附件目录，缓存按工作区绑定的 Base 链接哈希隔离，文件名使用附件令牌的 SHA-256，目录位于 `%LOCALAPPDATA%/Shanjian/HealthDiary/<base哈希>/dashboard-attachments-v1/`（其他系统使用 XDG 状态目录）。缓存含版本、附件名称及大小、内容 SHA-256，校验失败会提示并重新下载。飞书读取或附件下载失败会直接报错，保留之前的产物，不使用历史 Excel 或过期表格快照回退。`--data-dir` 已移除。

设置环境变量 `SHANJIAN_DASHBOARD_COLD_RESTORE=1` 可强制忽略所有附件缓存，从飞书重新下载并重建缓存。删除上述缓存目录也能完整恢复。附件原件在临时目录解析后清理，不写入项目。

空缓存恢复并比对已有产物可设置上述环境变量，再执行 `node apps/health-diary/dashboard/build.mjs --out tmp-import/feishu-restored.html --compare apps/health-diary/dashboard/dist/index.html`。该过程只读飞书，不更新表格和原件。

## 与旧版逐字节比对

`window.__D` 是一段 JSON。构建输出的数字写法与 Python `json.dumps` 完全一致（整数 `5`、浮点 `5.0` / `5.25`；`round()` 按二进制精确值逢五取偶；均值、标准差按 `statistics` 模块的算法），所以可以和旧脚本生成的任何一版直接比：

```sh
node apps/health-diary/dashboard/build.mjs --compare <旧版.html>
```

比对范围仅包含 `window.__D`。请使用同一批输入，避免把补记引起的数据差异误判为算法变化。视觉改动还须单独核对 `window.SJ`，发布验收则比对完整 HTML。

`testdata/parity-golden.txt` 是旧脚本的原版计算代码对一份合成输入生成的结果，`npm run test:diary` 每次都会把 `build.mjs` 的输出和它逐字节比一遍。

2026-12-14 给血糖一览的餐次最高/最低值补时间点：`build.mjs` 在餐次记录和每日 `row.meals` 里新增 `mnAt`（窗口内最低值出现时刻，多个相同值取最早的一条，与日级 `mnAt` 口径一致）和 `mxAt`（即原 `peakAt`）。旧脚本没有这两个字段，金标准已按新输出同步更新——曾逐字节验证过除这 20 处新增外与旧金标准完全一致，其余口径未动。

2026-12-17 切换飞书唯一数据源。变更计算前，仅用云端数据恢复的 411,587 字节与当时看板一致。新版更新了金标准，未知营养、价格、升糖档案指标与运动后缺测保留 null，增加部分记录和完整度标记。体重目标取自个人档案。确认全天完整且摄入与总消耗已知才计算缺口，不重复叠加运动。已移除餐次编号和原始备注。另需比较 HTML 全文件以覆盖 window.SJ 和视图。

## 改模板

`theme.html` 在首次绘制前加载全局颜色、排版和浏览器上次选择的主题，浏览器仅保存 `shanjian.theme` 显示偏好。`home.html` 负责全站导航、日夜山水和数据进度，`overview.html` 负责首页趋势、仪表和逐日记录。切换页面时先清理首页观察器。`food.html`、`body.html`、`insights.html` 分别负责饮食、身体和分析，`references.html` 展示依据。血糖详情仍由原模板负责。真实个人数据和截图不要提交。

`template.html` 里 `window.__D = {};` 是占位。改页面样式或脚本直接改模板，只要保留这一行（它是构建的替换锚点）；改完跑 `npm run diary:dash`。

## 发布

`deploy.sh` 检查两段内嵌数据，拦截飞书记录编号等非展示字段，设置全站 no-store、noindex、nofollow、noarchive 和 no-referrer，再发布到既有 Pages 项目的 `main` 分支。上述响应头无法限制访问，未单独启用登录保护时，拿到网址的人都能读取页面中的健康数据。

脚本不写死任何绝对路径：dist 目录是参数（默认本脚本旁边的 `dist/`），临时目录用 `mktemp -d` 并在退出时清掉。它会在调用 wrangler 前清掉 `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY`（含小写）——主人的环境里设了代理，wrangler 走代理会卡住，这一条不要删。
