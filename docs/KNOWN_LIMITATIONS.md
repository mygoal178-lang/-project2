# Known Limitations

## Critical for operators
1. Apply all `supabase/migrations` in order.
2. Production rate limits require Upstash Redis (fail closed without it).
3. Credential vault requires `CREDENTIALS_ENCRYPTION_KEY` (>= 32 chars).

## Integrations

| Channel | Test | Sync | Notes |
|---------|------|------|-------|
| Shopify | Yes | Yes | Admin API token |
| WooCommerce | Yes | Yes | REST key + secret |
| Amazon | LWA / SP-API optional | SP-API with AWS keys | Without AWS: no order import |
| eBay | Yes | Yes | OAuth user token |
| Etsy | Yes | Yes | OAuth + app key + shop_id |

## Cloud vs demo
- Demo: localStorage when Supabase unset.
- Cloud: mutations via supabaseRepo/RPCs; store does not persist business data to localStorage when Supabase is configured.
- Courier shipment paths may remain local-only.

## Not claimed
- Fully production-ready without operator configuration.
- Bank-grade certification.
- Live RLS proven in CI.
