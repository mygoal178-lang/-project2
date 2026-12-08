/**
 * Supabase-backed repository for OrderFlow production mode.
 * Workspace creation uses create_workspace_with_owner RPC only.
 * Order creation uses create_order_with_stock RPC.
 * Order status uses transition_order_status RPC (atomic).
 * Stock adjust uses adjust_product_stock RPC.
 */
import { supabase, isSupabaseConfigured } from '../../lib/supabase';
import { createWorkspaceWithOwnerRpc } from './workspaceRpc';

export type RepoResult<T> = { success: true; data: T } | { success: false; error: string };

function client() {
  if (!isSupabaseConfigured || !supabase) {
    throw new Error('Supabase is not configured');
  }
  return supabase;
}

/** Map UI product shape to products table columns (title, sku, purchase_price, ...). */
function sanitizeProductRow(row: Record<string, unknown>): Record<string, unknown> {
  const title = String(row.title || row.name || '').trim();
  const sku =
    String(row.sku || '').trim() ||
    `SKU-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
  const out: Record<string, unknown> = {
    business_id: row.business_id,
    title,
    sku,
    barcode: row.barcode ?? null,
    category: row.category || 'General',
    description: row.description ?? null,
    purchase_price: Number(row.purchase_price ?? row.cost_price ?? 0) || 0,
    selling_price: Number(row.selling_price ?? row.price ?? 0) || 0,
    stock: Math.max(0, Math.floor(Number(row.stock) || 0)),
    min_stock_alert: Math.max(0, Math.floor(Number(row.min_stock_alert) || 5)),
    status: row.status || 'active',
    image_url: row.image_url ?? row.imageUrl ?? null
  };
  if (row.id) out.id = row.id;
  return out;
}

function sanitizeProductUpdates(updates: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (updates.title !== undefined || updates.name !== undefined) {
    out.title = String(updates.title || updates.name || '').trim();
  }
  if (updates.sku !== undefined) out.sku = String(updates.sku).trim();
  if (updates.barcode !== undefined) out.barcode = updates.barcode;
  if (updates.category !== undefined) out.category = updates.category;
  if (updates.description !== undefined) out.description = updates.description;
  if (updates.purchase_price !== undefined || updates.cost_price !== undefined) {
    out.purchase_price = Number(updates.purchase_price ?? updates.cost_price ?? 0) || 0;
  }
  if (updates.selling_price !== undefined || updates.price !== undefined) {
    out.selling_price = Number(updates.selling_price ?? updates.price ?? 0) || 0;
  }
  if (updates.stock !== undefined) {
    out.stock = Math.max(0, Math.floor(Number(updates.stock) || 0));
  }
  if (updates.min_stock_alert !== undefined) {
    out.min_stock_alert = Math.max(0, Math.floor(Number(updates.min_stock_alert) || 5));
  }
  if (updates.status !== undefined) out.status = updates.status;
  if (updates.image_url !== undefined || updates.imageUrl !== undefined) {
    out.image_url = updates.image_url ?? updates.imageUrl ?? null;
  }
  return out;
}

function normalizeProduct(p: any) {
  return {
    ...p,
    name: p?.name || p?.title || 'Product',
    title: p?.title || p?.name || 'Product',
    stock: Number(p?.stock) || 0,
    min_stock_alert: Number(p?.min_stock_alert) || 5,
    purchase_price: Number(p?.purchase_price) || 0,
    selling_price: Number(p?.selling_price) || 0,
    variants: Array.isArray(p?.variants) ? p.variants : [],
    image_url: p?.image_url || '',
    category: p?.category || 'General',
    status: p?.status || 'active'
  };
}

function sanitizeCustomerRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {
    business_id: row.business_id,
    name: String(row.name || '').trim() || 'Customer',
    phone: row.phone ?? null,
    email: row.email ?? null,
    address: String(row.address || 'N/A').trim() || 'N/A',
    city: String(row.city || 'Unknown').trim() || 'Unknown',
    category: row.category || 'new',
    notes: row.notes ?? null
  };
  if (row.id) out.id = row.id;
  return out;
}

function sanitizeCustomerUpdates(updates: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (updates.name !== undefined) out.name = String(updates.name || '').trim() || 'Customer';
  if (updates.phone !== undefined) out.phone = updates.phone;
  if (updates.email !== undefined) out.email = updates.email;
  if (updates.address !== undefined) out.address = String(updates.address || 'N/A').trim() || 'N/A';
  if (updates.city !== undefined) out.city = String(updates.city || 'Unknown').trim() || 'Unknown';
  if (updates.category !== undefined) out.category = updates.category;
  if (updates.notes !== undefined) out.notes = updates.notes;
  return out;
}

function sanitizeExpenseRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {
    business_id: row.business_id,
    title: String(row.title || row.name || 'Expense').trim(),
    category: row.category || 'General',
    amount: Number(row.amount) || 0,
    date: row.date || new Date().toISOString().slice(0, 10),
    notes: row.notes ?? null
  };
  if (row.id) out.id = row.id;
  return out;
}

const supabaseRepo = {
  isAvailable() {
    return Boolean(isSupabaseConfigured && supabase);
  },

  async getProfile(userId: string): Promise<RepoResult<any>> {
    try {
      const { data, error } = await client().from('profiles').select('*').eq('id', userId).maybeSingle();
      if (error) return { success: false, error: error.message };
      return { success: true, data };
    } catch (e: any) {
      return { success: false, error: e?.message || 'profile_failed' };
    }
  },

  async upsertProfile(profile: {
    id: string;
    email: string;
    full_name: string;
    avatar_url?: string;
  }): Promise<RepoResult<any>> {
    try {
      const { data, error } = await client()
        .from('profiles')
        .upsert(
          {
            id: profile.id,
            email: profile.email,
            full_name: profile.full_name,
            avatar_url: profile.avatar_url ?? null,
            updated_at: new Date().toISOString()
          },
          { onConflict: 'id' }
        )
        .select()
        .single();
      if (error) return { success: false, error: error.message };
      return { success: true, data };
    } catch (e: any) {
      return { success: false, error: e?.message || 'upsert_profile_failed' };
    }
  },

  async listMyMemberships(): Promise<RepoResult<any[]>> {
    try {
      const { data, error } = await client()
        .from('business_members')
        .select('id, business_id, role, status, created_at, businesses:business_id(*)')
        .eq('status', 'active');
      if (error) return { success: false, error: error.message };
      return { success: true, data: data || [] };
    } catch (e: any) {
      return { success: false, error: e?.message || 'memberships_failed' };
    }
  },

  async createWorkspace(payload: {
    name: string;
    slug?: string;
    country?: string;
    currency?: string;
    currency_symbol?: string;
    timezone?: string;
    email?: string;
    phone?: string;
    address?: string;
    city?: string;
    category?: string;
    owner_name?: string;
  }): Promise<RepoResult<{ business: any; membership: any }>> {
    try {
      const rpc = await createWorkspaceWithOwnerRpc({
        name: payload.name,
        slug: payload.slug,
        country: payload.country,
        currency: payload.currency,
        currency_symbol: payload.currency_symbol,
        timezone: payload.timezone,
        email: payload.email,
        phone: payload.phone,
        address: payload.address,
        city: payload.city,
        category: payload.category,
        owner_name: payload.owner_name
      });
      if (!rpc.success) {
        return { success: false, error: rpc.error };
      }

      const businessId = rpc.business_id;
      const { data: business, error: bErr } = await client()
        .from('businesses')
        .select('*')
        .eq('id', businessId)
        .maybeSingle();

      if (bErr || !business) {
        return {
          success: true,
          data: {
            business: { id: businessId, slug: rpc.slug, name: payload.name },
            membership: { business_id: businessId, role: 'owner', status: 'active' }
          }
        };
      }

      const { data: membership } = await client()
        .from('business_members')
        .select('*')
        .eq('business_id', businessId)
        .eq('status', 'active')
        .maybeSingle();

      return {
        success: true,
        data: {
          business,
          membership: membership || { business_id: businessId, role: 'owner', status: 'active' }
        }
      };
    } catch (e: any) {
      return { success: false, error: e?.message || 'create_workspace_failed' };
    }
  },

  async listProducts(businessId: string): Promise<RepoResult<any[]>> {
    try {
      const { data, error } = await client()
        .from('products')
        .select('*')
        .eq('business_id', businessId)
        .order('created_at', { ascending: false });
      if (error) return { success: false, error: error.message };
      return { success: true, data: (data || []).map(normalizeProduct) };
    } catch (e: any) {
      return { success: false, error: e?.message || 'products_failed' };
    }
  },

  async createProduct(row: Record<string, unknown>): Promise<RepoResult<any>> {
    try {
      const clean = sanitizeProductRow(row);
      if (!clean.business_id || !clean.title) {
        return { success: false, error: 'business_id and title are required' };
      }
      const { data, error } = await client().from('products').insert(clean).select().single();
      if (error) return { success: false, error: error.message };
      return { success: true, data: normalizeProduct(data) };
    } catch (e: any) {
      return { success: false, error: e?.message || 'create_product_failed' };
    }
  },

  async updateProduct(
    id: string,
    businessId: string,
    updates: Record<string, unknown>
  ): Promise<RepoResult<any>> {
    try {
      const clean = sanitizeProductUpdates(updates);
      const { data, error } = await client()
        .from('products')
        .update(clean)
        .eq('id', id)
        .eq('business_id', businessId)
        .select()
        .single();
      if (error) return { success: false, error: error.message };
      return { success: true, data: normalizeProduct(data) };
    } catch (e: any) {
      return { success: false, error: e?.message || 'update_product_failed' };
    }
  },

  async deleteProduct(id: string, businessId: string): Promise<RepoResult<true>> {
    try {
      const { error } = await client()
        .from('products')
        .delete()
        .eq('id', id)
        .eq('business_id', businessId);
      if (error) return { success: false, error: error.message };
      return { success: true, data: true };
    } catch (e: any) {
      return { success: false, error: e?.message || 'delete_product_failed' };
    }
  },

  async adjustStock(input: {
    business_id: string;
    product_id: string;
    quantity_change: number;
    reason?: string;
    note?: string;
  }): Promise<RepoResult<any>> {
    try {
      const { data, error } = await client().rpc('adjust_product_stock', {
        p_business_id: input.business_id,
        p_product_id: input.product_id,
        p_quantity_change: input.quantity_change,
        p_reason: input.reason || 'manual_adjustment',
        p_note: input.note || null
      });
      if (error) return { success: false, error: error.message };
      return { success: true, data };
    } catch (e: any) {
      return { success: false, error: e?.message || 'adjust_stock_failed' };
    }
  },

  async listOrders(businessId: string, limit = 200): Promise<RepoResult<any[]>> {
    try {
      const { data, error } = await client()
        .from('orders')
        .select('*, order_items(*)')
        .eq('business_id', businessId)
        .order('created_at', { ascending: false })
        .limit(limit);
      if (error) return { success: false, error: error.message };
      return { success: true, data: data || [] };
    } catch (e: any) {
      return { success: false, error: e?.message || 'orders_failed' };
    }
  },

  async createOrder(order: Record<string, unknown>): Promise<RepoResult<any>> {
    try {
      const { data, error } = await client().rpc('create_order_with_stock', { payload: order });
      if (error) return { success: false, error: error.message };
      return { success: true, data };
    } catch (e: any) {
      return { success: false, error: e?.message || 'create_order_failed' };
    }
  },

  async updateOrderStatus(
    orderId: string,
    businessId: string,
    status: string,
    note?: string
  ): Promise<RepoResult<any>> {
    try {
      const { data, error } = await client().rpc('transition_order_status', {
        p_order_id: orderId,
        p_business_id: businessId,
        p_new_status: status,
        p_note: note || null
      });
      if (error) return { success: false, error: error.message };
      return { success: true, data };
    } catch (e: any) {
      return { success: false, error: e?.message || 'update_order_status_failed' };
    }
  },

  async restoreOrderStock(orderId: string, businessId: string): Promise<RepoResult<any>> {
    try {
      const { data, error } = await client().rpc('restore_order_stock', {
        p_order_id: orderId,
        p_business_id: businessId
      });
      if (error) return { success: false, error: error.message };
      return { success: true, data };
    } catch (e: any) {
      return { success: false, error: e?.message || 'restore_order_stock_failed' };
    }
  },

  async deleteOrder(orderId: string, businessId: string): Promise<RepoResult<true>> {
    try {
      const { error } = await client()
        .from('orders')
        .delete()
        .eq('id', orderId)
        .eq('business_id', businessId);
      if (error) return { success: false, error: error.message };
      return { success: true, data: true };
    } catch (e: any) {
      return { success: false, error: e?.message || 'delete_order_failed' };
    }
  },

  async listCustomers(businessId: string): Promise<RepoResult<any[]>> {
    try {
      const { data, error } = await client()
        .from('customers')
        .select('*')
        .eq('business_id', businessId)
        .order('created_at', { ascending: false });
      if (error) return { success: false, error: error.message };
      return { success: true, data: data || [] };
    } catch (e: any) {
      return { success: false, error: e?.message || 'customers_failed' };
    }
  },

  async createCustomer(row: Record<string, unknown>): Promise<RepoResult<any>> {
    try {
      const clean = sanitizeCustomerRow(row);
      const { data, error } = await client().from('customers').insert(clean).select().single();
      if (error) return { success: false, error: error.message };
      return { success: true, data };
    } catch (e: any) {
      return { success: false, error: e?.message || 'create_customer_failed' };
    }
  },

  async updateCustomer(
    id: string,
    businessId: string,
    updates: Record<string, unknown>
  ): Promise<RepoResult<any>> {
    try {
      const clean = sanitizeCustomerUpdates(updates);
      const { data, error } = await client()
        .from('customers')
        .update(clean)
        .eq('id', id)
        .eq('business_id', businessId)
        .select()
        .single();
      if (error) return { success: false, error: error.message };
      return { success: true, data };
    } catch (e: any) {
      return { success: false, error: e?.message || 'update_customer_failed' };
    }
  },

  async deleteCustomer(id: string, businessId: string): Promise<RepoResult<true>> {
    try {
      const { error } = await client()
        .from('customers')
        .delete()
        .eq('id', id)
        .eq('business_id', businessId);
      if (error) return { success: false, error: error.message };
      return { success: true, data: true };
    } catch (e: any) {
      return { success: false, error: e?.message || 'delete_customer_failed' };
    }
  },

  async listExpenses(businessId: string): Promise<RepoResult<any[]>> {
    try {
      const { data, error } = await client()
        .from('expenses')
        .select('*')
        .eq('business_id', businessId)
        .order('date', { ascending: false });
      if (error) return { success: false, error: error.message };
      return { success: true, data: data || [] };
    } catch (e: any) {
      return { success: false, error: e?.message || 'expenses_failed' };
    }
  },

  async createExpense(row: Record<string, unknown>): Promise<RepoResult<any>> {
    try {
      const clean = sanitizeExpenseRow(row);
      const { data, error } = await client().from('expenses').insert(clean).select().single();
      if (error) return { success: false, error: error.message };
      return { success: true, data };
    } catch (e: any) {
      return { success: false, error: e?.message || 'create_expense_failed' };
    }
  },

  async updateExpense(
    id: string,
    businessId: string,
    updates: Record<string, unknown>
  ): Promise<RepoResult<any>> {
    try {
      const { data, error } = await client()
        .from('expenses')
        .update(updates)
        .eq('id', id)
        .eq('business_id', businessId)
        .select()
        .single();
      if (error) return { success: false, error: error.message };
      return { success: true, data };
    } catch (e: any) {
      return { success: false, error: e?.message || 'update_expense_failed' };
    }
  },

  async deleteExpense(id: string, businessId: string): Promise<RepoResult<true>> {
    try {
      const { error } = await client()
        .from('expenses')
        .delete()
        .eq('id', id)
        .eq('business_id', businessId);
      if (error) return { success: false, error: error.message };
      return { success: true, data: true };
    } catch (e: any) {
      return { success: false, error: e?.message || 'delete_expense_failed' };
    }
  },

  async listIntegrations(businessId: string): Promise<RepoResult<any[]>> {
    try {
      const { data, error } = await client()
        .from('ecommerce_integrations')
        .select(
          'id, business_id, channel, name, store_url, is_connected, orders_synced_count, last_sync_at, auto_sync'
        )
        .eq('business_id', businessId);
      if (error) return { success: false, error: error.message };
      return { success: true, data: data || [] };
    } catch (e: any) {
      return { success: false, error: e?.message || 'integrations_failed' };
    }
  }
};

export default supabaseRepo;
