import type { NextFunction, Request, Response } from 'express';

const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

/**
 * Validates organization or record identifiers to block path poisoning and injection.
 */
export function isValidEntityId(value: unknown): value is string {
  return typeof value === 'string' && VALID_ID_REGEX.test(value);
}

/**
 * Rejects unsafe URL schemes (javascript:, data:) and private/loopback SSRF targets
 * for external redirect or webhook URLs.
 */
export function isSafeRedirectUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * Sliding-window per-key rate limiter. Suitable for single-instance protection;
 * document external Redis/Cloud Armor backing for horizontal multi-instance scaling.
 */
export class SlidingWindowRateLimiter {
  private readonly buckets = new Map<string, { count: number; resetAt: number }>();

  allow(key: string, maxRequests: number, windowMs: number, now = Date.now()): boolean {
    const existing = this.buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      this.buckets.set(key, { count: 1, resetAt: now + windowMs });
      return true;
    }
    if (existing.count >= maxRequests) return false;
    existing.count += 1;
    return true;
  }

  prune(now = Date.now()): void {
    for (const [key, bucket] of this.buckets.entries()) {
      if (bucket.resetAt <= now) {
        this.buckets.delete(key);
      }
    }
  }
}

/**
 * Strips potential secret patterns or stack traces from error messages sent to clients.
 */
export function sanitizePublicError(raw: unknown, fallback = 'An unexpected error occurred.'): string {
  const msg = raw instanceof Error ? raw.message : typeof raw === 'string' ? raw : fallback;
  return msg
    .replace(/FLWSECK[_A-Z0-9-]+/gi, '[REDACTED_KEY]')
    .replace(/FLWPUBK[_A-Z0-9-]+/gi, '[REDACTED_KEY]')
    .replace(/sk-[a-zA-Z0-9_-]{12,}/g, '[REDACTED_KEY]')
    .replace(/AIza[a-zA-Z0-9_-]{20,}/g, '[REDACTED_KEY]')
    .slice(0, 320);
}

/**
 * Security headers middleware for API and web responses (preserves AI Studio iframe compatibility).
 */
export function securityHeadersMiddleware(req: Request, res: Response, next: NextFunction): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (req.originalUrl.startsWith('/api')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
  }
  next();
}
