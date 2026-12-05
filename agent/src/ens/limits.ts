// Gas guard for live ENS registrations paid by the agent key (~$0.75/name on mainnet).
// In-memory, per instance: a serverless cold start resets it. Follow-up: a shared store (KV/Redis).

const DAY_MS = 86_400_000;
const day = (now: number) => Math.floor(now / DAY_MS); // UTC day number

export type LimitHit = 'owner' | 'global';

export class RegistrationLimiter {
  private owners = new Map<string, number>(); // owner (lowercase) → UTC day of their last registration
  private global = { day: -1, count: 0 };

  constructor(readonly maxPerDay = 10) {}

  /** Reserves a slot for `owner` today, or returns which limit is hit. Call `release` on failure. */
  reserve(owner: string, now = Date.now()): LimitHit | null {
    const d = day(now);
    if (this.global.day !== d) this.global = { day: d, count: 0 };
    const key = owner.toLowerCase();
    if (this.owners.get(key) === d) return 'owner';
    if (this.global.count >= this.maxPerDay) return 'global';
    this.owners.set(key, d);
    this.global.count++;
    return null;
  }

  release(owner: string, now = Date.now()): void {
    const d = day(now);
    const key = owner.toLowerCase();
    if (this.owners.get(key) === d) this.owners.delete(key);
    if (this.global.day === d && this.global.count > 0) this.global.count--;
  }
}

/** A daily cap from env: `ENS_MAX_REGISTRATIONS_PER_DAY` (default 10) unless another var is named. */
export function maxPerDay(
  env: Record<string, string | undefined>,
  name = 'ENS_MAX_REGISTRATIONS_PER_DAY',
  fallback = 10,
): number {
  const raw = env[name]?.trim();
  const n = Number(raw);
  return raw && Number.isInteger(n) && n >= 0 ? n : fallback;
}
