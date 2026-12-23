<!-- English, Tiếng Việt, and 中文 are all welcome in PR descriptions. -->

## Summary

<!-- What changed, and why? Link the issue it fixes, e.g. "Fixes #12". -->

## Type of change

- [ ] Bug fix
- [ ] New feature
- [ ] Documentation only
- [ ] Refactor / build / CI (no behavior change)

## Checks run

<!-- CI runs these on Ubuntu + Windows. Tick what you ran locally and paste
     the real result (counts), not just "passed". -->

- [ ] `pnpm typecheck`
- [ ] `pnpm lint`
- [ ] `pnpm test`
- [ ] `pnpm build`

Result:

```text
<!-- e.g. Vitest 257/257, smoke 63/63 -->
```

## Ground rules (see [CONTRIBUTING.md](../CONTRIBUTING.md))

- [ ] TypeScript strict: no `any` shortcuts, no `@ts-ignore`, no TODO stubs
      in the main flow; unsupported platform features return an explicit
      `{ ok: false, unsupported: true }` instead of faking success.
- [ ] OS commands go through `PlatformAdapter` with `execFile` and fixed
      argument lists; no user input is interpolated into a shell.
- [ ] Security invariants are preserved (localhost-only PIN/settings,
      token hashes only, remote control off by default, no symlink escape
      on upload/download, atomic JSON state writes).
- [ ] New API behavior has Vitest/Supertest coverage.
- [ ] No secrets, PINs, tokens, or personal data in code, tests, or docs.
- [ ] New dependencies (if any) are MIT-compatible or documented in
      `NOTICE.md` with their license.

## Docs & honesty

- [ ] User-visible changes are noted in `CHANGELOG.md` / `PROGRESS.md`.
- [ ] README updates are mirrored in `README.md`, `README.vi.md`, and
      `README.zh-CN.md` (or the gap is called out below).
- [ ] Anything not measured on real Windows/iPhone hardware is stated as
      not yet measured — no implied "works 100%".

## Notes for reviewers

<!-- Risks, trade-offs, screenshots, or follow-ups. -->
