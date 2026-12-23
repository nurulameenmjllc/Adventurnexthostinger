# Project instructions for coding agents

## Administrator email variables are owner-controlled

`ADMIN_EMAILS` and `MASTER_ADMIN_EMAIL` are controlled by the repository owner.

- Never change these variables in Hostinger, GitHub, workflow files, scripts, or Freebuff without the owner's explicit approval for each change.
- Before asking for approval, show only the variable name and the proposed change. Do not print the current value.
- Never copy administrator addresses from `.env`, `.env.example`, local files, tests, or Freebuff settings into Hostinger.
- Never run `hostinger hosting nodejs replace-environment-variables` to update an administrator variable. It replaces the full environment set and masks existing values.
- Do not add default administrator addresses in code, seeds, migrations, tests, or startup routines.
- A deployment, build, restart, or database migration is not approval to change these variables.
- If a variable is missing, report the missing variable name. Do not create or substitute a default admin address.
