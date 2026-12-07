# OrderFlow — Multi-tenant E-commerce Order Management SaaS

React 19 · TypeScript · Vite · Supabase/PostgreSQL · Vercel serverless API routes

## Features
- Multi-tenant workspaces with RBAC (owner / admin / manager / staff)
- Orders with atomic stock deduction and restore on cancel/return
- Inventory, customers, expenses, analytics, invoices
- Channel integrations: **Shopify**, **WooCommerce**, **Amazon** (SP-API optional), **eBay**, **Etsy**
- Server-side encrypted credential vault; secrets never returned to the browser
- Rate-limited integration APIs (Upstash Redis in production)

## Quick start (demo / offline)
```bash
npm install
npm run dev
```
Open http://localhost:3000 — works without Supabase using local demo data.

## Production setup

### 1. Environment
Copy `.env.example` → `.env` (local) and set the same names in Vercel.

**Client (public):**
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

**Server-only (never use `VITE_` prefix):**
- `SUPABASE_URL`
- `SUPABASE_SERVICE_ROLE_KEY`
- `CREDENTIALS_ENCRYPTION_KEY` (≥ 32 chars)
- `ALLOWED_ORIGINS` (comma-separated app origins)
- `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`
- Optional: `AMAZON_AWS_ACCESS_KEY_ID` / `AMAZON_AWS_SECRET_ACCESS_KEY`

### 2. Database migrations
In Supabase → SQL Editor, run every file in `supabase/migrations/` **in filename order**.
Key RPCs: `create_workspace_with_owner`, `create_order_with_stock`, `transition_order_status`, `adjust_product_stock`, `restore_order_stock`.

### 3. Deploy (Vercel)
- Framework: Vite · Build: `npm run build` · Output: `dist`
- API routes under `/api` deploy as serverless functions
- Set all server env vars above

### 4. First owner
Register via the app → create workspace (RPC assigns owner membership).

## Scripts
```bash
npm run typecheck   # tsc --noEmit
npm run lint        # same as typecheck
npm test            # vitest unit tests
npm run build
npm run test:e2e    # Playwright (requires install)
```

## Security notes
- RLS isolates data by `is_business_member(business_id)`
- Integration connect/sync/credential save require **manager+**
- SSRF protections on store URLs (HTTPS, private IP/DNS checks)
- See `docs/KNOWN_LIMITATIONS.md` and `docs/SECURITY_AUDIT.md`

## License
Prepared for commercial transfer of source. Third-party npm packages remain under their own licenses (MIT/Apache typically). Do not claim exclusive ownership of upstream dependencies.
