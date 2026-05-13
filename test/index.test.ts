import { describe, it, expect } from 'vitest';
import {
  RateLimiter,
  SlidingWindowLimiter,
  TokenBucket,
  createRateLimiter,
  type RateLimiterOptions,
  type TokenBucketOptions,
  type RateLimiterStats,
} from '../src/index.js';

// ─── RateLimiter (Fixed Window) ─────────────────────────────────────────────

describe('RateLimiter', () => {
  it('allows requests within the limit', () => {
    const limiter = new RateLimiter({ windowMs: 1000, maxRequests: 3 });
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(true);
  });

  it('rejects requests over the limit', () => {
    const limiter = new RateLimiter({ windowMs: 1000, maxRequests: 2 });
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(false);
  });

  it('resets after the window expires', async () => {
    const limiter = new RateLimiter({ windowMs: 50, maxRequests: 1 });
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(false);

    await new Promise((r) => setTimeout(r, 60));
    expect(limiter.tryAcquire()).toBe(true);
  });

  it('isolates different keys', () => {
    const limiter = new RateLimiter({ windowMs: 1000, maxRequests: 1 });
    expect(limiter.tryAcquire('key-a')).toBe(true);
    expect(limiter.tryAcquire('key-a')).toBe(false);
    expect(limiter.tryAcquire('key-b')).toBe(true);
  });

  it('uses default key when none specified', () => {
    const limiter = new RateLimiter({ windowMs: 1000, maxRequests: 1 });
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(false);
  });

  it('resets a specific key', () => {
    const limiter = new RateLimiter({ windowMs: 1000, maxRequests: 1 });
    expect(limiter.tryAcquire('mykey')).toBe(true);
    expect(limiter.tryAcquire('mykey')).toBe(false);
    limiter.reset('mykey');
    expect(limiter.tryAcquire('mykey')).toBe(true);
  });

  it('resets all keys', () => {
    const limiter = new RateLimiter({ windowMs: 1000, maxRequests: 1 });
    expect(limiter.tryAcquire('a')).toBe(true);
    expect(limiter.tryAcquire('b')).toBe(true);
    limiter.resetAll();
    expect(limiter.tryAcquire('a')).toBe(true);
    expect(limiter.tryAcquire('b')).toBe(true);
  });

  it('getRemaining returns correct count', () => {
    const limiter = new RateLimiter({ windowMs: 1000, maxRequests: 5 });
    expect(limiter.getRemaining()).toBe(5);
    limiter.tryAcquire();
    expect(limiter.getRemaining()).toBe(4);
    limiter.tryAcquire();
    limiter.tryAcquire();
    expect(limiter.getRemaining()).toBe(2);
  });

  it('getRemaining returns maxRequests for unknown key', () => {
    const limiter = new RateLimiter({ windowMs: 1000, maxRequests: 3 });
    expect(limiter.getRemaining('unknown')).toBe(3);
  });

  it('getResetTime returns 0 when no requests made', () => {
    const limiter = new RateLimiter({ windowMs: 1000, maxRequests: 3 });
    expect(limiter.getResetTime()).toBe(0);
  });

  it('getResetTime returns positive value during active window', () => {
    const limiter = new RateLimiter({ windowMs: 1000, maxRequests: 3 });
    limiter.tryAcquire();
    const resetTime = limiter.getResetTime();
    expect(resetTime).toBeGreaterThan(0);
    expect(resetTime).toBeLessThanOrEqual(1000);
  });

  it('getResetTime returns 0 after window expires', async () => {
    const limiter = new RateLimiter({ windowMs: 50, maxRequests: 3 });
    limiter.tryAcquire();
    await new Promise((r) => setTimeout(r, 60));
    expect(limiter.getResetTime()).toBe(0);
  });

  it('throws on invalid windowMs', () => {
    expect(() => new RateLimiter({ windowMs: 0, maxRequests: 1 })).toThrow();
    expect(() => new RateLimiter({ windowMs: -1, maxRequests: 1 })).toThrow();
  });

  it('throws on invalid maxRequests', () => {
    expect(() => new RateLimiter({ windowMs: 1000, maxRequests: 0 })).toThrow();
    expect(() => new RateLimiter({ windowMs: 1000, maxRequests: -1 })).toThrow();
  });
});

// ─── TokenBucket ────────────────────────────────────────────────────────────

describe('TokenBucket', () => {
  it('starts with full capacity', () => {
    const bucket = new TokenBucket({ capacity: 10, refillRate: 1 });
    expect(bucket.getTokens()).toBe(10);
  });

  it('consumes tokens successfully', () => {
    const bucket = new TokenBucket({ capacity: 10, refillRate: 1 });
    expect(bucket.tryConsume(3)).toBe(true);
    expect(bucket.getTokens()).toBeCloseTo(7, 0);
  });

  it('rejects when not enough tokens', () => {
    const bucket = new TokenBucket({ capacity: 5, refillRate: 1 });
    expect(bucket.tryConsume(5)).toBe(true);
    expect(bucket.tryConsume(1)).toBe(false);
  });

  it('refills tokens over time', async () => {
    const bucket = new TokenBucket({ capacity: 10, refillRate: 100 });
    expect(bucket.tryConsume(10)).toBe(true);
    expect(bucket.getTokens()).toBeCloseTo(0, 0);

    await new Promise((r) => setTimeout(r, 50));
    const tokens = bucket.getTokens();
    expect(tokens).toBeGreaterThan(0);
  });

  it('does not exceed capacity on refill', async () => {
    const bucket = new TokenBucket({ capacity: 5, refillRate: 1000 });
    await new Promise((r) => setTimeout(r, 30));
    expect(bucket.getTokens()).toBeLessThanOrEqual(5);
  });

  it('tryConsumeWithWait waits until tokens available', async () => {
    const bucket = new TokenBucket({ capacity: 1, refillRate: 10 });
    expect(bucket.tryConsume(1)).toBe(true);

    const start = Date.now();
    await bucket.tryConsumeWithWait(1);
    const elapsed = Date.now() - start;
    // Should have waited ~100ms for 1 token at 10/sec
    expect(elapsed).toBeGreaterThanOrEqual(50);
  });

  it('tryConsume defaults to 1 token', () => {
    const bucket = new TokenBucket({ capacity: 10, refillRate: 1 });
    expect(bucket.tryConsume()).toBe(true);
    expect(bucket.getTokens()).toBeCloseTo(9, 0);
  });

  it('refill can be called manually', () => {
    const bucket = new TokenBucket({ capacity: 10, refillRate: 1000 });
    expect(bucket.tryConsume(10)).toBe(true);
    // Manually advance — refill does nothing meaningful instantly
    bucket.refill();
    // But after some real time has passed, it would work
  });

  it('throws on invalid capacity', () => {
    expect(() => new TokenBucket({ capacity: 0, refillRate: 1 })).toThrow();
    expect(() => new TokenBucket({ capacity: -1, refillRate: 1 })).toThrow();
  });

  it('throws on invalid refillRate', () => {
    expect(() => new TokenBucket({ capacity: 10, refillRate: 0 })).toThrow();
    expect(() => new TokenBucket({ capacity: 10, refillRate: -1 })).toThrow();
  });
});

// ─── SlidingWindowLimiter ───────────────────────────────────────────────────

describe('SlidingWindowLimiter', () => {
  it('allows requests within the limit', () => {
    const limiter = new SlidingWindowLimiter({ windowMs: 1000, maxRequests: 3 });
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(true);
  });

  it('rejects requests over the limit', () => {
    const limiter = new SlidingWindowLimiter({ windowMs: 1000, maxRequests: 2 });
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(false);
  });

  it('uses true sliding window - old requests expire individually', async () => {
    const limiter = new SlidingWindowLimiter({ windowMs: 100, maxRequests: 2 });
    expect(limiter.tryAcquire()).toBe(true); // request at t=0

    await new Promise((r) => setTimeout(r, 60));
    expect(limiter.tryAcquire()).toBe(true); // request at t≈60ms

    // At t≈60ms, both requests are within the 100ms window, so 3rd should fail
    expect(limiter.tryAcquire()).toBe(false);

    // Wait until the first request (t=0) falls out of the window
    await new Promise((r) => setTimeout(r, 50));
    // Now only the request at t≈60ms is in the window, so one more is allowed
    expect(limiter.tryAcquire()).toBe(true);
  });

  it('isolates different keys', () => {
    const limiter = new SlidingWindowLimiter({ windowMs: 1000, maxRequests: 1 });
    expect(limiter.tryAcquire('a')).toBe(true);
    expect(limiter.tryAcquire('a')).toBe(false);
    expect(limiter.tryAcquire('b')).toBe(true);
  });

  it('resets a specific key', () => {
    const limiter = new SlidingWindowLimiter({ windowMs: 1000, maxRequests: 1 });
    limiter.tryAcquire('k');
    limiter.reset('k');
    expect(limiter.tryAcquire('k')).toBe(true);
  });

  it('resets all keys', () => {
    const limiter = new SlidingWindowLimiter({ windowMs: 1000, maxRequests: 1 });
    limiter.tryAcquire('a');
    limiter.tryAcquire('b');
    limiter.resetAll();
    expect(limiter.tryAcquire('a')).toBe(true);
    expect(limiter.tryAcquire('b')).toBe(true);
  });

  it('getRemaining returns correct count', () => {
    const limiter = new SlidingWindowLimiter({ windowMs: 1000, maxRequests: 5 });
    expect(limiter.getRemaining()).toBe(5);
    limiter.tryAcquire();
    expect(limiter.getRemaining()).toBe(4);
  });

  it('getRemaining returns maxRequests for unknown key', () => {
    const limiter = new SlidingWindowLimiter({ windowMs: 1000, maxRequests: 3 });
    expect(limiter.getRemaining('unknown')).toBe(3);
  });

  it('getResetTime returns 0 when no requests', () => {
    const limiter = new SlidingWindowLimiter({ windowMs: 1000, maxRequests: 3 });
    expect(limiter.getResetTime()).toBe(0);
  });

  it('getResetTime returns positive during active window', () => {
    const limiter = new SlidingWindowLimiter({ windowMs: 1000, maxRequests: 3 });
    limiter.tryAcquire();
    const resetTime = limiter.getResetTime();
    expect(resetTime).toBeGreaterThan(0);
    expect(resetTime).toBeLessThanOrEqual(1000);
  });

  it('throws on invalid options', () => {
    expect(() => new SlidingWindowLimiter({ windowMs: 0, maxRequests: 1 })).toThrow();
    expect(() => new SlidingWindowLimiter({ windowMs: 1000, maxRequests: -1 })).toThrow();
  });
});

// ─── createRateLimiter factory ──────────────────────────────────────────────

describe('createRateLimiter', () => {
  it('creates a RateLimiter instance', () => {
    const limiter = createRateLimiter({ windowMs: 1000, maxRequests: 5 });
    expect(limiter).toBeInstanceOf(RateLimiter);
  });

  it('returned limiter works correctly', () => {
    const limiter = createRateLimiter({ windowMs: 1000, maxRequests: 2 });
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(false);
  });
});

// ─── Type exports ───────────────────────────────────────────────────────────

describe('type exports', () => {
  it('RateLimiterOptions is usable', () => {
    const opts: RateLimiterOptions = { windowMs: 1000, maxRequests: 5 };
    const limiter = new RateLimiter(opts);
    expect(limiter.tryAcquire()).toBe(true);
  });

  it('TokenBucketOptions is usable', () => {
    const opts: TokenBucketOptions = { capacity: 10, refillRate: 5 };
    const bucket = new TokenBucket(opts);
    expect(bucket.tryConsume()).toBe(true);
  });

  it('RateLimiterStats is usable', () => {
    const stats: RateLimiterStats = { allowed: 10, rejected: 2, total: 12 };
    expect(stats.total).toBe(12);
  });
});

// ─── Edge cases ─────────────────────────────────────────────────────────────

describe('edge cases', () => {
  it('RateLimiter handles many keys', () => {
    const limiter = new RateLimiter({ windowMs: 1000, maxRequests: 1 });
    for (let i = 0; i < 100; i++) {
      expect(limiter.tryAcquire(`key-${i}`)).toBe(true);
    }
    for (let i = 0; i < 100; i++) {
      expect(limiter.tryAcquire(`key-${i}`)).toBe(false);
    }
  });

  it('SlidingWindowLimiter handles many keys', () => {
    const limiter = new SlidingWindowLimiter({ windowMs: 1000, maxRequests: 1 });
    for (let i = 0; i < 100; i++) {
      expect(limiter.tryAcquire(`key-${i}`)).toBe(true);
    }
    for (let i = 0; i < 100; i++) {
      expect(limiter.tryAcquire(`key-${i}`)).toBe(false);
    }
  });

  it('TokenBucket with capacity 1', () => {
    const bucket = new TokenBucket({ capacity: 1, refillRate: 1 });
    expect(bucket.tryConsume(1)).toBe(true);
    expect(bucket.tryConsume(1)).toBe(false);
  });

  it('TokenBucket tryConsume(0) succeeds', () => {
    const bucket = new TokenBucket({ capacity: 5, refillRate: 1 });
    expect(bucket.tryConsume(0)).toBe(true);
    expect(bucket.getTokens()).toBeCloseTo(5, 0);
  });

  it('RateLimiter maxRequests=1 works correctly', () => {
    const limiter = new RateLimiter({ windowMs: 50, maxRequests: 1 });
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(false);
  });

  it('SlidingWindowLimiter window expiry works', async () => {
    const limiter = new SlidingWindowLimiter({ windowMs: 50, maxRequests: 1 });
    expect(limiter.tryAcquire()).toBe(true);
    expect(limiter.tryAcquire()).toBe(false);

    await new Promise((r) => setTimeout(r, 60));
    expect(limiter.tryAcquire()).toBe(true);
  });

  it('RateLimiter reset on a non-existent key does not throw', () => {
    const limiter = new RateLimiter({ windowMs: 1000, maxRequests: 5 });
    expect(() => limiter.reset('nonexistent')).not.toThrow();
  });

  it('SlidingWindowLimiter reset on a non-existent key does not throw', () => {
    const limiter = new SlidingWindowLimiter({ windowMs: 1000, maxRequests: 5 });
    expect(() => limiter.reset('nonexistent')).not.toThrow();
  });
});
