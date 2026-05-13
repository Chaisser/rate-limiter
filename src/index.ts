// ─── Rate Limiter (Fixed Window) ────────────────────────────────────────────

export interface RateLimiterOptions {
  /** Duration of the rate limit window in milliseconds */
  windowMs: number;
  /** Maximum number of requests allowed per window */
  maxRequests: number;
}

interface WindowState {
  count: number;
  windowStart: number;
}

export class RateLimiter {
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly store: Map<string, WindowState> = new Map();

  constructor(options: RateLimiterOptions) {
    if (options.windowMs <= 0) {
      throw new Error('windowMs must be a positive number');
    }
    if (options.maxRequests <= 0) {
      throw new Error('maxRequests must be a positive number');
    }
    this.windowMs = options.windowMs;
    this.maxRequests = options.maxRequests;
  }

  /**
   * Attempt to acquire a request slot.
   * Returns true if the request is allowed, false if rate limit exceeded.
   */
  tryAcquire(key: string = 'default'): boolean {
    const now = Date.now();
    let state = this.store.get(key);

    if (!state || now - state.windowStart >= this.windowMs) {
      state = { count: 0, windowStart: now };
      this.store.set(key, state);
    }

    if (state.count < this.maxRequests) {
      state.count++;
      return true;
    }

    return false;
  }

  /** Get the number of remaining requests in the current window */
  getRemaining(key: string = 'default'): number {
    const now = Date.now();
    const state = this.store.get(key);

    if (!state || now - state.windowStart >= this.windowMs) {
      return this.maxRequests;
    }

    return Math.max(0, this.maxRequests - state.count);
  }

  /** Get milliseconds until the current window resets */
  getResetTime(key: string = 'default'): number {
    const now = Date.now();
    const state = this.store.get(key);

    if (!state || now - state.windowStart >= this.windowMs) {
      return 0;
    }

    return Math.max(0, this.windowMs - (now - state.windowStart));
  }

  /** Reset the rate limit for a specific key */
  reset(key: string = 'default'): void {
    this.store.delete(key);
  }

  /** Reset all keys */
  resetAll(): void {
    this.store.clear();
  }
}

// ─── Token Bucket ───────────────────────────────────────────────────────────

export interface TokenBucketOptions {
  /** Maximum number of tokens the bucket can hold */
  capacity: number;
  /** Number of tokens refilled per second */
  refillRate: number;
}

export class TokenBucket {
  private readonly capacity: number;
  private readonly refillRate: number;
  private tokens: number;
  private lastRefill: number;

  constructor(options: TokenBucketOptions) {
    if (options.capacity <= 0) {
      throw new Error('capacity must be a positive number');
    }
    if (options.refillRate <= 0) {
      throw new Error('refillRate must be a positive number');
    }
    this.capacity = options.capacity;
    this.refillRate = options.refillRate;
    this.tokens = options.capacity;
    this.lastRefill = Date.now();
  }

  /** Manually refill tokens based on elapsed time */
  refill(): void {
    const now = Date.now();
    const elapsed = (now - this.lastRefill) / 1000;
    this.tokens = Math.min(this.capacity, this.tokens + elapsed * this.refillRate);
    this.lastRefill = now;
  }

  /**
   * Attempt to consume tokens.
   * Returns true if tokens were consumed, false if not enough tokens available.
   */
  tryConsume(tokens: number = 1): boolean {
    this.refill();
    if (this.tokens >= tokens) {
      this.tokens -= tokens;
      return true;
    }
    return false;
  }

  /**
   * Wait until enough tokens are available, then consume them.
   */
  async tryConsumeWithWait(tokens: number = 1): Promise<void> {
    while (true) {
      this.refill();
      if (this.tokens >= tokens) {
        this.tokens -= tokens;
        return;
      }

      const deficit = tokens - this.tokens;
      const waitMs = (deficit / this.refillRate) * 1000;
      await new Promise((resolve) => setTimeout(resolve, Math.ceil(waitMs)));
    }
  }

  /** Get the current number of available tokens */
  getTokens(): number {
    this.refill();
    return this.tokens;
  }
}

// ─── Sliding Window Rate Limiter ────────────────────────────────────────────

export class SlidingWindowLimiter {
  private readonly windowMs: number;
  private readonly maxRequests: number;
  private readonly store: Map<string, number[]> = new Map();

  constructor(options: RateLimiterOptions) {
    if (options.windowMs <= 0) {
      throw new Error('windowMs must be a positive number');
    }
    if (options.maxRequests <= 0) {
      throw new Error('maxRequests must be a positive number');
    }
    this.windowMs = options.windowMs;
    this.maxRequests = options.maxRequests;
  }

  /** Remove expired timestamps from the window */
  private prune(timestamps: number[], now: number): number[] {
    const cutoff = now - this.windowMs;
    return timestamps.filter((ts) => ts > cutoff);
  }

  /**
   * Attempt to acquire a request slot using a true sliding window.
   * Returns true if allowed, false if rate limit exceeded.
   */
  tryAcquire(key: string = 'default'): boolean {
    const now = Date.now();
    let timestamps = this.store.get(key) ?? [];
    timestamps = this.prune(timestamps, now);

    if (timestamps.length < this.maxRequests) {
      timestamps.push(now);
      this.store.set(key, timestamps);
      return true;
    }

    this.store.set(key, timestamps);
    return false;
  }

  /** Get remaining requests in the current sliding window */
  getRemaining(key: string = 'default'): number {
    const now = Date.now();
    let timestamps = this.store.get(key) ?? [];
    timestamps = this.prune(timestamps, now);

    return Math.max(0, this.maxRequests - timestamps.length);
  }

  /** Get milliseconds until the oldest request in the window expires */
  getResetTime(key: string = 'default'): number {
    const now = Date.now();
    const timestamps = this.store.get(key);

    if (!timestamps || timestamps.length === 0) {
      return 0;
    }

    const pruned = this.prune(timestamps, now);
    if (pruned.length === 0) {
      return 0;
    }

    const oldest = pruned[0];
    const resetAt = oldest + this.windowMs;
    return Math.max(0, resetAt - now);
  }

  /** Reset the rate limit for a specific key */
  reset(key: string = 'default'): void {
    this.store.delete(key);
  }

  /** Reset all keys */
  resetAll(): void {
    this.store.clear();
  }
}

// ─── Stats ──────────────────────────────────────────────────────────────────

export interface RateLimiterStats {
  /** Number of allowed requests */
  allowed: number;
  /** Number of rejected requests */
  rejected: number;
  /** Total number of requests */
  total: number;
}

// ─── Factory ────────────────────────────────────────────────────────────────

/** Create a new RateLimiter instance */
export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  return new RateLimiter(options);
}
