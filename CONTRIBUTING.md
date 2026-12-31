# Contributing to Waqf

Thanks for helping community funds be transparent.

## Golden rules

1. **Never commit real donor, beneficiary, or fund data.** No real names,
   phone numbers, receipts, screenshots with real data, database files, or
   `.env` files. All seed/demo/test data must be clearly fictional (like the
   bundled «صندوق وقف الحي» demo). If real data is committed by accident, tell
   the maintainers immediately so history can be scrubbed.
2. **No payment processing — ever.** Waqf is record-keeping only. Do not add
   payment gateways, custody, transfers, or anything that holds/moves money.
   PRs that add payment rails will be declined on principle.
3. **Never weaken the disclaimers** (record-keeping only; zakat calculator is
   an estimate, not a fatwa) or the anonymity guarantees (anonymous donors are
   «فاعل خير», phones never appear publicly).

## Development

```bash
npm install
npm run dev          # API :4000 + web :5173
npm run typecheck    # strict TypeScript, server + client
npm test             # node:test (domain + API integration)
npm run build
```

- Keep the domain engine (`server/src/domain.ts`) pure and unit-tested —
  restriction/balance/approval/hash-chain changes need tests first.
- Money is always integer minor units; dates are ISO `yyyy-mm-dd`.
- Every query must be fund-isolated (`fund_id = ?`). No exceptions.
- Ledger payloads must stay public-safe: masked donors, never phones.
- Arabic-first UI strings; keep RTL correct.
- Minimal dependencies — justify any new one in your PR.

## Pull requests

Small, focused PRs with tests. Describe the fund-accounting or transparency
problem, not just the code change. Changes to zakat-eligibility defaults must
cite their basis and stay configurable per fund, never hard-coded as universal
religious rulings.
