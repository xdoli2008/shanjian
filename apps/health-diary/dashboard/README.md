# 健康看板

一张静态页面：把连续血糖仪的导出和飞书里记的餐次、体重、运动、升糖观测合成一个 `index.html`，发布到 Cloudflare Pages（https://shanjian-health.pages.dev/ ）。数据全部内嵌在页面的 `window.__D` 里，页面脚本不再请求任何接口。

## 目录

| 文件 | 作用 | 入库 |
|---|---|---|
| `build.mjs` | 构建脚本：读 Excel + 飞书 → 算数据 → 套 `template.html` → 写 `dist/index.html` | 是 |
| `template.html` | 页面模板，即看板 v55 的页面部分；数据位是一个空的 `window.__D = {};`，构建时整体替换 | 是 |
| `deploy.sh` | 发布到 Cloudflare Pages | 是 |
| `build.test.mjs`、`testdata/` | 回归测试：数字口径、ISO 周、以及与 Python 旧脚本逐字节一致的合成样例 | 是 |
| `data/` | 血糖仪导出的 xlsx，默认的构建输入 | **否**（个人数据） |
| `dist/` | 构建产物 | **否** |

`template.html` 不能直接打开看：它只有页面没有数据。要看最新的看板，跑一次 `npm run diary:dash` 再打开 `dist/index.html`。

## 数据流

```
血糖 Excel  data/*.xlsx（全部读入；同一时间戳以文件名字典序靠后的文件为准，
            导出文件名带日期，正好是新文件覆盖旧文件）
          + 飞书多维表格（工作区绑定的那一份：git config shanjian.feishu-base-url）
            餐次记录、食物明细、每日总览（取体重）、升糖记录、食物升糖档案
          ↓ build.mjs（算法与原来的 Python 脚本 build_dash_v2.py 相同）
template.html 里替换 window.__D
          ↓
     dist/index.html
          ↓ deploy.sh
 Cloudflare Pages  https://shanjian-health.pages.dev/
```

飞书这一步复用 `../feishu.mjs`：按工作区绑定的链接解析 base、按**表名**查表 id、分页读完、带限流和重试。脚本里不写任何表 id——2026-12-10 迁移后 `餐次记录`、`食物明细`、`每日总览` 的表 id 都换了，写死的旧脚本当场失效，按名字找的不受影响。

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
  [--data-dir <xlsx 目录>]        # 默认 apps/health-diary/dashboard/data
  [--template <html>]             # 默认 apps/health-diary/dashboard/template.html
  [--out <html>]                  # 默认 apps/health-diary/dashboard/dist/index.html
  [--compare <html>]              # 额外把输出里的 window.__D 与这个 html 逐字节比对，不一致时退出码 2
```

相对路径按当前目录解析。一条命令从 Excel + 飞书重建：

```sh
npm run diary:dash
```

跑完会打印数据区间、整体 TIR/TBR、体重和最近四天的摘要，与旧脚本的输出格式一致。

## 依赖

- **Node.js**：`build.mjs` 只依赖仓库里的 `../feishu.mjs`、`../excel.mjs`，没有第三方 npm 包。
- **Python 3 + openpyxl**：读 Excel 用（`../read-glucose.py`，与 `npm run diary:import` 同一条路）。默认 `python`，可用环境变量 `SHANJIAN_PYTHON` 指定解释器。
- **lark-cli**（飞书 CLI）已登录：读表用，与健康日记共用 `feishu.mjs`；工作区要先绑定多维表格（`git config --local shanjian.feishu-base-url <链接>`）。
- **发布**另需 `wrangler`（`npm i -g wrangler`）已 `wrangler login`，或设置 `CLOUDFLARE_API_TOKEN`。

## Excel 放哪、怎么命名

把血糖仪（鱼跃安耐糖）导出的 xlsx 放进 `data/`，文件名随意，只要以 `.xlsx` 结尾：

- 目录里**所有** `*.xlsx` 都会读入并合并，同一天有重复采样时按时间戳去重。
- 同一时间戳在两个文件里都有时，**文件名字典序靠后的那个赢**。导出文件名带日期（`glu-1205.xlsx`、`glu-1208.xlsx`），字典序正好是新覆盖旧；给文件起名时保持「日期在后、位数一致」即可。
- Excel 锁文件（`~$xxx.xlsx`）会跳过。放进去的必须都是血糖仪导出（有「血糖」「事件」两张表），别的 xlsx 会让构建报错并指出是哪个文件。

飞书表不用准备：读的就是健康日记日常在写的那几张表，**没有改任何表结构**。

## 与旧版逐字节比对

`window.__D` 是一段 JSON。构建输出的数字写法与 Python `json.dumps` 完全一致（整数 `5`、浮点 `5.0` / `5.25`；`round()` 按二进制精确值逢五取偶；均值、标准差按 `statistics` 模块的算法），所以可以和旧脚本生成的任何一版直接比：

```sh
node apps/health-diary/dashboard/build.mjs --compare <旧版.html>
```

比的是 `window.__D = {...};` 花括号里的内容，页面其余部分不参与。2026-12-10 把脚本搬进仓库当天的两次比对：

| 参照 | 结果 |
|---|---|
| 旧脚本 `build_dash_v2.py` 对**同一批输入**（同样的 Excel、同样的飞书行）的输出 | `window.__D` 358,827 个字符逐字节一致（SHA-256 前 16 位 `c355b570f1f3ccdb`），连整个 html 文件都一致 |
| 2026-12-08 生成的 `dash-v55.html` | 只有 2026-12-08 一天不同：v55 生成后主人又记了午餐、晚餐两餐（`mealsCount` 1 → 3）。旧脚本今天重跑同样得到这个结果，是数据变了，不是算法变了 |

这两个数字只对当天的数据成立；以后数据变了哈希自然不同，要比就同时跑旧脚本和新脚本。

`testdata/parity-golden.txt` 是旧脚本的原版计算代码对一份合成输入生成的结果，`npm run test:diary` 每次都会把 `build.mjs` 的输出和它逐字节比一遍。

2026-12-14 给血糖一览的餐次最高/最低值补时间点：`build.mjs` 在餐次记录和每日 `row.meals` 里新增 `mnAt`（窗口内最低值出现时刻，多个相同值取最早的一条，与日级 `mnAt` 口径一致）和 `mxAt`（即原 `peakAt`）。旧脚本没有这两个字段，金标准已按新输出同步更新——曾逐字节验证过除这 20 处新增外与旧金标准完全一致，其余口径未动。

## 改模板

`template.html` 里 `window.__D = {};` 是占位。改页面样式或脚本直接改模板，只要保留这一行（它是构建的替换锚点）；改完跑 `npm run diary:dash`。

## 发布

`deploy.sh` 做的事：把 `dist/index.html` 复制到临时目录，加一份 `_headers`（`Cache-Control: no-cache`，不让浏览器缓存旧版本；`X-Robots-Tag: noindex`，不让搜索引擎收录），然后 `wrangler pages deploy` 到项目 `shanjian-health` 的 `main` 分支。

脚本不写死任何绝对路径：dist 目录是参数（默认本脚本旁边的 `dist/`），临时目录用 `mktemp -d` 并在退出时清掉。它会在调用 wrangler 前清掉 `HTTP_PROXY` / `HTTPS_PROXY` / `ALL_PROXY`（含小写）——主人的环境里设了代理，wrangler 走代理会卡住，这一条不要删。
