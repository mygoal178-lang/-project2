# OrderFlow Security Audit

**Status:** Partial verification. Unit tests cover helpers and contracts; **live RLS isolation against a real Supabase project is not run in CI.**

## Authentication
- Supabase Auth for production sessions.
- Default UI role is `staff` until active workspace membership is applied.
- Demo role switch disabled when Supabase is configured (unless `VITE_ENABLE_DEMO_MODE=true`).

## Authorization / RLS
- Membership helpers with SECURITY DEFINER and fixed `search_path` (see migrations).
- Workspace bootstrap via `create_workspace_with_owner` RPC only.
- Member INSERT only by existing owner/admin.
- Trigger blocks self-promotion and last-owner removal.
- Business-scoped tables use `is_business_member(business_id)`.

## Secrets
- Integration credentials: server-side AES-256-GCM.
- Ciphertext is never selected into the browser.
- No service-role key in frontend bundles.

## API
- JWT required on integration routes.
- Credential save/sync/test require **manager+**.
- SSRF: HTTPS-only, hostname denylist, DNS private-IP checks, redirect:error, timeouts.
- Rate limiting: Upstash Redis required in production (**fail closed** without Redis).

## Residual risks
- Live two-user RLS proof must be run by the operator (see TESTING_REPORT).
- DNS rebinding residual risk (Node fetch does not pin resolved IP).
- Amazon order import needs AWS IAM keys in addition to LWA.

## Not claimed
- Bank-grade security.
- Fully verified multi-tenant isolation without live evidence.
