# OrderFlow — Multi-tenant E-commerce Order Management SaaS

React 19 · TypeScript · Vite · Supabase/PostgreSQL · Vercel serverless API routes

## Features
- Multi-tenant workspaces with RBAC (owner / admin / manager / staff)
- Orders with atomic stock deduction and restore on cancel/return
- Inventory, customers, expenses, analytics, invoices
- Channel integrations: Shopify, WooCommerce, Amazon (SP-API optional), eBay, Etsy
- Server-side encrypted credential vault
- Rate-limited integration APIs (Upstash Redis in production)

## Quick start (demo / offline)
```bash
bun install
bun run dev
```
Open http://localhost:3000 — works without Supabase using local demo data.

## Production setup

### 1. Environment
Copy `.env.example` → `.env` and set the same names in Vercel.

**Client:** `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`  
**Server:** `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `CREDENTIALS_ENCRYPTION_KEY`, `ALLOWED_ORIGINS`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`  
**Optional:** `AMAZON_AWS_ACCESS_KEY_ID`, `AMAZON_AWS_SECRET_ACCESS_KEY`

### 2. Database
Apply every file in `supabase/migrations/` **in filename order**.

### 3. Deploy (Vercel)
Framework Vite · Build `bun run build` or `npm run build` · Output `dist` · API under `/api`.

## Scripts
```bash
bun install
bun run typecheck
bun run lint
bun run test
bun run build
bun run test:e2e
```

## Security notes
See `docs/SECURITY_AUDIT.md` and `docs/KNOWN_LIMITATIONS.md`. Live RLS is **not** proven in CI — operators must run the procedure in `docs/TESTING_REPORT.md`.

## License
Prepared for commercial transfer of source. Third-party npm packages remain under their own licenses.
