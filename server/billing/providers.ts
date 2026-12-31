import crypto from 'node:crypto';
import type { PaymentProviderConfig, SupportedCurrency } from '../../src/lib/saas.ts';

export interface InitiatePaymentParams {
  txRef: string;
  amount: number;
  currency: SupportedCurrency;
  customerEmail: string;
  customerName: string;
  title: string;
  description: string;
  redirectUrl: string;
  paymentOptions: string; // e.g., 'card,mobilemoneyuganda'
  meta: Record<string, string | number | boolean>;
}

export interface InitiatePaymentResult {
  mode: 'flutterwave_live' | 'flutterwave_sandbox' | 'simulated_sandbox';
  checkoutUrl?: string;
  providerReference?: string;
  message: string;
}

export interface VerifyTransactionResult {
  verified: boolean;
  status: 'successful' | 'pending' | 'failed';
  txRef: string;
  providerTxId?: string;
  amount: number;
  currency: string;
  paymentType?: string;
  rawStatus?: string;
  reason?: string;
}

export function getFlutterwaveRuntimeStatus() {
  const secretKey = (process.env.FLW_SECRET_KEY || '').trim();
  const publicKey = (process.env.FLW_PUBLIC_KEY || '').trim();
  const secretHash = (process.env.FLW_SECRET_HASH || '').trim();
  const envRaw = (process.env.FLW_ENV || 'sandbox').trim().toLowerCase();
  const environment: 'sandbox' | 'production' = envRaw === 'production' ? 'production' : 'sandbox';
  const configured = Boolean(secretKey && publicKey);
  const webhookConfigured = Boolean(secretHash);

  return {
    configured,
    webhookConfigured,
    environment,
    hasPublicKey: Boolean(publicKey),
    hasSecretKey: Boolean(secretKey),
    googlePayEnvFlag: (process.env.GOOGLE_PAY_ENABLED || '').trim().toLowerCase() === 'true',
  };
}

/**
 * Constant-time webhook signature verification against FLW_SECRET_HASH.
 * Never trusts an unsigned webhook delivery.
 */
export function verifyFlutterwaveWebhookSignature(headerHash: string | undefined): boolean {
  const configuredHash = (process.env.FLW_SECRET_HASH || '').trim();
  if (!configuredHash || !headerHash) return false;
  const a = Buffer.from(configuredHash, 'utf8');
  const b = Buffer.from(headerHash.trim(), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Calls official Flutterwave v3 Standard Payment endpoint when credentials are present.
 * When FLW_SECRET_KEY is unset, explicitly returns simulated_sandbox mode rather than faking a live payment.
 */
export async function initiateFlutterwaveCheckout(
  params: InitiatePaymentParams,
): Promise<InitiatePaymentResult> {
  const runtime = getFlutterwaveRuntimeStatus();
  if (!runtime.configured) {
    return {
      mode: 'simulated_sandbox',
      providerReference: `sim_${params.txRef}`,
      message:
        'Flutterwave credentials (FLW_PUBLIC_KEY / FLW_SECRET_KEY) are not configured on this server. Running in Sandbox Verification Mode for testing.',
    };
  }

  const secretKey = process.env.FLW_SECRET_KEY!.trim();
  const resp = await fetch('https://api.flutterwave.com/v3/payments', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      tx_ref: params.txRef,
      amount: params.amount,
      currency: params.currency,
      redirect_url: params.redirectUrl,
      payment_options: params.paymentOptions,
      customer: {
        email: params.customerEmail,
        name: params.customerName,
      },
      customizations: {
        title: params.title,
        description: params.description,
      },
      meta: params.meta,
    }),
    signal: AbortSignal.timeout(15000),
  });

  if (!resp.ok) {
    const rawBody = await resp.text().catch(() => '');
    let detail = rawBody.slice(0, 200);
    try {
      const errJson = JSON.parse(rawBody) as { message?: string };
      if (typeof errJson?.message === 'string' && errJson.message.trim()) {
        detail = errJson.message.trim();
      }
    } catch {
      // Keep trimmed text excerpt when body is not JSON
    }
    throw new Error(`Flutterwave checkout error (HTTP ${resp.status}): ${detail || 'Request rejected by payment provider.'}`);
  }

  const payload = (await resp.json().catch(() => ({}))) as {
    status?: string;
    message?: string;
    data?: { link?: string };
  };

  if (payload.status !== 'success' || !payload.data?.link) {
    throw new Error(payload.message || 'Flutterwave did not return a checkout URL.');
  }

  // Strictly validate returned redirect URL is HTTPS
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(payload.data.link);
  } catch {
    throw new Error('Payment provider returned an invalid checkout URL.');
  }
  if (parsedUrl.protocol !== 'https:') {
    throw new Error('Rejected non-HTTPS checkout link from payment provider.');
  }

  return {
    mode: runtime.environment === 'production' ? 'flutterwave_live' : 'flutterwave_sandbox',
    checkoutUrl: parsedUrl.toString(),
    providerReference: params.txRef,
    message: 'Redirecting to Flutterwave secure checkout.',
  };
}

/**
 * Verifies a transaction directly with Flutterwave v3 server-side API.
 * Never trusts browser redirect status parameters.
 */
export async function verifyFlutterwaveTransaction(params: {
  txRef: string;
  providerTxId?: string;
}): Promise<VerifyTransactionResult> {
  const runtime = getFlutterwaveRuntimeStatus();
  if (!runtime.configured) {
    return {
      verified: false,
      status: 'pending',
      txRef: params.txRef,
      amount: 0,
      currency: 'USD',
      reason: 'Flutterwave secret key is not configured on this server.',
    };
  }

  const secretKey = process.env.FLW_SECRET_KEY!.trim();
  const endpoint = params.providerTxId
    ? `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(params.providerTxId)}/verify`
    : `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(params.txRef)}`;

  const resp = await fetch(endpoint, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(15000),
  });

  if (!resp.ok) {
    return {
      verified: false,
      status: 'failed',
      txRef: params.txRef,
      amount: 0,
      currency: 'USD',
      reason: `Flutterwave verification HTTP ${resp.status}.`,
    };
  }

  const json = (await resp.json()) as {
    status?: string;
    data?: {
      id?: number | string;
      tx_ref?: string;
      status?: string;
      amount?: number;
      currency?: string;
      payment_type?: string;
    };
  };

  const tx = json.data;
  if (json.status !== 'success' || !tx) {
    return {
      verified: false,
      status: 'failed',
      txRef: params.txRef,
      amount: 0,
      currency: 'USD',
      reason: 'Flutterwave verification returned no transaction record.',
    };
  }

  const normalized = (tx.status || '').toLowerCase();
  return {
    verified: normalized === 'successful',
    status: normalized === 'successful' ? 'successful' : normalized === 'pending' ? 'pending' : 'failed',
    txRef: String(tx.tx_ref || params.txRef),
    providerTxId: tx.id !== undefined ? String(tx.id) : undefined,
    amount: Number(tx.amount || 0),
    currency: String(tx.currency || '').toUpperCase(),
    paymentType: tx.payment_type,
    rawStatus: tx.status,
  };
}

/**
 * Initiates a refund through Flutterwave v3 API when credentials exist.
 */
export async function refundFlutterwaveTransaction(params: {
  providerTxId: string;
  amount: number;
}): Promise<{ ok: boolean; status: string; message: string }> {
  const runtime = getFlutterwaveRuntimeStatus();
  if (!runtime.configured) {
    return {
      ok: true,
      status: 'simulated_sandbox',
      message: 'Refund recorded in sandbox mode (no live Flutterwave charge was refunded).',
    };
  }
  const secretKey = process.env.FLW_SECRET_KEY!.trim();
  const resp = await fetch(
    `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(params.providerTxId)}/refund`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ amount: params.amount }),
      signal: AbortSignal.timeout(15000),
    },
  );
  if (!resp.ok) {
    return {
      ok: false,
      status: 'error',
      message: `Flutterwave refund request failed (HTTP ${resp.status}).`,
    };
  }
  return {
    ok: true,
    status: 'processed',
    message: 'Refund submitted to Flutterwave.',
  };
}

/**
 * Google Pay readiness gate — strictly disabled unless BOTH env flag and approved admin config are true.
 */
export function isGooglePayEligible(config: PaymentProviderConfig): {
  enabled: boolean;
  reason: string;
} {
  const runtime = getFlutterwaveRuntimeStatus();
  if (!config.googlePayEnabled || config.googlePayMerchantStatus !== 'approved') {
    return {
      enabled: false,
      reason:
        'Google Pay is disabled until merchant country eligibility (e.g., Uganda launch verification) and payment processor tokenization approval are confirmed.',
    };
  }
  if (!runtime.googlePayEnvFlag) {
    return {
      enabled: false,
      reason: 'Server environment flag GOOGLE_PAY_ENABLED is false.',
    };
  }
  return { enabled: true, reason: 'Verified and active.' };
}
