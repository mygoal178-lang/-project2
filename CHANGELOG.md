# Changelog

## 2026-12-07 — Production audit pass

### Security
- Credential vault API now requires **manager+** role (was any active member).
- Channel client helpers refuse network calls without `business_id` (offline-safe).
- Encrypted credential storage (AES-256-GCM) for Shopify, WooCommerce, Amazon, eBay, Etsy.
- Sync API loads vault secrets server-side when client omits them.

### Integrations
- Shopify & WooCommerce: live test + order sync.
- Amazon: LWA + optional SP-API SigV4 order import when AWS IAM keys are provided.
- eBay: Fulfillment API test + order list.
- Etsy: Open API shop test + receipts import.

### Tooling
- `npm run typecheck` script added.
- `npm test` no longer uses `--passWithNoTests`.
- Unit tests updated for channel helper boundary.

### Backup
- Branch `backup/pre-production-audit-2026-12-07` points at pre-audit main.

## Earlier
- Atomic RPCs: `create_order_with_stock`, `transition_order_status`, `adjust_product_stock`, `restore_order_stock`, `create_workspace_with_owner`.
- RLS + membership immutability migrations.
- Rate limiting (Upstash Redis, fail-closed in production).
