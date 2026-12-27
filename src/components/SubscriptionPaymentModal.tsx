import { useEffect, useState } from 'react';
import {
  Building2,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  CreditCard,
  Download,
  ExternalLink,
  Landmark,
  Loader2,
  Lock,
  Receipt,
  ShieldCheck,
  Smartphone,
  Tag,
  X,
} from 'lucide-react';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { formatINR } from '../data/hostels';
import { auth, db } from '../lib/firebase';
import {
  DEFAULT_RAZORPAY_ME_URL,
  extractRazorpayMeHandle,
  normalizeRazorpayMeUrl,
  validateRazorpayReference,
} from '../lib/razorpayLinks';
import type { PlanPricingBreakdown } from '../lib/subscriptionPlans';
import type {
  AppAuthUser,
  BillingCycle,
  OwnerPlanTier,
  PaymentGatewayMode,
  PaymentMethodType,
  PaymentVerificationResult,
  PendingRazorpayMePayment,
} from '../types/campus';

interface PaymentGatewayConfigResponse {
  mode: PaymentGatewayMode;
  providerLabel: string;
  liveConfigured: boolean;
  keyId?: string;
  razorpayKeyMode?: 'live' | 'test' | 'unknown';
  razorpayMeUrl?: string;
  razorpayMeHandle?: string;
  webhookConfigured?: boolean;
  currency: 'INR';
  supportedMethods: PaymentMethodType[];
}

interface CreateOrderResponse {
  orderId: string;
  orderToken: string;
  receiptNo: string;
  amountINR: number;
  amountPaise: number;
  currency: 'INR';
  planTier: OwnerPlanTier;
  billingCycle: BillingCycle;
  purpose: 'new_subscription' | 'plan_switch';
  mode: PaymentGatewayMode;
  providerLabel: string;
  liveConfigured: boolean;
  keyId?: string;
  expiresAt: number;
  discountBreakdown?: PlanPricingBreakdown;
}

interface RazorpayHandlerResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayCheckoutOptions {
  key: string;
  amount: number;
  currency: string;
  name: string;
  description: string;
  order_id: string;
  prefill?: {
    name?: string;
    email?: string;
    contact?: string;
    method?: 'upi' | 'card' | 'netbanking';
  };
  theme?: { color?: string };
  handler: (res: RazorpayHandlerResponse) => void;
  modal?: { ondismiss?: () => void };
}

interface RazorpayFailedEvent {
  error?: {
    description?: string;
    reason?: string;
  };
}

declare global {
  interface Window {
    Razorpay?: new (options: RazorpayCheckoutOptions) => {
      open: () => void;
      on?: (event: 'payment.failed', cb: (resp: RazorpayFailedEvent) => void) => void;
    };
  }
}

function loadRazorpayCheckoutScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);

  return new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(window.Razorpay)), { once: true });
      existing.addEventListener('error', () => resolve(false), { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://checkout.razorpay.com/v1/checkout.js';
    script.async = true;
    script.onload = () => resolve(Boolean(window.Razorpay));
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

export function downloadPaymentReceiptFile(receipt: {
  receiptNo: string;
  businessName: string;
  ownerName: string;
  email: string;
  planTier: OwnerPlanTier;
  billingCycle: BillingCycle;
  amountINR: number;
  paymentGateway: string;
  paymentMethod: string;
  paymentDetailLabel: string;
  orderId: string;
  paymentId: string;
  paidAtIso: string;
}) {
  const lines = [
    '====================================================',
    '              INZO SUBSCRIPTION RECEIPT             ',
    '====================================================',
    `Receipt Number  : ${receipt.receiptNo}`,
    `Paid Timestamp  : ${new Date(receipt.paidAtIso).toLocaleString('en-IN')}`,
    `Status          : PAID (Verified)`,
    '----------------------------------------------------',
    `Business Name   : ${receipt.businessName}`,
    `Owner Name      : ${receipt.ownerName}`,
    `Owner Email     : ${receipt.email || 'Verified Google Account'}`,
    '----------------------------------------------------',
    `Plan Tier       : ${receipt.planTier}`,
    `Billing Cycle   : ${receipt.billingCycle}`,
    `Amount Paid     : ${formatINR(receipt.amountINR)} INR (0% Booking Commission)`,
    '----------------------------------------------------',
    `Gateway         : ${receipt.paymentGateway.toUpperCase()}`,
    `Payment Method  : ${receipt.paymentMethod} (${receipt.paymentDetailLabel})`,
    `Order ID        : ${receipt.orderId}`,
    `Payment ID      : ${receipt.paymentId}`,
    '====================================================',
    'Thank you for partnering with INZO.',
  ].join('\n');

  const blob = new Blob([lines], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const safeReceiptName = receipt.receiptNo.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'INZO-receipt';
  a.download = `${safeReceiptName}.txt`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

interface SubscriptionPaymentModalProps {
  open: boolean;
  user: AppAuthUser;
  planTier: OwnerPlanTier;
  billingCycle: BillingCycle;
  amountINR: number;
  originalAmountINR?: number;
  offerLabel?: string;
  annualDiscountPercent?: number;
  ownerName: string;
  businessName: string;
  phone: string;
  gstOrRegNo?: string;
  purpose: 'new_subscription' | 'plan_switch';
  onClose: () => void;
  onPaymentVerified: (result: PaymentVerificationResult) => Promise<void>;
  onPendingPaymentSubmitted?: (pending: PendingRazorpayMePayment) => Promise<void>;
}

const NETBANKING_BANKS = [
  'HDFC Bank',
  'ICICI Bank',
  'State Bank of India',
  'Axis Bank',
  'Kotak Mahindra Bank',
  'Yes Bank',
];

export function SubscriptionPaymentModal({
  open,
  user,
  planTier,
  billingCycle,
  amountINR,
  originalAmountINR,
  offerLabel,
  annualDiscountPercent,
  ownerName,
  businessName,
  phone,
  gstOrRegNo,
  purpose,
  onClose,
  onPaymentVerified,
  onPendingPaymentSubmitted,
}: SubscriptionPaymentModalProps) {
  const [gatewayConfig, setGatewayConfig] = useState<PaymentGatewayConfigResponse | null>(null);
  const [loadingConfig, setLoadingConfig] = useState(true);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethodType>('UPI');

  // Promo / Offer Code redemption state
  const [promoInput, setPromoInput] = useState('');
  const [checkingPromo, setCheckingPromo] = useState(false);
  const [promoFeedback, setPromoFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null
  );
  const [appliedBreakdown, setAppliedBreakdown] = useState<PlanPricingBreakdown | null>(null);

  // Interactive payment method fields (raw card numbers stay ephemeral in React state only)
  const [upiId, setUpiId] = useState('owner@okaxis');
  const [cardNumber, setCardNumber] = useState('4242 4242 4242 4242');
  const [cardExpiry, setCardExpiry] = useState('12/29');
  const [cardCvv, setCardCvv] = useState('424');
  const [cardHolder, setCardHolder] = useState(ownerName || user.displayName || 'Hostel Owner');
  const [bankName, setBankName] = useState('HDFC Bank');

  const [processing, setProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [verifiedReceipt, setVerifiedReceipt] = useState<PaymentVerificationResult | null>(null);
  const [copiedId, setCopiedId] = useState(false);

  // Razorpay.me direct payment link mode (used when live Razorpay API keys are not yet configured)
  const [razorpayRefInput, setRazorpayRefInput] = useState('');
  const [copiedAmount, setCopiedAmount] = useState(false);
  const [pendingSubmission, setPendingSubmission] = useState<{
    subscriptionId: string;
    paymentId: string;
    paymentMethod: PaymentMethodType;
    amountINR: number;
    planTier: OwnerPlanTier;
    billingCycle: BillingCycle;
    renewalDate: string;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !processing) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, processing, onClose]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setErrorMsg('');
    setVerifiedReceipt(null);
    setPendingSubmission(null);
    setRazorpayRefInput('');
    setProcessing(false);
    setLoadingConfig(true);
    setPromoInput('');
    setPromoFeedback(null);
    setAppliedBreakdown(null);
    setCardHolder(ownerName || user.displayName || 'Hostel Owner');

    async function loadConfig() {
      try {
        const idToken = await auth.currentUser?.getIdToken();
        if (!idToken) {
          throw new Error('Please sign in with Owner Login before opening payment checkout.');
        }
        const res = await fetch('/api/payments/config', {
          headers: { Authorization: `Bearer ${idToken}` },
        });
        const data = (await res.json().catch(() => ({}))) as PaymentGatewayConfigResponse & {
          error?: string;
        };
        if (!res.ok) {
          throw new Error(data.error || 'Could not load payment gateway configuration.');
        }
        if (!cancelled) {
          setGatewayConfig(data);
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(
            err instanceof Error ? err.message : 'Unable to reach INZO payment gateway.'
          );
        }
      } finally {
        if (!cancelled) {
          setLoadingConfig(false);
        }
      }
    }

    void loadConfig();
    return () => {
      cancelled = true;
    };
  }, [open, ownerName, user.displayName, planTier, billingCycle]);

  if (!open) return null;

  const effectiveAmountINR = appliedBreakdown?.finalINR ?? amountINR;
  const displayOriginalINR =
    appliedBreakdown?.basePeriodINR ??
    (originalAmountINR && originalAmountINR > effectiveAmountINR ? originalAmountINR : 0);

  const safeRazorpayMeUrl =
    normalizeRazorpayMeUrl(gatewayConfig?.razorpayMeUrl) || DEFAULT_RAZORPAY_ME_URL;
  const razorpayMeHandle = extractRazorpayMeHandle(safeRazorpayMeUrl);
  const useRazorpayMeFlow = gatewayConfig?.mode !== 'razorpay';

  const handleApplyPromo = async () => {
    const code = promoInput.trim().toUpperCase();
    if (!code) {
      setPromoFeedback({ type: 'err', text: 'Enter a promo code first.' });
      return;
    }
    setCheckingPromo(true);
    setPromoFeedback(null);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Please sign in again before applying a promo code.');
      }
      const res = await fetch('/api/payments/validate-promo', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          planTier,
          billingCycle,
          promoCode: code,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        valid?: boolean;
        error?: string;
        breakdown?: PlanPricingBreakdown;
      };
      if (!res.ok || !data.valid || !data.breakdown) {
        setAppliedBreakdown(null);
        setPromoFeedback({
          type: 'err',
          text: data.error || 'That promo code is not valid for this plan.',
        });
        return;
      }
      setAppliedBreakdown(data.breakdown);
      setPromoInput(data.breakdown.appliedPromoCode || code);
      setPromoFeedback({
        type: 'ok',
        text: `Applied ${data.breakdown.appliedPromoCode}: saved ${formatINR(data.breakdown.promoDiscountINR)} extra!`,
      });
    } catch (err) {
      setAppliedBreakdown(null);
      setPromoFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Could not verify promo code.',
      });
    } finally {
      setCheckingPromo(false);
    }
  };

  const handleRemovePromo = () => {
    setPromoInput('');
    setAppliedBreakdown(null);
    setPromoFeedback(null);
  };

  const verifyOrderOnServer = async (payload: Record<string, unknown>) => {
    const idToken = await auth.currentUser?.getIdToken();
    if (!idToken) {
      throw new Error('Your owner session expired. Please sign in again.');
    }

    const verifyRes = await fetch('/api/payments/verify', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify(payload),
    });

    const verified = (await verifyRes.json().catch(() => ({}))) as PaymentVerificationResult & {
      error?: string;
    };
    if (!verifyRes.ok || !verified.verified) {
      throw new Error(verified.error || 'Payment verification failed. Please try again.');
    }

    await onPaymentVerified(verified);
    setVerifiedReceipt(verified);
  };

  const handlePaySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    if (!gatewayConfig) {
      setErrorMsg('Payment gateway status is unavailable. Please close and reopen checkout.');
      return;
    }

    if (promoInput.trim() && !appliedBreakdown?.appliedPromoCode) {
      setErrorMsg('Click "Apply Code" to validate your promo code, or clear the promo code field before paying.');
      return;
    }

    if (useRazorpayMeFlow) {
      const refCheck = validateRazorpayReference(razorpayRefInput);
      if (!refCheck.valid) {
        setErrorMsg(refCheck.error || 'Enter a valid Razorpay Payment ID or UTR.');
        return;
      }
      const cleanOwnerName = (ownerName || user.displayName || 'INZO Partner').trim().slice(0, 80);
      const cleanBusinessName = (businessName || cleanOwnerName).trim().slice(0, 120);
      const cleanPhone = (phone || '').trim().slice(0, 24);
      if (cleanOwnerName.length < 2 || cleanBusinessName.length < 2) {
        setErrorMsg('Please provide your full name and business name before submitting.');
        return;
      }
      if (cleanPhone.length < 7) {
        setErrorMsg('Please provide a valid phone number (at least 7 digits) before submitting.');
        return;
      }
      const chargeAmount = Math.round(effectiveAmountINR);
      if (!Number.isFinite(chargeAmount) || chargeAmount < 99 || chargeAmount > 200000) {
        setErrorMsg('Subscription amount must be between ₹99 and ₹2,00,000.');
        return;
      }

      setProcessing(true);
      try {
        const d = new Date();
        if (billingCycle === 'Annual') {
          d.setFullYear(d.getFullYear() + 1);
        } else {
          d.setMonth(d.getMonth() + 1);
        }
        const renewalDate = d.toISOString().slice(0, 10);
        const subId = `sub_${Date.now()}_${user.uid.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 6)}`;

        const pendingPayload: PendingRazorpayMePayment = {
          paymentId: refCheck.cleaned,
          paymentGateway: 'razorpay',
          paymentMethod,
          paymentStatus: 'Pending',
          amountINR: chargeAmount,
          planTier,
          billingCycle,
          renewalDate,
        };

        if (onPendingPaymentSubmitted) {
          await onPendingPaymentSubmitted(pendingPayload);
        } else {
          await setDoc(doc(db, 'owner_subscriptions', subId), {
            ownerId: user.uid,
            ownerName: cleanOwnerName,
            businessName: cleanBusinessName,
            email: (user.email || '').trim().slice(0, 160),
            phone: cleanPhone,
            gstOrRegNo: (gstOrRegNo || '').trim().slice(0, 40),
            planTier,
            billingCycle,
            amountINR: chargeAmount,
            status: 'Pending Verification',
            renewalDate,
            paymentId: refCheck.cleaned,
            paymentGateway: 'razorpay',
            paymentMethod,
            paymentStatus: 'Pending',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        setPendingSubmission({
          subscriptionId: subId,
          paymentId: refCheck.cleaned,
          paymentMethod,
          amountINR: chargeAmount,
          planTier,
          billingCycle,
          renewalDate,
        });
      } catch (err) {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : 'Could not submit your Razorpay.me payment reference. Please try again.'
        );
      } finally {
        setProcessing(false);
      }
      return;
    }

    const digitsOnlyCard = cardNumber.replace(/\D/g, '');
    if (gatewayConfig?.mode !== 'razorpay') {
      if (paymentMethod === 'UPI' && !/^[\w.\-]{2,40}@[a-zA-Z]{2,20}$/.test(upiId.trim())) {
        setErrorMsg('Enter a valid UPI ID (e.g., name@okaxis or 9876543210@ybl).');
        return;
      }

      if (paymentMethod === 'Card') {
        if (digitsOnlyCard.length < 12 || digitsOnlyCard.length > 19) {
          setErrorMsg('Enter a valid 16-digit card number.');
          return;
        }
        if (!/^\d{2}\/\d{2}$/.test(cardExpiry.trim())) {
          setErrorMsg('Enter card expiry in MM/YY format.');
          return;
        }
        if (cardCvv.trim().length < 3) {
          setErrorMsg('Enter valid 3 or 4 digit CVV.');
          return;
        }
      }
    }

    setProcessing(true);
    try {
      const idToken = await auth.currentUser?.getIdToken();
      if (!idToken) {
        throw new Error('Please sign in with Owner Login before completing payment.');
      }

      const orderRes = await fetch('/api/payments/create-order', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          planTier,
          billingCycle,
          purpose,
          ownerName,
          businessName,
          phone,
          promoCode: appliedBreakdown?.appliedPromoCode || undefined,
        }),
      });

      const orderData = (await orderRes.json().catch(() => ({}))) as CreateOrderResponse & {
        error?: string;
      };
      if (!orderRes.ok || !orderData.orderId) {
        throw new Error(orderData.error || 'Could not initialize payment order.');
      }

      if (orderData.mode === 'razorpay' && orderData.keyId) {
        const loaded = await loadRazorpayCheckoutScript();
        if (!loaded || !window.Razorpay) {
          throw new Error('Could not load Razorpay Checkout script. Check your network connection.');
        }

        await new Promise<void>((resolve, reject) => {
          let settled = false;
          let lastFailureMessage = '';
          const rzpMethod =
            paymentMethod === 'Card'
              ? 'card'
              : paymentMethod === 'NetBanking'
              ? 'netbanking'
              : 'upi';
          const normalizedContact = phone.replace(/[^\d+]/g, '').slice(0, 16);
          const rzp = new window.Razorpay!({
            key: orderData.keyId!,
            amount: orderData.amountPaise,
            currency: orderData.currency,
            name: 'INZO Partner Billing',
            description: `${planTier} Plan (${billingCycle}) — ${businessName}`,
            order_id: orderData.orderId,
            prefill: {
              name: ownerName,
              email: user.email || undefined,
              contact: normalizedContact || undefined,
              method: rzpMethod,
            },
            theme: { color: '#0f766e' },
            handler: (rzpResp) => {
              void verifyOrderOnServer({
                orderId: orderData.orderId,
                orderToken: orderData.orderToken,
                paymentMethod,
                razorpayOrderId: rzpResp.razorpay_order_id,
                razorpayPaymentId: rzpResp.razorpay_payment_id,
                razorpaySignature: rzpResp.razorpay_signature,
              })
                .then(() => {
                  settled = true;
                  resolve();
                })
                .catch((verifyErr) => {
                  settled = true;
                  reject(verifyErr);
                });
            },
            modal: {
              ondismiss: () => {
                if (!settled) {
                  reject(
                    new Error(
                      lastFailureMessage ||
                        'Payment checkout was cancelled before completion.'
                    )
                  );
                }
              },
            },
          });
          rzp.on?.('payment.failed', (failResp) => {
            lastFailureMessage =
              failResp.error?.description ||
              'Razorpay payment failed. Please try another method or retry.';
          });
          rzp.open();
        });
      } else {
        await verifyOrderOnServer({
          orderId: orderData.orderId,
          orderToken: orderData.orderToken,
          paymentMethod,
          upiId: paymentMethod === 'UPI' ? upiId.trim() : undefined,
          cardLast4: paymentMethod === 'Card' ? digitsOnlyCard.slice(-4) : undefined,
          bankName: paymentMethod === 'NetBanking' ? bankName : undefined,
        });
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Payment could not be completed.');
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] bg-slate-950/65 backdrop-blur-[2px] overflow-y-auto p-4 sm:p-6 flex items-start sm:items-center justify-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="subscription-payment-title"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="w-full max-w-2xl bg-white rounded-2xl border border-slate-200 shadow-2xl overflow-hidden my-4">
        {/* Header */}
        <div className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-emerald-600/20 border border-emerald-400/30 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5 text-emerald-300" />
            </div>
            <div>
              <p className="text-[11px] font-mono uppercase tracking-wider text-emerald-300">
                {verifiedReceipt
                  ? 'Payment Verified & Activated'
                  : pendingSubmission
                  ? 'Pending Admin Verification'
                  : gatewayConfig?.liveConfigured
                  ? gatewayConfig.providerLabel
                  : `INZO Razorpay.me Checkout (${razorpayMeHandle})`}
              </p>
              <h2 id="subscription-payment-title" className="font-display text-lg font-bold">
                {verifiedReceipt
                  ? `Receipt ${verifiedReceipt.receiptNo}`
                  : pendingSubmission
                  ? 'Payment Reference Submitted'
                  : `${purpose === 'plan_switch' ? 'Switch to' : 'Activate'} ${planTier} (${billingCycle})`}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={processing}
            aria-label="Close payment checkout"
            className="p-2 rounded-lg text-slate-300 hover:text-white hover:bg-white/10 disabled:opacity-40 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Receipt View */}
        {verifiedReceipt ? (
          <div className="p-6 sm:p-8 space-y-6">
            <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-5 flex items-start gap-4">
              <CheckCircle2 className="w-7 h-7 text-emerald-700 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-display text-lg font-bold text-emerald-950">
                  Payment Successful · {formatINR(verifiedReceipt.amountINR)}
                </p>
                <p className="text-xs text-emerald-900">
                  Your <strong>{verifiedReceipt.planTier}</strong> ({verifiedReceipt.billingCycle})
                  partner subscription for <strong>{businessName}</strong> is now active with 0%
                  booking commission.
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 text-xs">
              <div className="px-4 py-3 flex items-center justify-between gap-2 bg-slate-50">
                <span className="font-semibold text-slate-600">Receipt Number</span>
                <span className="font-mono font-bold text-slate-900">
                  {verifiedReceipt.receiptNo}
                </span>
              </div>
              <div className="px-4 py-3 flex items-center justify-between gap-2">
                <span className="text-slate-500">Transaction / Payment ID</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-slate-900">{verifiedReceipt.paymentId}</span>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(verifiedReceipt.paymentId);
                        setCopiedId(true);
                        window.setTimeout(() => setCopiedId(false), 1800);
                      } catch {
                        // Clipboard unavailable
                      }
                    }}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-slate-600 bg-slate-100 hover:bg-slate-200 rounded"
                  >
                    {copiedId ? (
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
              <div className="px-4 py-3 flex items-center justify-between gap-2">
                <span className="text-slate-500">Gateway Order ID</span>
                <span className="font-mono text-slate-800">{verifiedReceipt.orderId}</span>
              </div>
              <div className="px-4 py-3 flex items-center justify-between gap-2">
                <span className="text-slate-500">Payment Method</span>
                <span className="font-medium text-slate-900">
                  {verifiedReceipt.paymentDetailLabel} ·{' '}
                  <span className="uppercase font-mono text-[11px] text-slate-500">
                    {verifiedReceipt.paymentGateway}
                  </span>
                </span>
              </div>
              <div className="px-4 py-3 flex items-center justify-between gap-2">
                <span className="text-slate-500">Paid Timestamp</span>
                <span className="font-mono text-slate-800">
                  {new Date(verifiedReceipt.paidAtIso).toLocaleString('en-IN')}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={() =>
                  downloadPaymentReceiptFile({
                    receiptNo: verifiedReceipt.receiptNo,
                    businessName,
                    ownerName,
                    email: user.email || '',
                    planTier: verifiedReceipt.planTier,
                    billingCycle: verifiedReceipt.billingCycle,
                    amountINR: verifiedReceipt.amountINR,
                    paymentGateway: verifiedReceipt.paymentGateway,
                    paymentMethod: verifiedReceipt.paymentMethod,
                    paymentDetailLabel: verifiedReceipt.paymentDetailLabel,
                    orderId: verifiedReceipt.orderId,
                    paymentId: verifiedReceipt.paymentId,
                    paidAtIso: verifiedReceipt.paidAtIso,
                  })
                }
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors"
              >
                <Download className="w-4 h-4" />
                Download Receipt (.txt)
              </button>

              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-xl transition-colors"
              >
                <Receipt className="w-4 h-4" />
                Done · Open Dashboard
              </button>
            </div>
          </div>
        ) : pendingSubmission ? (
          <div className="p-6 sm:p-8 space-y-6">
            <div className="rounded-2xl bg-amber-50 border border-amber-200 p-5 flex items-start gap-4">
              <Clock className="w-7 h-7 text-amber-700 shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="font-display text-lg font-bold text-amber-950">
                  Submitted for Verification · {formatINR(pendingSubmission.amountINR)}
                </p>
                <p className="text-xs text-amber-900">
                  Your <strong>{pendingSubmission.planTier}</strong> ({pendingSubmission.billingCycle})
                  payment reference from <strong>{razorpayMeHandle}</strong> has been saved as{' '}
                  <strong>Pending Verification</strong>. Once INZO Admin confirms it in Razorpay,
                  your plan will be activated automatically.
                </p>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 divide-y divide-slate-100 text-xs">
              <div className="px-4 py-3 flex items-center justify-between gap-2 bg-slate-50">
                <span className="font-semibold text-slate-600">Status</span>
                <span className="font-semibold text-amber-700">Pending Verification</span>
              </div>
              <div className="px-4 py-3 flex items-center justify-between gap-2">
                <span className="text-slate-500">Submitted Payment ID / UTR</span>
                <span className="font-mono font-semibold text-slate-900">
                  {pendingSubmission.paymentId}
                </span>
              </div>
              <div className="px-4 py-3 flex items-center justify-between gap-2">
                <span className="text-slate-500">Razorpay.me Handle</span>
                <span className="font-mono text-slate-800">{razorpayMeHandle}</span>
              </div>
              <div className="px-4 py-3 flex items-center justify-between gap-2">
                <span className="text-slate-500">Payment Method</span>
                <span className="font-medium text-slate-900">{pendingSubmission.paymentMethod}</span>
              </div>
              <div className="px-4 py-3 flex items-center justify-between gap-2">
                <span className="text-slate-500">Request ID</span>
                <span className="font-mono text-slate-700">{pendingSubmission.subscriptionId}</span>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl transition-colors"
              >
                Done
              </button>
            </div>
          </div>
        ) : (
          /* Checkout Form View */
          <form onSubmit={handlePaySubmit} className="p-6 sm:p-8 space-y-6">
            {/* Order Summary Strip */}
            <div className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <p className="text-xs font-semibold text-slate-900 flex flex-wrap items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-blue-700" />
                    <span>
                      {businessName} · {planTier} Plan ({billingCycle})
                    </span>
                    {offerLabel && (
                      <span className="px-1.5 py-0.5 text-[10px] font-bold bg-orange-100 text-blue-800 rounded">
                        {offerLabel}
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-slate-600">
                    Owner: {ownerName} · {user.email || phone}
                  </p>
                </div>
                <div className="sm:text-right shrink-0">
                  <p className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold">
                    Total Payable
                  </p>
                  <div className="flex items-baseline sm:justify-end gap-2">
                    {displayOriginalINR > effectiveAmountINR && (
                      <span className="font-mono text-xs text-slate-400 line-through tabular-nums">
                        {formatINR(displayOriginalINR)}
                      </span>
                    )}
                    <p className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
                      {formatINR(effectiveAmountINR)}
                    </p>
                  </div>
                </div>
              </div>

              {/* Promo Code Redemption Row */}
              <div className="pt-3 border-t border-slate-200/80 space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[180px]">
                    <Tag className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={promoInput}
                      maxLength={20}
                      disabled={processing || Boolean(appliedBreakdown?.appliedPromoCode)}
                      onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          if (promoInput.trim() && !appliedBreakdown?.appliedPromoCode && !checkingPromo) {
                            void handleApplyPromo();
                          }
                        }
                      }}
                      placeholder="Have an offer or promo code?"
                      className="w-full pl-8 pr-3 py-1.5 text-xs font-mono uppercase bg-white border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-700 disabled:bg-slate-100"
                    />
                  </div>
                  {appliedBreakdown?.appliedPromoCode ? (
                    <button
                      type="button"
                      onClick={handleRemovePromo}
                      className="px-3 py-1.5 text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-lg"
                    >
                      Remove
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={checkingPromo || processing || !promoInput.trim()}
                      onClick={() => void handleApplyPromo()}
                      className="px-3.5 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 disabled:opacity-40 rounded-lg"
                    >
                      {checkingPromo ? 'Checking...' : 'Apply Code'}
                    </button>
                  )}
                </div>

                {promoFeedback && (
                  <p
                    className={`text-[11px] font-medium ${
                      promoFeedback.type === 'ok' ? 'text-emerald-700' : 'text-red-700'
                    }`}
                  >
                    {promoFeedback.text}
                  </p>
                )}

                {appliedBreakdown && appliedBreakdown.totalDiscountINR > 0 && (
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600 pt-0.5 tabular-nums">
                    {appliedBreakdown.annualDiscountINR > 0 && (
                      <span>
                        Annual ({appliedBreakdown.annualDiscountPercent ?? annualDiscountPercent ?? 20}%):{' '}
                        <strong className="text-emerald-700">
                          -{formatINR(appliedBreakdown.annualDiscountINR)}
                        </strong>
                      </span>
                    )}
                    {appliedBreakdown.offerDiscountINR > 0 && (
                      <span>
                        Offer: <strong className="text-emerald-700">-{formatINR(appliedBreakdown.offerDiscountINR)}</strong>
                      </span>
                    )}
                    {appliedBreakdown.promoDiscountINR > 0 && (
                      <span>
                        Promo {appliedBreakdown.appliedPromoCode}:{' '}
                        <strong className="text-emerald-700">
                          -{formatINR(appliedBreakdown.promoDiscountINR)}
                        </strong>
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>

            {!loadingConfig && gatewayConfig && !gatewayConfig.liveConfigured && (
              <div className="rounded-xl border border-emerald-600 bg-emerald-50 p-3 text-left ring-1 ring-emerald-600">
                <p className="text-xs font-bold text-slate-900">
                  Pay via Razorpay ({razorpayMeHandle})
                </p>
                <p className="text-[11px] text-slate-600 mt-0.5">
                  Real UPI, Card &amp; NetBanking · Admin verifies
                </p>
              </div>
            )}

            {errorMsg && (
              <div className="rounded-xl bg-red-50 border border-red-200 px-4 py-3 text-xs text-red-800">
                {errorMsg}
              </div>
            )}

            {/* Payment Method Tabs */}
            <div className="space-y-3">
              <p className="text-xs font-semibold text-slate-700">Select Payment Method</p>
              <div className="grid grid-cols-3 gap-2.5">
                {(
                  [
                    { id: 'UPI', label: 'UPI / QR', icon: Smartphone, sub: 'GPay · PhonePe · BHIM' },
                    { id: 'Card', label: 'Card', icon: CreditCard, sub: 'Visa · Mastercard · RuPay' },
                    { id: 'NetBanking', label: 'NetBanking', icon: Landmark, sub: 'All Major Indian Banks' },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const active = paymentMethod === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setPaymentMethod(item.id);
                        setErrorMsg('');
                      }}
                      className={`p-3 rounded-xl border text-left transition-colors ${
                        active
                          ? 'bg-blue-50/50 border-blue-700 ring-1 ring-blue-700'
                          : 'bg-white border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <Icon
                        className={`w-4 h-4 mb-1.5 ${
                          active ? 'text-blue-700' : 'text-slate-500'
                        }`}
                      />
                      <p className="text-xs font-bold text-slate-900">{item.label}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5 truncate">{item.sub}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Method-Specific Form */}
            {gatewayConfig?.mode === 'razorpay' ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 text-xs text-emerald-950 space-y-1.5">
                <p className="font-semibold flex items-center gap-2">
                  <span>
                    Razorpay{' '}
                    {gatewayConfig.razorpayKeyMode === 'test'
                      ? 'Test Mode'
                      : gatewayConfig.razorpayKeyMode === 'live'
                      ? 'Live Mode'
                      : 'Checkout'}{' '}
                    Ready
                  </span>
                </p>
                <p className="text-emerald-900">
                  Clicking Pay opens the official PCI-DSS compliant Razorpay window to complete your{' '}
                  <strong>{paymentMethod}</strong> transaction. INZO never stores card numbers,
                  CVVs, or UPI PINs, and verifies the payment signature and capture status on the
                  server.
                </p>
              </div>
            ) : useRazorpayMeFlow ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/60 p-4 sm:p-5 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-1">
                    <p className="text-xs font-bold text-emerald-950">
                      Step 1: Pay {formatINR(effectiveAmountINR)} on Razorpay.me
                    </p>
                    <p className="text-[11px] text-emerald-900">
                      Open <span className="font-mono font-semibold">{safeRazorpayMeUrl}</span>,
                      enter exact amount <strong>{formatINR(effectiveAmountINR)}</strong>, and pay
                      via {paymentMethod}.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(String(Math.round(effectiveAmountINR)));
                          setCopiedAmount(true);
                          window.setTimeout(() => setCopiedAmount(false), 1800);
                        } catch {
                          // clipboard unavailable
                        }
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-2 text-[11px] font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg whitespace-nowrap"
                    >
                      {copiedAmount ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-700" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          Copy Amt
                        </>
                      )}
                    </button>
                    <a
                      href={safeRazorpayMeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 rounded-lg whitespace-nowrap"
                    >
                      Open Razorpay.me
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>

                <div className="pt-3 border-t border-emerald-200/80 space-y-1.5">
                  <label
                    htmlFor="pay-razorpay-ref"
                    className="block text-xs font-semibold text-emerald-950"
                  >
                    Step 2: Enter Razorpay Payment ID (pay_...) or UPI UTR *
                  </label>
                  <input
                    id="pay-razorpay-ref"
                    type="text"
                    required
                    maxLength={64}
                    value={razorpayRefInput}
                    onChange={(e) => setRazorpayRefInput(e.target.value)}
                    placeholder="e.g., pay_P9abc12345XYZ or 432198765432"
                    className="w-full px-3.5 py-2.5 text-sm font-mono text-slate-900 bg-white border border-emerald-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-700"
                  />
                  <p className="text-[11px] text-emerald-900/80">
                    Your plan activates as soon as INZO Admin verifies this transaction in the
                    Razorpay dashboard.
                  </p>
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 p-4 sm:p-5 space-y-4">
                {paymentMethod === 'UPI' && (
                  <div className="space-y-3">
                    <div>
                      <label
                        htmlFor="pay-upi-id"
                        className="block text-xs font-semibold text-slate-700 mb-1.5"
                      >
                        Enter UPI ID / VPA *
                      </label>
                      <input
                        id="pay-upi-id"
                        type="text"
                        required
                        value={upiId}
                        onChange={(e) => setUpiId(e.target.value)}
                        placeholder="e.g., 9876543210@ybl or name@okaxis"
                        className="w-full px-3.5 py-2.5 text-sm font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="text-slate-500">Quick test VPAs:</span>
                      {['owner@okaxis', 'hostel@ybl', 'campus@okicici'].map((vpa) => (
                        <button
                          key={vpa}
                          type="button"
                          onClick={() => setUpiId(vpa)}
                          className={`px-2.5 py-1 rounded-md font-mono border ${
                            upiId === vpa
                              ? 'bg-blue-50 border-blue-300 text-blue-800'
                              : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                          }`}
                        >
                          {vpa}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {paymentMethod === 'Card' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                    <div className="sm:col-span-2">
                      <label
                        htmlFor="pay-card-holder"
                        className="block text-xs font-semibold text-slate-700 mb-1"
                      >
                        Cardholder Name *
                      </label>
                      <input
                        id="pay-card-holder"
                        type="text"
                        required
                        value={cardHolder}
                        onChange={(e) => setCardHolder(e.target.value)}
                        className="w-full px-3.5 py-2 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label
                        htmlFor="pay-card-num"
                        className="block text-xs font-semibold text-slate-700 mb-1"
                      >
                        Card Number *
                      </label>
                      <input
                        id="pay-card-num"
                        type="text"
                        inputMode="numeric"
                        required
                        maxLength={23}
                        value={cardNumber}
                        onChange={(e) => {
                          const digits = e.target.value.replace(/\D/g, '').slice(0, 16);
                          setCardNumber(digits.replace(/(\d{4})(?=\d)/g, '$1 '));
                        }}
                        placeholder="4242 4242 4242 4242"
                        className="w-full px-3.5 py-2 text-sm font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="pay-card-exp"
                        className="block text-xs font-semibold text-slate-700 mb-1"
                      >
                        Expiry (MM/YY) *
                      </label>
                      <input
                        id="pay-card-exp"
                        type="text"
                        required
                        maxLength={5}
                        value={cardExpiry}
                        onChange={(e) => setCardExpiry(e.target.value)}
                        placeholder="12/29"
                        className="w-full px-3.5 py-2 text-sm font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="pay-card-cvv"
                        className="block text-xs font-semibold text-slate-700 mb-1"
                      >
                        CVV *
                      </label>
                      <input
                        id="pay-card-cvv"
                        type="password"
                        inputMode="numeric"
                        required
                        maxLength={4}
                        value={cardCvv}
                        onChange={(e) => setCardCvv(e.target.value.replace(/\D/g, '').slice(0, 4))}
                        placeholder="424"
                        className="w-full px-3.5 py-2 text-sm font-mono text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                      />
                    </div>
                  </div>
                )}

                {paymentMethod === 'NetBanking' && (
                  <div className="space-y-2.5">
                    <label
                      htmlFor="pay-bank"
                      className="block text-xs font-semibold text-slate-700"
                    >
                      Select Your Bank *
                    </label>
                    <select
                      id="pay-bank"
                      value={bankName}
                      onChange={(e) => setBankName(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-slate-50 border border-slate-200 rounded-xl focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-700"
                    >
                      {NETBANKING_BANKS.map((bank) => (
                        <option key={bank} value={bank}>
                          {bank}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
            )}

            {/* Footer Action */}
            <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-t border-slate-200">
              <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                Verified server-side pricing · Instant receipt generation
              </p>

              <div className="flex items-center gap-2.5 self-end sm:self-auto">
                <button
                  type="button"
                  onClick={onClose}
                  disabled={processing}
                  className="px-4 py-2.5 text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 rounded-xl transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={processing || loadingConfig || !gatewayConfig}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-50 rounded-xl transition-colors whitespace-nowrap"
                >
                  {processing ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {useRazorpayMeFlow ? 'Submitting Reference...' : 'Verifying Payment...'}
                    </>
                  ) : (
                    <>
                      <ShieldCheck className="w-4 h-4" />
                      {gatewayConfig?.mode === 'razorpay'
                        ? `Pay ${formatINR(effectiveAmountINR)} via Razorpay`
                        : useRazorpayMeFlow
                        ? 'Submit for Verification'
                        : `Pay ${formatINR(effectiveAmountINR)} Securely`}
                    </>
                  )}
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
