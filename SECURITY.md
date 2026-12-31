# Security & Privacy

Waqf stores community-fund records: donor names/phones (optional), pledges,
expenses, and approvals. Treat a Waqf database as sensitive community data.

> ⚠️ **Record-keeping only.** Waqf never processes payments, holds, or moves
> money. The zakat calculator is an estimate helper, not a fatwa or financial
> advice.

## Built-in protections

- **Fund isolation**: every query is scoped by `fund_id`; one fund can never
  read another fund's donations, pledges, expenses, or reports.
- **Public-page privacy**: ledger payloads are stored public-safe (anonymous
  donors masked as «فاعل خير», named donors as initials by default, phones
  never included). The public endpoint is rate-limited.
- **Beneficiary privacy by design**: no personal beneficiary data is stored —
  only anonymized categories and counts.
- **Tamper evidence**: append-only SHA-256 hash chain over donations,
  expenses, allocations, and voids; verification is shown publicly.
- **Passwords**: scrypt-hashed; sessions are HS256 tokens (7-day expiry).
- **Audit + notifications log** per fund for key actions.

## Deployment guidance

- Set a strong `JWT_SECRET` in production; never use the dev default.
- Serve behind HTTPS (reverse proxy).
- Disable the demo seed in production: `SEED_DEMO=0`. If the fictional demo
  was seeded, change or delete the demo account before real use.
- Back up `DATABASE_PATH` (SQLite file + `-wal`) regularly, encrypted,
  off-site. Test restores.
- Restrict filesystem access to the database; run as a non-root user
  (the Docker image already does).
- Keep Node and dependencies updated; review `npm audit` output.

## Reporting vulnerabilities

Email futuremind.ps@gmail.com with details. Please do not open public issues
for security reports, and never include real donor/fund data in a report —
use fictional examples.
