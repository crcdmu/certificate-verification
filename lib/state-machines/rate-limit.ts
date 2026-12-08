import { isTransitionAllowed, type TransitionMap } from './core.ts';

export type RateLimitStatus =
  | 'untracked'
  | 'within_window'
  | 'window_expired'
  | 'blocked';

export interface MemoryRateLimitEntry {
  count: number;
  windowStart: number;
}

export interface MemoryRateLimitResult {
  status: Exclude<RateLimitStatus, 'untracked' | 'window_expired'>;
  allowed: boolean;
  entry: MemoryRateLimitEntry;
}

export const RATE_LIMIT_TRANSITIONS: TransitionMap<
  RateLimitStatus,
  'ATTEMPT'
> = {
  untracked: ['ATTEMPT'],
  window_expired: ['ATTEMPT'],
  within_window: ['ATTEMPT'],
  blocked: ['ATTEMPT'],
};

function classifyRateLimitEntry(
  entry: MemoryRateLimitEntry | undefined,
  nowMs: number,
  maxAttempts: number,
  windowMs: number
): RateLimitStatus {
  if (!entry) return 'untracked';
  if (nowMs - entry.windowStart > windowMs) return 'window_expired';
  if (entry.count >= maxAttempts) return 'blocked';
  return 'within_window';
}

/** Pure state transition for the in-memory login rate-limiter fallback. */
export function evaluateMemoryRateLimit(
  existing: MemoryRateLimitEntry | undefined,
  nowMs: number,
  maxAttempts: number,
  windowMs: number
): MemoryRateLimitResult {
  const currentStatus = classifyRateLimitEntry(existing, nowMs, maxAttempts, windowMs);
  if (!isTransitionAllowed(RATE_LIMIT_TRANSITIONS, currentStatus, 'ATTEMPT')) {
    return {
      status: 'blocked',
      allowed: false,
      entry: existing ?? { count: maxAttempts, windowStart: nowMs },
    };
  }

  switch (currentStatus) {
    case 'untracked':
    case 'window_expired':
      return {
        status: 'within_window',
        allowed: true,
        entry: { count: 1, windowStart: nowMs },
      };
    case 'within_window': {
      const nextCount = (existing?.count ?? 0) + 1;
      return {
        status: nextCount >= maxAttempts ? 'blocked' : 'within_window',
        allowed: true,
        entry: { count: nextCount, windowStart: existing?.windowStart ?? nowMs },
      };
    }
    case 'blocked':
      return {
        status: 'blocked',
        allowed: false,
        entry: existing!,
      };
  }
}
