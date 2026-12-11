# Push to Adventurnext-Hostinger (private)

The code keeps the real public contacts in `src/shared/community.ts`
(phone, Gmail address, WhatsApp invite link). You chose to keep them.
So the repo must stay private. A public repo would let anyone read the
invite link and join the WhatsApp group.

State now: history squashed to one clean first commit, plus small
follow-up commits. `main` and `hostinger` hold the same code.
`origin` points at the new repo URL. Nothing is pushed yet.

## Part 1 — Make your GitHub account safe (once, 5 minutes)

1. Sign in at github.com as `nurulameenmjllc`.
2. Open Settings → Password and authentication.
3. Turn on two-factor authentication. Use an authenticator app if you can.
4. Save the recovery codes in a safe place outside this computer.

## Part 2 — Create the empty private repo

1. Go to github.com/new.
2. Repository name: `Adventurnext-Hostinger`. Check the name matches exactly.
3. Description: leave empty, or write “Adventur Next site — Hostinger copy.”
4. Visibility: choose **Private**. This step is the whole safety.
5. Leave every box unticked: no README, no `.gitignore`, no license.
   An empty repo accepts this history as-is.
6. Click **Create repository**.
7. Do not add any collaborator yet. You alone can see the code.

## Part 3 — Protect the branches (right after creation)

This repo has one owner: you. So the rule blocks only force-push and
delete. It does **not** require a pull request. A pull-request rule
would block your normal direct pushes to `main` and slow all work.
Direct pushes by the owner stay allowed.

1. In the new repo, open Settings → Branches.
2. Click **Add classic branch protection rule**.
3. Branch name pattern: `main`. Turn on only these two:
   - Do not allow force pushes.
   - Do not allow deletions.
4. Turn **off** “Require a pull request before merging”. Leave every
   other box off too. Direct pushes by the owner stay allowed.
5. Save. Repeat for `hostinger` if you deploy from it later. For now,
   `main` is enough.
6. Open Settings → General. Turn off Wiki and Projects if you will not
   use them. Leave Issues on; the uptime check uses issues for alerts.

## Part 4 — Push this copy

Run these in this folder (`Hostingerwebsite`). Replace
`nurulameenmjllc` only if your account name is different.

```sh
git remote add origin https://github.com/nurulameenmjllc/Adventurnext-Hostinger.git
git push -u origin main hostinger
```

- First push: a browser window opens. Sign in to GitHub once.
- Confirm in the browser that both branches arrived. History starts
  with one clean first commit, then small follow-up commits.
- If you typed the remote wrong, fix it with:
  `git remote set-url origin https://github.com/nurulameenmjllc/Adventurnext-Hostinger.git`

## Part 5 — After the first push

- CI runs automatically: typecheck, tests, build. Green means the repo
  builds clean on a fresh machine.
- The uptime workflow probes the live site every 2 hours and opens an
  issue on failure. It does not change the live site.
- Keep the repo private. To make it public later, first move the real
  contacts in `src/shared/community.ts` to site settings, make a fresh
  WhatsApp invite link, and squash history again. Skipping any step
  leaks the old values in past commits forever.

## Never do

- Never change visibility to Public while the real contacts are in code.
- Never add the old repo `Adventurnext` as a remote here; it is a
  different history and a different job.
- Never commit `.env`, `.dev.vars`, the root sample CSV files, or
  `import.sql`. They stay git-ignored.
