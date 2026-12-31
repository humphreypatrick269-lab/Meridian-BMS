import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isSafeRedirectUrl,
  isValidEntityId,
  sanitizePublicError,
  SlidingWindowRateLimiter,
} from './security.ts';

test('validates organization and entity identifiers strictly', () => {
  assert.equal(isValidEntityId('org_123-abc'), true);
  assert.equal(isValidEntityId(''), false);
  assert.equal(isValidEntityId('../etc/passwd'), false);
  assert.equal(isValidEntityId('org/subpath'), false);
  assert.equal(isValidEntityId('org with spaces'), false);
  assert.equal(isValidEntityId(null), false);
});

test('allows only http/https redirect URLs', () => {
  assert.equal(isSafeRedirectUrl('https://meridian.example/billing'), true);
  assert.equal(isSafeRedirectUrl('http://localhost:3000'), true);
  assert.equal(isSafeRedirectUrl('javascript:alert(1)'), false);
  assert.equal(isSafeRedirectUrl('data:text/html,hi'), false);
  assert.equal(isSafeRedirectUrl('not-a-url'), false);
});

test('redacts sensitive provider and API key patterns from public errors', () => {
  const dirty = new Error(
    'Failed with FLWSECK_TEST-1234567890abcdef and sk-proj1234567890abcdef and AIzaSyA12345678901234567890123456',
  );
  const clean = sanitizePublicError(dirty);
  assert.doesNotMatch(clean, /FLWSECK_TEST/);
  assert.doesNotMatch(clean, /sk-proj123456/);
  assert.doesNotMatch(clean, /AIzaSyA123456/);
  assert.match(clean, /\[REDACTED_KEY\]/);
});

test('enforces sliding window rate limits per key', () => {
  const limiter = new SlidingWindowRateLimiter();
  const base = 100000;
  assert.equal(limiter.allow('ip1', 2, 1000, base), true);
  assert.equal(limiter.allow('ip1', 2, 1000, base + 200), true);
  assert.equal(limiter.allow('ip1', 2, 1000, base + 400), false);
  assert.equal(limiter.allow('ip2', 2, 1000, base + 400), true);
  assert.equal(limiter.allow('ip1', 2, 1000, base + 1001), true);
});
