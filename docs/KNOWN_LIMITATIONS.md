# Known Limitations

## Critical for operators
1. **Migrations must be applied manually** in the Supabase SQL editor (or CLI) in timestamp order under `supabase/migrations/`.
2. **Production rate limits require Upstash Redis.** Without `UPSTASH_REDIS_*`, integration APIs fail closed in production.
3. **Credential vault requires `CREDENTIALS_ENCRYPTION_KEY`** (≥ 32 characters) on the server.

## Integrations
| Channel | Test | Order sync | Notes |
|---------|------|------------|-------|
| Shopify | Yes | Yes | Admin API access token |
| WooCommerce | Yes | Yes | REST API key + secret |
| Amazon | LWA always; SP-API if AWS keys set | SP-API when IAM keys present | Needs LWA + optional AWS SigV4 |
| eBay | Yes | Yes | User OAuth access token (Fulfillment API) |
| Etsy | Yes | Yes | OAuth token + app API key + shop_id |

Amazon without AWS IAM keys can still validate LWA but will not import orders.

## Not included / partial
- Full Stripe billing webhooks and plan enforcement UI are optional stubs.
- Courier Pathao/Steadfast/RedX adapters may run in manual/graceful-fallback mode without live API keys.
- Live Supabase RLS cross-tenant tests require a provisioned project (not run in CI).
- Playwright E2E against production auth needs configured credentials.

## Demo mode
When `VITE_SUPABASE_*` is unset, the app runs offline demo data. Role switching and reset-demo are demo-only and disabled when Supabase is configured unless `VITE_ENABLE_DEMO_MODE=true`.
