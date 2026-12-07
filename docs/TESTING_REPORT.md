# Testing Report

## Automated (CI)

```bash
bun install
bun run typecheck
bun run lint
bun run test
bun run build
bun run test:e2e
```

## Live Supabase RLS (operator — not CI)

1. Create users A and B.
2. As A, create workspace and product/order.
3. As B, confirm no access to A's data.
4. Invite B as staff; confirm no integration management and no self-promotion.
5. Confirm last-owner protection.
6. Integration APIs: no JWT → 401; staff → 403.

Never paste service-role keys into chat.
