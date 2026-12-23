# Contributing to AirBridge

Thanks for helping! AirBridge is a pnpm + TypeScript-strict monorepo.
Issues and PRs are welcome in **English, Tiếng Việt, or 中文** — use the
[bug report](.github/ISSUE_TEMPLATE/bug_report.yml) /
[feature request](.github/ISSUE_TEMPLATE/feature_request.yml) templates;
security issues go privately via [SECURITY.md](SECURITY.md), never as a
public issue.

## Short summary (EN / VI / 中文)

**English:** Install with `pnpm install --frozen-lockfile` (Node.js ≥ 20,
pnpm 10). Before a PR, `pnpm typecheck`, `pnpm lint`, `pnpm test`, and
`pnpm build` must all pass. Keep TypeScript strict (no `any`/`@ts-ignore`,
no fake success), run OS commands only through `PlatformAdapter` +
`execFile`, preserve the security invariants below, add tests for new API
behavior, and state plainly what was not measured on real hardware.

**Tiếng Việt:** Cài bằng `pnpm install --frozen-lockfile` (Node.js ≥ 20,
pnpm 10). Trước khi mở PR, cả bốn lệnh `pnpm typecheck`, `pnpm lint`,
`pnpm test`, `pnpm build` phải qua. Giữ TypeScript strict (không `any`/
`@ts-ignore`, không giả lập thành công), lệnh hệ điều hành chỉ qua
`PlatformAdapter` + `execFile`, giữ nguyên các bất biến bảo mật bên dưới,
thêm test cho hành vi API mới, và ghi rõ phần chưa đo trên máy thật.

**中文：** 使用 `pnpm install --frozen-lockfile` 安装（Node.js ≥ 20、
pnpm 10）。提交 PR 前，`pnpm typecheck`、`pnpm lint`、`pnpm test`、
`pnpm build` 四项必须全部通过。保持 TypeScript strict（不用 `any`/
`@ts-ignore`，不伪造成功），系统命令只能经 `PlatformAdapter` +
`execFile` 执行，保留下文的安全不变量，为新的 API 行为添加测试，
并如实说明哪些内容尚未在真实硬件上验证。

Full details below (English).

## Setup

Requirements: Node.js ≥ 20, pnpm 10 (version pinned in `packageManager`).

```bash
pnpm install --frozen-lockfile
pnpm build
pnpm start          # server on http://localhost:8765 (desktop UI at /desktop)
```

## Before opening a PR

All four must pass (CI runs them on Ubuntu + Windows):

```bash
pnpm typecheck
pnpm lint
pnpm test           # builds shared+server+web, Vitest + Supertest, real-HTTP smoke
pnpm build
```

## Ground rules

- **TypeScript strict, no `any` shortcuts, no `@ts-ignore`, no TODO stubs in the
  main flow.** If a platform feature cannot work, return an explicit
  `{ ok: false, unsupported: true }` — never fake success.
- **OS commands** go through `PlatformAdapter` (`apps/server/src/platform.ts`)
  using `execFile` with fixed argument lists. Never interpolate user input into a shell.
- **Security invariants:** PIN creation / device revoke / settings changes are
  localhost-only and reject cross-origin/foreign-Host browser requests;
  device tokens are stored only as SHA-256 hashes; remote control stays off
  by default; open-URL accepts http/https only; uploads reserve their
  destination exclusively (no symlink escape, no concurrent overwrite);
  downloads never follow symlinks out of the receive folder; JSON state
  writes are atomic (tmp + fsync + rename) and corrupt state must not crash
  startup.
- **Tests:** add Vitest/Supertest coverage for new API behavior. Test doubles for
  `PlatformAdapter` live in `apps/server/test/helpers.ts` and must never ship in
  the main flow.
- **Honesty in docs:** if something was not measured on real Windows/iPhone
  hardware, say so in README/PROGRESS/VERDICT instead of implying it works.
- **Licenses:** new dependencies must be MIT-compatible (or clearly documented in
  `NOTICE.md` with their license, like libheif-js LGPL-3.0).

## Project layout

| Path | What |
|---|---|
| `apps/server` | Fastify server (API, WebSocket, PWA hosting, PlatformAdapter) |
| `apps/web` | React PWA (mobile `/`, desktop `/desktop`) |
| `apps/desktop` | Electron Tray app + electron-builder config |
| `packages/shared` | Shared TypeScript types |
| `shortcuts/` | iOS Shortcuts step-by-step guide (Vietnamese) |
| `scripts/` | Smoke test, Windows Firewall helper |

## Commits & releases

Milestones are tagged `v0.1.0`, `v0.2.0`, `v0.3.0`, `v1.0.0`, `v1.0.1`, …
Pushing a `v*` tag triggers the Windows release workflow (NSIS + Portable
`.exe`); the tag must match the `version` in the root `package.json`.
Update `CHANGELOG.md` and `PROGRESS.md` with user-visible changes.
