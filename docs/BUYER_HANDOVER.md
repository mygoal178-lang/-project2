# OrderFlow — Buyer Handover

## Asset
Source code for multi-tenant order/inventory SaaS (React 19, Vite, Supabase, Vercel API routes), SQL migrations, integration routes, docs.

## Operator checklist
1. Apply all `supabase/migrations` in order.
2. Deploy to Vercel; set vars from `.env.example` (never commit secrets).
3. Create first user/workspace.
4. Run live RLS procedure in TESTING_REPORT.
5. Test one real channel with disposable credentials.

## Not included
Hosted infrastructure, exclusive ownership of upstream npm licenses, penetration test report.

Treat as a **code + schema asset**, not live revenue infrastructure, until the checklist is complete.
