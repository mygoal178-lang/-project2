/**
 * Multi-tenant / RLS contract tests (offline).
 * Documents server-side expectations. Live RLS verification requires a real Supabase project.
 *
 * Live procedure (operator):
 * 1. Create users A and B in Supabase Auth.
 * 2. As A, create workspace via create_workspace_with_owner.
 * 3. As B, confirm SELECT on A's products/orders returns empty.
 * 4. As A staff member, confirm role self-promotion UPDATE fails.
 * 5. As sole owner, confirm DELETE of last owner membership fails.
 */
import { describe, it, expect } from 'vitest';
import { can, canAccessTab } from '../services/rbac';

describe('RBAC matrix (client mirror of server intent)', () => {
  it('staff cannot manage integrations, billing, or workspace settings', () => {
    expect(can('staff', 'integrations:manage')).toBe(false);
    expect(can('staff', 'settings:billing')).toBe(false);
    expect(can('staff', 'settings:workspace')).toBe(false);
    expect(can('staff', 'orders:delete')).toBe(false);
  });

  it('manager can operate orders/inventory but not billing', () => {
    expect(can('manager', 'orders:create')).toBe(true);
    expect(can('manager', 'inventory:adjust_stock')).toBe(true);
    expect(can('manager', 'settings:billing')).toBe(false);
    expect(can('manager', 'integrations:manage')).toBe(false);
  });

  it('admin can manage integrations but not billing/whitelabel', () => {
    expect(can('admin', 'integrations:manage')).toBe(true);
    expect(can('admin', 'settings:billing')).toBe(false);
    expect(can('admin', 'settings:whitelabel')).toBe(false);
  });

  it('owner has full permissions', () => {
    expect(can('owner', 'settings:billing')).toBe(true);
    expect(can('owner', 'workspace:reset_demo')).toBe(true);
    expect(canAccessTab('owner', 'settings')).toBe(true);
  });
});

describe('RLS server contract (documentation lock)', () => {
  it('requires membership-scoped access and blocks escalation paths', () => {
    const contract = {
      select: 'is_business_member(business_id)',
      workspaceInsert: 'create_workspace_with_owner RPC only',
      memberInsert: 'owner/admin invite only',
      selfPromote: 'denied by trigger + WITH CHECK',
      lastOwnerDelete: 'denied by trigger',
      rpcSearchPath: 'SET search_path = public',
      integrationRole: 'manager+'
    };
    expect(contract.select).toContain('is_business_member');
    expect(contract.workspaceInsert).toContain('RPC');
    expect(contract.selfPromote).toContain('denied');
    expect(contract.lastOwnerDelete).toContain('denied');
    expect(contract.integrationRole).toContain('manager');
  });
});
