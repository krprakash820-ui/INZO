import { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  CreditCard,
  ExternalLink,
  Loader2,
  Play,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { formatINR } from '../data/hostels';
import { auth } from '../lib/firebase';
import {
  DEFAULT_RAZORPAY_ME_URL,
  extractRazorpayMeHandle,
  normalizeRazorpayMeUrl,
} from '../lib/razorpayLinks';
import type { PaymentGatewayMode } from '../types/campus';

interface PaymentConfigChecks {
  razorpayKeyId: boolean;
  razorpayKeySecret: boolean;
  razorpayWebhookSecret: boolean;
  stripeSecretKey: boolean;
}

interface WebhookDeliveryEntry {
  id: string;
  event: string;
  status: number;
  duplicate: boolean;
  verified: boolean;
  source: 'razorpay' | 'self_test';
  receivedAt: string;
}

interface WebhookTestStep {
  name: string;
  passed: boolean;
  status: number;
  detail: string;
}

interface WebhookTestResult {
  ok: boolean;
  configured: boolean;
  secretMode: 'live_secret' | 'ephemeral_self_test';
  message: string;
  steps: WebhookTestStep[];
  recentDeliveries?: WebhookDeliveryEntry[];
}

interface PaymentConfigStatus {
  mode: PaymentGatewayMode;
  providerLabel: string;
  liveConfigured: boolean;
  keyId?: string;
  razorpayKeyMode?: 'live' | 'test' | 'unknown';
  razorpayMeUrl?: string;
  razorpayMeHandle?: string;
  webhookConfigured?: boolean;
  webhookPath?: string;
  checks?: PaymentConfigChecks;
  recentWebhookDeliveries?: WebhookDeliveryEntry[];
  totalWebhookProcessed?: number;
  lastWebhookReceivedAt?: string | null;
}

interface RazorpayLookupResult {
  id: string;
  orderId: string;
  status: string;
  settled: boolean;
  amountPaise: number;
  currency: string;
  methodLabel: string;
}

export function AdminRazorpayStatusCard() {
  const [config, setConfig] = useState<PaymentConfigStatus | null>(null);
  const [healthOk, setHealthOk] = useState<boolean | null>(null);
  const [routeCount, setRouteCount] = useState<number>(10);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [copiedField, setCopiedField] = useState<'webhook' | 'health' | 'razorpayMe' | null>(null);

  const [testingConn, setTestingConn] = useState(false);
  const [connResult, setConnResult] = useState<{ ok: boolean; text: string } | null>(null);

  const [checkingWebhookUrl, setCheckingWebhookUrl] = useState(false);
  const [executingWebhook, setExecutingWebhook] = useState(false);
  const [webhookStatusNote, setWebhookStatusNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [webhookTestResult, setWebhookTestResult] = useState<WebhookTestResult | null>(null);
  const [recentDeliveries, setRecentDeliveries] = useState<WebhookDeliveryEntry[]>([]);

  const [lookupId, setLookupId] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState('');
  const [lookupResult, setLookupResult] = useState<RazorpayLookupResult | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const webhookUrl = `${origin}${config?.webhookPath || '/api/payments/razorpay/webhook'}`;
  const healthUrl = `${origin}/api/payments/health`;
  const razorpayMeUrl = normalizeRazorpayMeUrl(config?.razorpayMeUrl) || DEFAULT_RAZORPAY_ME_URL;
  const razorpayMeHandle = extractRazorpayMeHandle(razorpayMeUrl);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Admin session required to inspect payment gateway status.');
      }
      const [configRes, healthRes] = await Promise.all([
        fetch('/api/payments/config', {
          headers: { Authorization: `Bearer ${idToken}` },
        }),
        fetch('/api/payments/health').catch(() => null),
      ]);
      const data = (await configRes.json().catch(() => ({}))) as PaymentConfigStatus & {
        error?: string;
      };
      if (!configRes.ok) {
        throw new Error(data.error || 'Could not load payment gateway status.');
      }
      setConfig(data);
      if (Array.isArray(data.recentWebhookDeliveries)) {
        setRecentDeliveries(data.recentWebhookDeliveries);
      }

      if (healthRes && healthRes.ok) {
        const healthData = (await healthRes.json().catch(() => ({}))) as {
          ok?: boolean;
          endpoints?: string[];
        };
        setHealthOk(Boolean(healthData.ok));
        if (Array.isArray(healthData.endpoints) && healthData.endpoints.length > 0) {
          setRouteCount(healthData.endpoints.length);
        }
      } else {
        setHealthOk(false);
      }
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : 'Unable to check Razorpay status.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleTestConnection = async () => {
    setTestingConn(true);
    setConnResult(null);
    try {
      if (config?.mode !== 'razorpay') {
        const res = await fetch('/api/payments/health');
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          mode?: string;
          endpoints?: string[];
          error?: string;
        };
        if (!res.ok || !data.ok) {
          setHealthOk(false);
          setConnResult({
            ok: false,
            text: data.error || 'Payment API health check failed.',
          });
          return;
        }
        const total = Array.isArray(data.endpoints) ? data.endpoints.length : routeCount;
        setHealthOk(true);
        setRouteCount(total);
        setConnResult({
          ok: true,
          text:
            data.mode === 'stripe'
              ? `Payment API active (${total} routes online · Stripe connected). Add Razorpay secrets to switch to Razorpay.`
              : `Payment API active and working (${total} routes online · Sandbox checkout ready). Add RAZORPAY_KEY_ID, RAZORPAY_KEY_SECRET, and RAZORPAY_WEBHOOK_SECRET in AI Studio Settings → Secrets to activate live Razorpay payments.`,
        });
        return;
      }

      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Your admin session expired. Please sign in again.');
      }
      const res = await fetch('/api/payments/razorpay/test-connection', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = (await res.json().catch(() => ({}))) as {
        connected?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.connected) {
        setConnResult({
          ok: false,
          text: data.error || 'Could not connect to Razorpay API.',
        });
        return;
      }
      setConnResult({
        ok: true,
        text: data.message || 'Connected to Razorpay API successfully.',
      });
    } catch (err) {
      setConnResult({
        ok: false,
        text: err instanceof Error ? err.message : 'Connection test failed.',
      });
    } finally {
      setTestingConn(false);
    }
  };

  const handleLookupPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanId = lookupId.trim();
    setLookupError('');
    setLookupResult(null);
    if (!/^pay_[a-zA-Z0-9]{6,40}$/.test(cleanId)) {
      setLookupError('Enter a valid Razorpay Payment ID starting with pay_.');
      return;
    }
    setLookingUp(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Your admin session expired. Please sign in again.');
      }
      const res = await fetch(`/api/payments/razorpay/status/${encodeURIComponent(cleanId)}`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = (await res.json().catch(() => ({}))) as RazorpayLookupResult & {
        error?: string;
      };
      if (!res.ok) {
        throw new Error(data.error || 'Could not fetch payment status from Razorpay.');
      }
      setLookupResult(data);
    } catch (err) {
      setLookupError(err instanceof Error ? err.message : 'Lookup failed.');
    } finally {
      setLookingUp(false);
    }
  };

  const copyValue = async (value: string, field: 'webhook' | 'health' | 'razorpayMe') => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  const handleCheckWebhookUrl = async () => {
    setCheckingWebhookUrl(true);
    setWebhookStatusNote(null);
    try {
      const res = await fetch(config?.webhookPath || '/api/payments/razorpay/webhook');
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        configured?: boolean;
        message?: string;
      };
      if (!res.ok || !data.ok) {
        setWebhookStatusNote({
          ok: false,
          text: `Webhook URL returned HTTP ${res.status}.`,
        });
        return;
      }
      setWebhookStatusNote({
        ok: true,
        text: data.message || 'Webhook endpoint URL responded with HTTP 200.',
      });
    } catch (err) {
      setWebhookStatusNote({
        ok: false,
        text: err instanceof Error ? err.message : 'Could not reach webhook URL.',
      });
    } finally {
      setCheckingWebhookUrl(false);
    }
  };

  const handleExecuteWebhookTest = async () => {
    setExecutingWebhook(true);
    setWebhookTestResult(null);
    setWebhookStatusNote(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Admin session required to execute webhook test.');
      }
      const res = await fetch('/api/payments/razorpay/webhook/test', {
        method: 'POST',
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const data = (await res.json().catch(() => ({}))) as WebhookTestResult & { error?: string };
      if (!res.ok || !data.ok) {
        setWebhookStatusNote({
          ok: false,
          text: data.error || data.message || 'Webhook execution test failed.',
        });
        return;
      }
      setWebhookTestResult(data);
      if (Array.isArray(data.recentDeliveries)) {
        setRecentDeliveries(data.recentDeliveries);
      }
    } catch (err) {
      setWebhookStatusNote({
        ok: false,
        text: err instanceof Error ? err.message : 'Could not execute webhook test.',
      });
    } finally {
      setExecutingWebhook(false);
    }
  };

  const isRazorpay = config?.mode === 'razorpay';
  const modeLabel = isRazorpay
    ? config.razorpayKeyMode === 'live'
      ? 'Razorpay Live Mode'
      : config.razorpayKeyMode === 'test'
      ? 'Razorpay Test Mode'
      : 'Razorpay Connected'
    : config?.mode === 'stripe'
    ? 'Stripe Connected'
    : `Razorpay.me Connected (${razorpayMeHandle})`;

  const secretChecklist: { name: string; ok: boolean; optional?: boolean }[] = config?.checks
    ? [
        { name: 'RAZORPAY_KEY_ID', ok: config.checks.razorpayKeyId },
        { name: 'RAZORPAY_KEY_SECRET', ok: config.checks.razorpayKeySecret },
        { name: 'RAZORPAY_WEBHOOK_SECRET', ok: config.checks.razorpayWebhookSecret },
        { name: 'STRIPE_SECRET_KEY', ok: config.checks.stripeSecretKey, optional: true },
      ]
    : [];

  return (
    <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
            <CreditCard className="w-3.5 h-3.5 text-emerald-700" />
            Payment Gateway API Status &amp; Diagnostics
          </p>
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="font-display text-base font-bold text-slate-900">
              {loading ? 'Checking gateway...' : modeLabel}
            </h3>
            {!loading && config && (
              <>
                {healthOk === true ? (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    {isRazorpay
                      ? config.razorpayKeyMode === 'live'
                        ? 'Live API Ready'
                        : 'Test API Ready'
                      : config.mode === 'stripe'
                      ? 'Live API Ready'
                      : `${routeCount} Routes Working`}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-red-700">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    Health Check Failed
                  </span>
                )}
                {!isRazorpay && config.mode !== 'stripe' && (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    API Auto-Verify Keys Missing
                  </span>
                )}
              </>
            )}
          </div>
          <p className="text-xs text-slate-500">
            Accept live partner payments right now via{' '}
            <span className="font-mono font-semibold text-slate-700">{razorpayMeHandle}</span>{' '}
            (admin approval). Add Razorpay API keys in Secrets anytime to enable automatic
            HMAC-SHA256 verification and webhooks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleTestConnection()}
            disabled={testingConn || loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-40 rounded-xl whitespace-nowrap"
          >
            {testingConn ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Zap className="w-3.5 h-3.5" />
            )}
            {isRazorpay ? 'Test Razorpay API' : 'Test Payment API'}
          </button>
          <button
            type="button"
            onClick={() => void loadStatus()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {loadError && (
        <div className="text-xs text-red-800 bg-red-50 border border-red-200 rounded-xl px-3.5 py-2.5">
          {loadError}
        </div>
      )}

      {connResult && (
        <div
          className={`text-xs font-medium rounded-xl px-3.5 py-2.5 border ${
            connResult.ok
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-800'
          }`}
        >
          {connResult.text}
        </div>
      )}

      {!loading && config && (
        <div className="space-y-3.5">
          <div className="rounded-xl bg-emerald-50/70 border border-emerald-200 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5 min-w-0">
              <p className="text-[11px] font-semibold text-emerald-900 inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                Active Razorpay.me Payment Page
              </p>
              <p className="font-mono text-xs font-bold text-slate-900 truncate">{razorpayMeUrl}</p>
              <p className="text-[11px] text-emerald-900/80">
                Partners pay on Razorpay and submit their <span className="font-mono">pay_...</span>{' '}
                / UTR ID. Verify in your Razorpay dashboard, then click{' '}
                <strong>Approve</strong> under Partner Subs below.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void copyValue(razorpayMeUrl, 'razorpayMe')}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
              >
                {copiedField === 'razorpayMe' ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-700" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="w-3 h-3" />
                    Copy Link
                  </>
                )}
              </button>
              <a
                href={razorpayMeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
              >
                Open Page
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5 text-xs">
          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-2.5">
            {secretChecklist.length > 0 && (
              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold text-slate-700">
                  Server Secrets Readiness (AI Studio Settings → Secrets)
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {secretChecklist.map((item) => (
                    <div
                      key={item.name}
                      className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
                    >
                      <span className="font-mono text-[10px] text-slate-700 truncate">
                        {item.name}
                      </span>
                      <span
                        className={`text-[10px] font-semibold whitespace-nowrap ${
                          item.ok
                            ? 'text-emerald-700'
                            : item.optional
                            ? 'text-slate-400'
                            : 'text-amber-700'
                        }`}
                      >
                        {item.ok ? 'Set' : item.optional ? 'Optional' : 'Missing'}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {config.keyId && (
              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-slate-500">Active Key ID</span>
                <span className="font-mono text-[11px] text-slate-800">{config.keyId}</span>
              </div>
            )}

            <div className="pt-2 border-t border-slate-200/80 space-y-2">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold text-slate-700">Webhook Endpoint URL</p>
                  <span
                    className={`text-[10px] font-semibold ${
                      config.webhookConfigured ? 'text-emerald-700' : 'text-amber-700'
                    }`}
                  >
                    {config.webhookConfigured
                      ? 'Route Live · Secret Configured'
                      : 'Route Live · Secret Missing'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 min-w-0 truncate px-2.5 py-1.5 text-[11px] font-mono text-slate-800 bg-white border border-slate-200 rounded-lg">
                    {webhookUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyValue(webhookUrl, 'webhook')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg shrink-0"
                  >
                    {copiedField === 'webhook' ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-700" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => void handleCheckWebhookUrl()}
                    disabled={checkingWebhookUrl}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 disabled:opacity-50 rounded-lg whitespace-nowrap"
                  >
                    {checkingWebhookUrl ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <ShieldCheck className="w-3 h-3 text-emerald-700" />
                    )}
                    Check URL
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExecuteWebhookTest()}
                    disabled={executingWebhook}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-lg whitespace-nowrap"
                  >
                    {executingWebhook ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Play className="w-3 h-3" />
                    )}
                    Execute Webhook Test
                  </button>
                </div>
                {webhookStatusNote && (
                  <p
                    className={`text-[11px] font-medium rounded-lg px-2.5 py-1.5 border ${
                      webhookStatusNote.ok
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-red-50 border-red-200 text-red-800'
                    }`}
                  >
                    {webhookStatusNote.text}
                  </p>
                )}
                {webhookTestResult && (
                  <div className="rounded-lg bg-white border border-emerald-200 p-2.5 space-y-1.5 text-[11px]">
                    <p className="font-semibold text-emerald-800 inline-flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      {webhookTestResult.configured
                        ? 'Executed with Live Secret'
                        : 'Pipeline Executed (Simulation Key)'}
                    </p>
                    <ul className="space-y-0.5 text-slate-700">
                      {webhookTestResult.steps.map((step) => (
                        <li key={step.name} className="flex items-center justify-between gap-2">
                          <span className="truncate">{step.name}</span>
                          <span
                            className={`font-semibold whitespace-nowrap ${
                              step.passed ? 'text-emerald-700' : 'text-red-700'
                            }`}
                          >
                            {step.passed ? `PASS (${step.status})` : `FAIL (${step.status})`}
                          </span>
                        </li>
                      ))}
                    </ul>
                    <p className="text-[10px] text-slate-500">{webhookTestResult.message}</p>
                  </div>
                )}
              </div>

              <div className="space-y-1">
                <p className="text-[11px] font-semibold text-slate-700">Gateway Health Check URL</p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 min-w-0 truncate px-2.5 py-1.5 text-[11px] font-mono text-slate-800 bg-white border border-slate-200 rounded-lg">
                    {healthUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyValue(healthUrl, 'health')}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 rounded-lg shrink-0"
                  >
                    {copiedField === 'health' ? (
                      <>
                        <Check className="w-3 h-3 text-emerald-700" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="w-3 h-3" />
                        Copy
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-3">
            <div className="space-y-1.5">
              <p className="text-[11px] font-semibold text-slate-700">
                Verify / Reconcile a Razorpay Payment ID
              </p>
              <form onSubmit={(e) => void handleLookupPayment(e)} className="flex items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={lookupId}
                    onChange={(e) => setLookupId(e.target.value)}
                    placeholder="pay_XXXXXXXXXXXXXX"
                    className="w-full pl-8 pr-3 py-1.5 text-xs font-mono text-slate-900 bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700"
                  />
                </div>
                <button
                  type="submit"
                  disabled={lookingUp || !isRazorpay}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 rounded-lg whitespace-nowrap"
                >
                  {lookingUp && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Check
                </button>
              </form>
              {!isRazorpay && (
                <p className="text-[11px] text-slate-500">
                  Live lookup and API connection test activate once Razorpay keys are saved in Secrets.
                </p>
              )}
              {lookupError && <p className="text-[11px] font-medium text-red-700">{lookupError}</p>}
              {lookupResult && (
                <div className="rounded-lg bg-white border border-emerald-200 p-2.5 space-y-1 text-[11px]">
                  <p className="font-semibold text-emerald-800 inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Status: {lookupResult.status} · {lookupResult.settled ? 'Settled' : 'Not Settled'}
                  </p>
                  <p className="text-slate-700 font-mono">
                    {formatINR(Math.round(lookupResult.amountPaise / 100))} {lookupResult.currency} ·{' '}
                    {lookupResult.methodLabel}
                  </p>
                  {lookupResult.orderId && (
                    <p className="text-slate-500 font-mono">Order: {lookupResult.orderId}</p>
                  )}
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-slate-200/80 space-y-1.5">
              <p className="text-[11px] font-semibold text-slate-700">Recent Webhook Executions</p>
              {recentDeliveries.length === 0 ? (
                <p className="text-[11px] text-slate-500">
                  No events executed yet. Click <strong>Execute Webhook Test</strong> to verify
                  handling live.
                </p>
              ) : (
                <ul className="space-y-1 max-h-28 overflow-y-auto pr-1">
                  {recentDeliveries.slice(0, 5).map((item) => (
                    <li
                      key={item.id}
                      className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-2 py-1 text-[10px] font-mono"
                    >
                      <span className="truncate text-slate-800">
                        {item.event}
                        {item.source === 'self_test' ? ' (test)' : ''}
                        {item.duplicate ? ' · dup' : ''}
                      </span>
                      <span
                        className={`font-semibold whitespace-nowrap ${
                          item.verified && item.status === 200
                            ? 'text-emerald-700'
                            : 'text-red-700'
                        }`}
                      >
                        {item.status}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="pt-2 border-t border-slate-200/80 space-y-1">
              <p className="text-[11px] font-semibold text-slate-700">Active Server Routes</p>
              <ul className="font-mono text-[10px] text-slate-600 space-y-0.5">
                <li>GET /api/payments/health</li>
                <li>GET /api/payments/config</li>
                <li>POST /api/payments/validate-promo</li>
                <li>POST /api/payments/create-order</li>
                <li>POST /api/payments/verify</li>
                <li>GET /api/payments/razorpay/webhook</li>
                <li>POST /api/payments/razorpay/webhook</li>
                <li>POST /api/payments/razorpay/webhook/test</li>
                <li>GET /api/payments/razorpay/status/:paymentId</li>
                <li>POST /api/payments/razorpay/test-connection</li>
              </ul>
            </div>
          </div>
          </div>
        </div>
      )}
    </div>
  );
}
