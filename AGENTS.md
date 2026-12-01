# Repository Guidelines

## 当前运行方式

膳笺现在以飞书健康记录 Agent 为入口。处理饮食、体重、血糖、活动、常用餐或趋势请求时，先读取 [Agent.md](Agent.md)，再按其中的规则访问本工作区绑定的飞书多维表格。

本地 Web/PWA 的开发和运行已暂停。只有用户明确要求恢复时才启动本地服务或继续客户端开发。

## Project Structure & Module Organization

This repository contains 膳笺's application workspaces, UI designs, and generation tools. The product targets separate PC desktop and Android/iOS clients; their frameworks are not selected yet. The existing runnable client is a responsive Web/PWA.

- `apps/web/` owns the React/Vite client: routes, pages, UI, styles, translations, public assets, and PWA shell.
- `packages/core/` owns shared domain models, business workflows in `src/application/`, and repository/transaction contracts in `src/ports/`. It must not import React, IndexedDB/idb, client code, or browser-specific globals. Web-standard binary, crypto, fetch, and abort APIs remain runtime requirements and must be verified or adapted when a native client is selected.
- `packages/platform-browser/` implements IndexedDB storage, atomic transactions, migrations, cross-tab notifications, and storage quota queries. It depends on core; core must never depend on it.
- Future `apps/desktop/` and `apps/mobile/` own their platform entry points and UI. Create them with real implementations after selecting frameworks; do not add empty clients or duplicate business rules.

- `design.md` and `膳笺_产品需求文档_v1.0.docx` define product requirements and interaction rules.
- `design/source/` contains the shared `catalog.mjs`, Pen UI helpers, and original generators.
- `design/v2/` holds the current `shanjian-v2.pen`, generators in `source/`, images in `assets/` and `previews/`, and validation records in `evidence/`.

Edit generators before regenerating `source/generated/`. Preserve the original `design/shanjian.pen` and `design/preview.html` for comparison. Keep assets beside Pen files and retain attribution in `assets/sources.json`.

## Build, Test, and Development Commands

Run from the repository root with Node.js and npm. The root `package.json` and lockfile manage all workspaces; do not add client-specific lockfiles.

- `npm ci`: install workspace dependencies.
- `npm run dev`: start the Web client at `http://127.0.0.1:5173`.
- `npm run check`: check dependency boundaries, workspace types, test types, and bilingual message keys.
- `npm test`: run shared domain, browser storage, business integration, and React component tests.
- `npm run build`: build the Web client and its versioned offline shell in `apps/web/dist/`.
- `npm run preview`: serve the production Web build.
- `npm run test:browser`: run the browser regression suite.
- `npm run test:offline`: run the production/offline suite, including offline storage and upgrade checks.

- `node design/v2/source/build.mjs`: generate mobile/state scripts and copy assets.
- `node design/v2/source/build-desktop.mjs`: generate the desktop script.
- `node design/v2/source/build-checks.mjs`: generate inspection and export scripts.
- `node design/v2/source/run.mjs <stage> <script>`: execute a script through Pen CLI and save the design.
- `node design/v2/source/build-gallery.mjs`: rebuild the gallery, contact sheets, and export manifest.
- `node design/v2/source/validate.mjs`: check saved evidence and write `design/v2/evidence/verification.json`.

Configure machine-specific Pen CLI, `sharp`, and export paths before use. Generating scripts alone does not update the Pen document. Open `design/v2/preview.html` locally to review results.

## Coding Style & Naming Conventions

Use TypeScript for application packages and ESM in `.mjs` tooling, single quotes, semicolons, and `camelCase`. Match existing compact formatting; indent expanded blocks with two spaces. Import other workspaces through `@shanjian/core/...` or `@shanjian/platform-browser/...` package exports; do not use relative paths into another workspace. Business services receive the core `Repository` interface; only the platform implementation and its tests access native database handles. Preserve atomic commits, revision checks, operation idempotency, and recovery snapshots when adding another storage backend. Use kebab-case script names and preserve screen IDs such as `S06`, `F01`, `U08`, `D02`, and `Q01`. No formatter or linter is configured.

## Testing Guidelines

Vitest runs unit/integration/component tests from the root configuration; Playwright configurations live in `apps/web/` and start the production build. Shared domain tests live beside core, browser storage tests beside platform-browser, and Web integration/component/browser tests in apps/web. No coverage threshold is configured. Verify migrations against existing databases, recovery round trips and conflicts, AI authorization changes, and offline reload/update behavior when changing package boundaries. Run browser configurations sequentially because both use port 5173.

For design changes, refresh Pen layout reports and exports before validation. Checks cover 69 canonical screens, eight 360 px samples, requirement references, clipping, text size, gallery links, and contrast. Visually inspect changed mobile, desktop, and bilingual layouts. Static evidence does not establish working product behavior.

## Commit & Pull Request Guidelines

Git metadata is unavailable in this snapshot, so historical conventions cannot be verified. Use `type: 中文说明`, for example `docs: 更新贡献指南`. PRs should describe intent, identify affected screen/FR/AC IDs, link relevant issues, include before/after screenshots for visual changes, and report validation commands and results.
