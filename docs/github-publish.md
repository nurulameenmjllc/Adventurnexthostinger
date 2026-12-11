# GitHub repo — nurulameenmjllc/ANHostinger (private)

The code keeps the real public contacts in `src/shared/community.ts`
(phone, Gmail address, WhatsApp invite link). You chose to keep them.
So the repo must stay private. A public repo would let anyone read the
invite link and join the WhatsApp group.

## State now (checked 11 December 2026)

- Repository: `nurulameenmjllc/ANHostinger`, **private**.
- `origin` in this copy: `https://github.com/nurulameenmjllc/ANHostinger.git`
- Both branches pushed and identical at `ff418fd`:
  `ff418fd26a5892f88f70a083883bec871686b214`
- CI: **passed on `main`** (run 48865760790, job “Typecheck, tests and
  build”). The first push did not start CI. A manual dispatch was used.
- Branch protection: **not set, and blocked by the free plan**.
  GitHub returns HTTP 403: “Upgrade to GitHub Pro or make this
  repository public to enable this feature.” Both branches are
  unprotected. Do not make the repo public for this. See below.
- Nothing is deployed. DNS is unchanged. The live site is untouched.

## Part 1 — Make your GitHub account safe (once, 5 minutes)

1. Sign in at github.com as `nurulameenmjllc`.
2. Open Settings → Password and authentication.
3. Turn on two-factor authentication. Use an authenticator app if you can.
4. Save the recovery codes in a safe place outside this computer.

## Part 2 — The repository (already done)

The repo exists as `nurulameenmjllc/ANHostinger` and is private.
Note the real name: `ANHostinger`, not `Adventurnext-Hostinger`.
The old name `Adventurnext-Hostinger` does not exist. A push to it
fails with “Repository not found”, even while signed in to the owner
account that holds `ANHostinger`.

History starts with one clean first commit, then small follow-up
commits. `main` and `hostinger` hold the same code.

## Part 3 — Branch protection (blocked by the free plan)

Classic branch protection needs GitHub Pro for a private repo.
The free plan returns HTTP 403 for both `main` and `hostinger`,
and for rulesets. So **no protection is set on either branch**.

Intended rule, for when the plan allows it:

- Do not allow force pushes.
- Do not allow deletions.
- Do **not** require a pull request. This repo has one owner.
  Direct pushes by the owner stay allowed.

Until protection exists, a local hook is the guard. It lives in this
repo at `.githooks/pre-push`. Turn it on once per clone:

```sh
npm run hooks:install     # sets core.hooksPath = .githooks
```

With the hook on, a push is **blocked** when it would:

- delete `main` or `hostinger`;
- force-push either branch (a push that does not contain the remote
  commit).

Normal fast-forward pushes still work. The hook is local: another
clone or another computer must run `npm run hooks:install` too, and
`git push --no-verify` skips it. So also work safely like this:

- Push only with fast-forward pushes. Never force-push.
- Never use `git push --no-verify` on these branches.
- Verify after every push: `git ls-remote origin main hostinger`
  must show the same commit as local `main` and `hostinger`.
- Never make the repo public to unlock protection. A public repo
  would leak the real contacts in the code. Stay private instead.
- Optional: upgrade to GitHub Pro, then set the rule above for
  `main` first, and for `hostinger` if you deploy from it.

Also, if you will not use them, turn off Wiki and Projects in
Settings → General. Leave Issues on; the uptime check uses issues
for alerts.

## Part 4 — Push this copy (for reference)

Run these in this folder (`Hostingerwebsite`):

```sh
git remote set-url origin https://github.com/nurulameenmjllc/ANHostinger.git
git push -u origin main hostinger
```

- Confirm in the browser that both branches arrived.
- Verify with `git ls-remote origin`.

## Part 5 — After the first push

- CI runs on manual dispatch and on later pushes (docs-only changes
  are ignored). Green means the repo builds clean on a fresh machine.
  First CI run on `main`: passed (run 48865760790).
- The uptime workflow has its schedule turned off until cutover.
  It probes the live site only when started by hand. It does not
  change the live site.
- Keep the repo private. To make it public later, first move the real
  contacts in `src/shared/community.ts` to site settings, make a fresh
  WhatsApp invite link, and squash history again. Skipping any step
  leaks the old values in past commits forever.

## Never do

- Never change visibility to Public while the real contacts are in code.
- Never force-push to `main` or `hostinger`.
- Never add the old repo `Adventurnext` as a remote here; it is a
  different history and a different job.
- Never commit `.env`, `.dev.vars`, the root sample CSV files, or
  `import.sql`. They stay git-ignored.
