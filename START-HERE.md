# Adventur Next — Hostinger copy. Start here.

This folder is a **complete, separate copy** of the Adventur Next website
source code, made ready for Hostinger. It is not the live site, and it does
not replace it. The live site at www.adventurnext.com is untouched.

## Read this first

[`docs/hostinger.md`](docs/hostinger.md) — the full readiness pack:
what was copied, what was replaced, the database and sign-in plans,
Hostinger settings, deploy steps, the testing checklist, and costs.

## Run this copy on your computer

```sh
bun install
bun run build:hostinger
LOCAL_AUTH=on APP_ORIGIN=http://127.0.0.1:3000 PORT=3000 node dist-server/server.mjs
```

Open http://127.0.0.1:3000. Sign-in is email + password in this copy
(`LOCAL_AUTH=on`). The first run creates an empty database in `./data`.

## Branches

- `main` — development. Work here first.
- `hostinger` — production. Hostinger deploys only this branch.

Workflow: Freebuff → GitHub → Hostinger. See `docs/hostinger.md` §2 and §9.

GitHub state (11 December 2026): the repo is
`nurulameenmjllc/ANHostinger`, private. Both branches are pushed
and identical. CI passed on `main` and on `hostinger`. Branch
protection is not set. The free plan blocks it (HTTP 403, needs
GitHub Pro for a private repo). Do not make the repo public.
Push fast-forward only. Verify after each push with
`git ls-remote origin main hostinger`. Full detail is in
`docs/github-publish.md`.

## Rules for this copy

- Never deploy untested code. Test on `main`, then merge to `hostinger`.
- Never force-push to `main` or `hostinger`. Branch protection is
  off (free plan), so this rule is the only guard.
- Never put real keys in git. `.env` and `.dev.vars` are ignored by git.
- Never touch production data without a verified backup first.
  The procedure is in `docs/backup-restore.md`.
- Do not change DNS until the checklist in `docs/hostinger.md` §10 passes
  on the temporary Hostinger URL.
