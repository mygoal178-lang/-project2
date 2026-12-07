import React, { useState } from 'react';
import { ECommerceIntegration, BusinessWorkspace, WhiteLabelConfig } from '../../types';
import {
  CheckCircle2,
  XCircle,
  RefreshCw,
  Link2,
  Unlink,
  ExternalLink,
  AlertCircle,
  Loader2,
  Store,
  Key,
  Globe
} from 'lucide-react';
import { useI18n } from '../../services/i18n';
import {
  testChannelConnection,
  syncChannelOrders,
  saveChannelCredentialsSecure,
  disconnectChannelCredentials,
  type ChannelCredentials,
  type NormalizedChannelOrder
} from '../../services/channelIntegrations';
import { isSupabaseConfigured } from '../../lib/supabase';

interface IntegrationsViewProps {
  integrations: ECommerceIntegration[];
  workspace: BusinessWorkspace;
  whiteLabel: WhiteLabelConfig;
  onToggleConnection: (id: string, isConnected: boolean) => void;
  onSyncOrders: (id: string) => number;
  onImportOrders?: (integrationId: string, orders: NormalizedChannelOrder[]) => number;
}

const CHANNEL_META: Record<string, { label: string; color: string; docs: string }> = {
  shopify: { label: 'Shopify', color: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400', docs: 'https://shopify.dev/docs/api/admin-rest' },
  woocommerce: { label: 'WooCommerce', color: 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400', docs: 'https://woocommerce.github.io/woocommerce-rest-api-docs/' },
  amazon: { label: 'Amazon', color: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400', docs: 'https://developer-docs.amazon.com/sp-api/' },
  ebay: { label: 'eBay', color: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400', docs: 'https://developer.ebay.com/api-docs/sell/fulfillment/overview.html' },
  etsy: { label: 'Etsy', color: 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400', docs: 'https://developers.etsy.com/documentation/reference' }
};

const ALL_CHANNELS = ['shopify', 'woocommerce', 'amazon', 'ebay', 'etsy'];

export const IntegrationsView: React.FC<IntegrationsViewProps> = ({
  integrations,
  workspace,
  whiteLabel,
  onToggleConnection,
  onSyncOrders,
  onImportOrders
}) => {
  const { t } = useI18n();
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [connecting, setConnecting] = useState(false);
  const [syncResult, setSyncResult] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [editingInteg, setEditingInteg] = useState<ECommerceIntegration | null>(null);
  const [storeUrl, setStoreUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [apiSecret, setApiSecret] = useState('');
  const [refreshToken, setRefreshToken] = useState('');
  const [region, setRegion] = useState<'na' | 'eu' | 'fe'>('na');
  const [marketplaceId, setMarketplaceId] = useState('');
  const [awsAccessKey, setAwsAccessKey] = useState('');
  const [awsSecretKey, setAwsSecretKey] = useState('');

  const openConnect = (integ: ECommerceIntegration) => {
    setErrorMsg(null);
    setStoreUrl(integ.store_url || '');
    setApiKey('');
    setApiSecret('');
    setRefreshToken('');
    setRegion('na');
    setMarketplaceId('');
    setAwsAccessKey('');
    setAwsSecretKey('');
    setEditingInteg(integ);
  };

  const buildCreds = (integ: ECommerceIntegration): ChannelCredentials => {
    if (integ.channel === 'amazon') {
      return {
        channel: 'amazon',
        client_id: apiKey,
        client_secret: apiSecret,
        refresh_token: refreshToken,
        api_key: apiKey,
        api_secret: apiSecret,
        region,
        marketplace_id: marketplaceId || undefined,
        aws_access_key_id: awsAccessKey || undefined,
        aws_secret_access_key: awsSecretKey || undefined
      };
    }
    if (integ.channel === 'ebay') {
      return { channel: 'ebay', api_key: apiKey };
    }
    if (integ.channel === 'etsy') {
      return {
        channel: 'etsy',
        api_key: apiKey,
        client_id: apiSecret || marketplaceId,
        shop_id: storeUrl || marketplaceId,
        marketplace_id: marketplaceId || storeUrl
      };
    }
    return {
      channel: integ.channel as any,
      store_url: storeUrl,
      api_key: apiKey,
      api_secret: apiSecret || undefined
    };
  };

  const handleConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingInteg) return;
    setConnecting(true);
    setErrorMsg(null);
    try {
      const businessId = workspace?.id;
      if (!businessId) {
        setErrorMsg('No active workspace selected');
        return;
      }
      const creds = { ...buildCreds(editingInteg), business_id: businessId, name: editingInteg.name };
      const result = await testChannelConnection(creds);
      if (!result.ok && result.connected === false) {
        setErrorMsg(result.message || result.error || 'Connection failed');
        return;
      }
      const saved = await saveChannelCredentialsSecure(creds as ChannelCredentials & { business_id: string });
      if (!saved.ok) {
        setErrorMsg(saved.error || 'Failed to save credentials securely');
        return;
      }
      onToggleConnection(editingInteg.id, true);
      setSyncResult(result.message || `Connected to ${editingInteg.name}`);
      setEditingInteg(null);
      setTimeout(() => setSyncResult(null), 5000);
    } catch (err: any) {
      setErrorMsg(err.message || 'Connection failed');
    } finally {
      setConnecting(false);
    }
  };

  const handleSync = async (integ: ECommerceIntegration) => {
    setSyncingId(integ.id);
    setSyncResult(null);
    setErrorMsg(null);
    try {
      const businessId = workspace?.id;
      if (!businessId) {
        setErrorMsg('No active workspace selected');
        return;
      }
      if (!integ.is_connected) {
        setErrorMsg('Connect this channel first, then sync.');
        return;
      }
      const result = await syncChannelOrders({
        channel: integ.channel as any,
        business_id: businessId,
        store_url: integ.store_url || undefined,
        limit: 50
      });
      if (!result.ok && result.message) {
        setErrorMsg(result.message);
        return;
      }
      let imported = result.count;
      if (onImportOrders && result.orders?.length) {
        imported = onImportOrders(integ.id, result.orders);
      } else {
        onSyncOrders(integ.id);
      }
      const note = result.note ? ` ${result.note}` : '';
      setSyncResult(`Synced ${imported} order(s) from ${integ.name}.${note}`);
      setTimeout(() => setSyncResult(null), 8000);
    } catch (err: any) {
      setErrorMsg(err.message || 'Sync failed');
    } finally {
      setSyncingId(null);
    }
  };

  const handleDisconnect = async (integ: ECommerceIntegration) => {
    const businessId = workspace?.id;
    if (businessId) await disconnectChannelCredentials(businessId, integ.channel as any);
    onToggleConnection(integ.id, false);
  };

  const supported = (channel: string) => ALL_CHANNELS.includes(channel);

  const blurb = (channel: string) => {
    switch (channel) {
      case 'shopify':
        return 'Shopify Admin API — live test & order sync.';
      case 'woocommerce':
        return 'WooCommerce REST — live test & order sync.';
      case 'amazon':
        return 'Amazon — LWA test; order sync requires AWS IAM keys (SP-API SigV4).';
      case 'ebay':
        return 'eBay Sell Fulfillment API — OAuth user token.';
      case 'etsy':
        return 'Etsy Open API v3 — OAuth token + shop_id + app key.';
      default:
        return '';
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Store className="w-7 h-7 text-indigo-600" />
          Channel Integrations
        </h1>
        <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
          Connect Shopify, WooCommerce, Amazon, eBay, or Etsy. Credentials are encrypted server-side.
          {isSupabaseConfigured ? '' : ' (Demo mode — vault requires Supabase + CREDENTIALS_ENCRYPTION_KEY.)'}
        </p>
      </div>

      {syncResult && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-900/20 text-emerald-700 dark:text-emerald-300 text-sm">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{syncResult}</span>
        </div>
      )}
      {errorMsg && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-300 text-sm">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {integrations.map((integ) => {
          const meta = CHANNEL_META[integ.channel] || { label: integ.channel, color: 'bg-slate-100 text-slate-700', docs: '#' };
          return (
            <div key={integ.id} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm flex flex-col">
              <div className="flex items-start justify-between mb-3">
                <div>
                  <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${meta.color}`}>{meta.label}</span>
                  <h3 className="font-bold text-slate-900 dark:text-white mt-2">{integ.name}</h3>
                </div>
                {integ.is_connected ? <CheckCircle2 className="w-5 h-5 text-emerald-500" /> : <XCircle className="w-5 h-5 text-slate-300" />}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400 mb-3 flex-1">{blurb(integ.channel)}</p>
              {integ.store_url && (
                <p className="text-xs text-slate-400 truncate mb-2 flex items-center gap-1">
                  <Globe className="w-3 h-3" /> {integ.store_url}
                </p>
              )}
              <div className="text-xs text-slate-400 mb-3">
                Orders synced: <span className="font-semibold text-slate-600 dark:text-slate-300">{integ.orders_synced_count || 0}</span>
              </div>
              <div className="flex gap-2 mt-auto">
                {integ.is_connected ? (
                  <>
                    <button disabled={!supported(integ.channel) || syncingId === integ.id} onClick={() => handleSync(integ)}
                      className="flex-1 py-1.5 px-3 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg flex items-center justify-center gap-1.5 cursor-pointer">
                      {syncingId === integ.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                      Sync orders
                    </button>
                    <button onClick={() => handleDisconnect(integ)} className="py-1.5 px-3 text-xs font-semibold text-slate-600 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 rounded-lg cursor-pointer">
                      <Unlink className="w-3.5 h-3.5" />
                    </button>
                  </>
                ) : (
                  <button disabled={!supported(integ.channel)} onClick={() => openConnect(integ)}
                    className="flex-1 py-1.5 px-3 text-xs font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-40 rounded-lg flex items-center justify-center gap-1.5 cursor-pointer">
                    <Link2 className="w-3.5 h-3.5" /> Connect
                  </button>
                )}
                <a href={meta.docs} target="_blank" rel="noreferrer" className="py-1.5 px-2 text-slate-400 hover:text-indigo-600" title="API docs">
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>
              </div>
            </div>
          );
        })}
      </div>

      {editingInteg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/40">
          <div className="bg-white dark:bg-slate-900 rounded-2xl shadow-xl max-w-md w-full p-6 border border-slate-200 dark:border-slate-800 max-h-[90vh] overflow-y-auto">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white mb-1">
              Connect {CHANNEL_META[editingInteg.channel]?.label || editingInteg.channel}
            </h2>
            <p className="text-xs text-slate-500 mb-4">Credentials go to your backend only and are encrypted at rest.</p>
            {errorMsg && (
              <div className="flex items-center gap-2 p-2 mb-3 rounded-lg bg-red-50 text-red-700 text-xs">
                <AlertCircle className="w-3.5 h-3.5" /><span>{errorMsg}</span>
              </div>
            )}
            <form onSubmit={handleConnect} className="space-y-3">
              {['shopify', 'woocommerce', 'etsy'].includes(editingInteg.channel) && (
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1 text-sm">
                    {editingInteg.channel === 'etsy' ? 'Shop ID' : 'Store URL'}
                  </label>
                  <input required value={storeUrl} onChange={(e) => setStoreUrl(e.target.value)}
                    placeholder={editingInteg.channel === 'shopify' ? 'your-store.myshopify.com' : editingInteg.channel === 'etsy' ? '12345678' : 'https://yourstore.com'}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
                </div>
              )}
              <div>
                <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1 text-sm">
                  {editingInteg.channel === 'amazon' ? 'LWA Client ID' : editingInteg.channel === 'ebay' ? 'OAuth user access token' : editingInteg.channel === 'etsy' ? 'OAuth access token' : 'API key / access token'}
                </label>
                <input required type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" autoComplete="off" />
              </div>
              {['woocommerce', 'amazon', 'etsy'].includes(editingInteg.channel) && (
                <div>
                  <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1 text-sm">
                    {editingInteg.channel === 'amazon' ? 'LWA Client Secret' : editingInteg.channel === 'etsy' ? 'Etsy app API key (x-api-key)' : 'API secret'}
                  </label>
                  <input required type="password" value={apiSecret} onChange={(e) => setApiSecret(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" autoComplete="off" />
                </div>
              )}
              {editingInteg.channel === 'amazon' && (
                <>
                  <div>
                    <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1 text-sm">Refresh token</label>
                    <input required type="password" value={refreshToken} onChange={(e) => setRefreshToken(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" autoComplete="off" />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1 text-sm">Region</label>
                    <select value={region} onChange={(e) => setRegion(e.target.value as any)}
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm">
                      <option value="na">North America</option>
                      <option value="eu">Europe</option>
                      <option value="fe">Far East</option>
                    </select>
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1 text-sm">Marketplace ID (optional)</label>
                    <input value={marketplaceId} onChange={(e) => setMarketplaceId(e.target.value)} placeholder="ATVPDKIKX0DER"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1 text-sm">AWS Access Key ID (SP-API)</label>
                    <input type="password" value={awsAccessKey} onChange={(e) => setAwsAccessKey(e.target.value)}
                      placeholder="Or set AMAZON_AWS_ACCESS_KEY_ID on server"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" autoComplete="off" />
                  </div>
                  <div>
                    <label className="font-semibold text-slate-700 dark:text-slate-300 block mb-1 text-sm">AWS Secret Access Key</label>
                    <input type="password" value={awsSecretKey} onChange={(e) => setAwsSecretKey(e.target.value)}
                      placeholder="Or set AMAZON_AWS_SECRET_ACCESS_KEY on server"
                      className="w-full px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-sm" autoComplete="off" />
                  </div>
                </>
              )}
              <div className="flex gap-2 pt-2">
                <button type="button" onClick={() => setEditingInteg(null)} className="flex-1 py-2 text-sm font-semibold text-slate-600 bg-slate-100 hover:bg-slate-200 rounded-lg cursor-pointer">Cancel</button>
                <button type="submit" disabled={connecting} className="flex-1 py-2 text-sm font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg flex items-center justify-center gap-2 cursor-pointer">
                  {connecting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Key className="w-4 h-4" />}
                  {connecting ? 'Testing…' : 'Test & save'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default IntegrationsView;
