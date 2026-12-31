# Waqf (وقف) — Community Fund Transparency

[![CI](https://github.com/futuremind-ps/waqf/actions/workflows/ci.yml/badge.svg)](https://github.com/futuremind-ps/waqf/actions/workflows/ci.yml)
![License: MIT](https://img.shields.io/badge/license-MIT-green.svg)
![Node](https://img.shields.io/badge/node-%3E%3D22.5-brightgreen.svg)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-blue.svg)
![Arabic-first RTL](https://img.shields.io/badge/Arabic--first-RTL-0b3d2e.svg)

**The Arabic-first community fund transparency system. Every donation, every expense, in the open.**

Built for mosque committees, charities, neighborhood funds, and alumni/community
funds in the Arab world: record donations by category, enforce fund-accounting
restriction rules, approve expenses collectively, and publish a public
transparency page backed by a tamper-evident hash-chained ledger.

> ⚠️ **Record-keeping only.** Waqf never processes payments, holds money, or
> moves money. Donations and expenses happen outside the system (cash, bank
> transfer, …) and are *recorded* here for documentation and transparency.
> The zakat calculator is an estimate helper only — **not a fatwa and not
> financial advice**. Consult trusted scholars for your situation.

[العربية](README.ar.md)

## Features

- **Fund accounting with restriction rules**
  - Donation categories: **zakat / sadaqah / waqf / general**, each with its own balance.
  - Zakat money may only fund zakat-eligible expense categories (poor, needy,
    debtors, stranded, orphans, widows, medical aid, education — configurable
    per fund); violations are rejected by the server.
  - **Waqf principal preservation**: waqf donations are flagged as principal;
    only returns are spendable — spending beyond non-principal returns raises a
    clear warning, and principal/returns are tracked separately.
  - Category balances never go negative: committed expenses
    (pending + approved + paid) may not exceed what a category received.
- **Projects/campaigns** with goals, category restrictions, dates, progress
  bars, and donation allocation splits that must sum exactly to the donation.
- **Donations** with optional donor name/phone, anonymous flag, cash/transfer
  method, printable **QR receipt**, and voiding that appends a ledger entry
  (nothing is silently deleted).
- **Recurring pledges** (monthly with month-end clamp / weekly): schedule,
  due/overdue states, fulfillment payments matched to earliest unpaid periods,
  completion %.
- **Expense approval workflow**: small amounts auto-approved, medium need 1
  approver, large need 2 distinct approvers; nobody can approve their own
  expense; states `pending → approved → paid` / `rejected`.
- **Public transparency page** at `/fund/:slug`: balances by category, project
  progress, anonymized recent ledger entries, beneficiary category counts, and
  a **hash-chain verification badge**. No donor phones, anonymous donors always
  appear as «فاعل خير», named donors as initials by default. Rate-limited.
- **Append-only SHA-256 hash chain** over donations/expenses/allocations/voids
  (`prev|seq|type|payload`) — any retroactive edit breaks the chain visibly.
- **Zakat calculator** (public + in-app): 2.5%, gold nisab 85 g / silver
  595 g with user-entered price per gram, debt deduction, hawl note, estimate
  disclaimer.
- **Beneficiaries by design without personal data**: only anonymized
  categories and counts are stored — never names or IDs.
- **Dashboard & reports**: balances by category, this month in/out, pending
  approvals, overdue pledges, monthly/annual aggregation, expense ratio, top
  projects, CSV exports (donations/expenses/annual) with UTF-8 BOM, printable
  per-donor statement by phone (admin only).
- **Arabic-first RTL PWA**: deep green + gold identity, responsive sidebar
  shell, print styles, Arabic normalization (ة/ه، ي/ى، إ/أ، diacritics,
  Arabic-Indic digits), +970 phone normalization.
- **Notifications log + audit log** with a channel abstraction (log only;
  WhatsApp/SMS are pluggable later and intentionally not wired).

## Fund-accounting rules, explained

| Rule | Behavior |
| --- | --- |
| Zakat restriction | An expense sourced from `zakat` must target a zakat-eligible category, else `400`. |
| Waqf principal | Waqf donations default to principal; returns are recorded with `is_principal=false`. Spending beyond returns warns. |
| Never negative | `committed (pending+approved+paid) + new ≤ received` per category, else `400`. |
| Project restriction | A project may accept only one donation category (e.g. zakat-only). |
| Allocation splits | Splits must sum exactly to the donation amount; duplicates rejected. |
| Approvals | `≤ small` auto · `≤ medium` 1 approver · above 2 distinct; recorder ≠ approver. |

## Quickstart

```bash
npm install
npm run dev        # API :4000 + web :5173 (Arabic RTL)
npm test           # node:test — domain engine + API integration
npm run typecheck  # strict TypeScript, server + client
npm run build      # dist-server + dist-client
npm start          # production server on :4000
```

Docker: `docker compose up --build` → http://localhost:4000

### Demo (fictional)

On first run with an empty database, a fictional fund **«صندوق وقف الحي»**
(`waqf-demo`) is seeded: 4 projects, ~20 donations across categories
(including anonymous and zakat), pledges, and expenses in
pending/approved/paid states.

- Login: `demo@waqf.app` / `demo1234` (clearly fictional — change/remove in production)
- Public page: `/fund/waqf-demo`
- Disable seeding: `SEED_DEMO=0`

## Architecture

```
client/   React 19 + Vite + TypeScript (strict), Arabic-first RTL, PWA
server/
  src/domain.ts   Pure, dependency-free engine: restriction rules, balances,
                  allocation splits, pledge schedules, approval state machine,
                  SHA-256 hash chain, donor masking, zakat calc, aggregation,
                  Arabic/phone normalization, CSV (BOM)
  src/app.ts      Express 4 API; every query scoped by fund_id
  src/db.ts       SQLite via node:sqlite (WAL, FK, versioned migrations)
  src/auth.ts     scrypt passwords + HS256 tokens
  src/seed.ts     Idempotent fictional demo seed (empty DB only)
  tests/          node:test — domain units + API integration
```

Money is always **integer minor units**. Runtime deps only:
`react`, `react-dom`, `express`, `qrcode`.

## API (summary)

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/api/health` | status + disclaimer |
| POST | `/api/auth/register` · `/login` · `/logout` | fund account |
| GET | `/api/public/fund/:slug` | public transparency (rate-limited, masked) |
| POST | `/api/public/zakat-calc` | estimate only |
| GET/PUT | `/api/me` · `/api/settings` | thresholds, eligible categories, donor display |
| GET | `/api/dashboard` | KPIs + balances + chain status |
| CRUD | `/api/projects[/:id]` | goals, restrictions, progress |
| GET/POST | `/api/donations` | search, allocation splits |
| POST | `/api/donations/:id/void` · GET `…/receipt` | void w/ ledger entry · QR receipt |
| CRUD | `/api/pledges[/:id]` · POST `…/fulfill` | schedules + fulfillment matching |
| GET/POST | `/api/expenses` | restriction + balance enforcement |
| POST | `/api/expenses/:id/approve\|reject\|pay` | approval state machine |
| GET | `/api/reports/summary` · `donations.csv` · `expenses.csv` · `annual.csv` | BOM CSV |
| GET | `/api/donor-statement?phone=` | admin-only printable statement |
| GET | `/api/ledger` · `/api/beneficiaries` · `/api/notifications` · `/api/audit` | transparency + logs |

## Limitations (honest)

- **One account per fund.** Approvers are recorded by name within the fund
  account (small-committee model); there are no separate approver logins/PINs
  yet, so name-based separation relies on committee trust + the audit/ledger
  trail.
- **No payment processing — by design.** No gateways, no custody, no transfers.
- **Zakat calculator is an estimate**, not a fatwa; nisab prices are
  user-entered and hawl tracking is a note, not automated.
- Notifications are **log-only**; WhatsApp/SMS channels are documented as
  pluggable but not wired (no credentials, nothing is sent).
- Single-currency per fund; no multi-branch consolidation yet.

## Roadmap

- Multi-user committee accounts with roles (recorder/approver/viewer) + PINs
- WhatsApp/SMS notification providers behind the channel abstraction
- Receipt verification page by code; annual public report PDF
- Multi-currency funds and Hijri calendar views for zakat hawl tracking

## Contributing & security

See [CONTRIBUTING.md](CONTRIBUTING.md) (golden rule: **never commit real donor
data; no payment processing**) and [SECURITY.md](SECURITY.md).

## License

MIT © FutureMind Technologies
