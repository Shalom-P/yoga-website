/**
 * The pricing selector ("8 private sessions a month, pay for 1 or 3 months") is
 * a VIEW over ordinary one-time packs, not a new billing model. Each option is
 * a `plans` row an admin edits in /admin/plans:
 *
 *   included_sessions_per_month  the number on the stepper
 *   session_credits              sessions the one payment grants
 *   months paid for              session_credits / included_sessions_per_month
 *
 * A plan with no sessions-per-month (or one that doesn't divide evenly) is not
 * part of the selector and renders as a plain pack card instead, so a legacy or
 * one-off pack an admin switches on still shows up and can still be bought.
 *
 * Pure and dependency-free: imported by client components and unit tests.
 */
export type TierablePlan = {
  slug: string;
  session_credits: number;
  included_sessions_per_month: number | null;
  is_featured: boolean;
};

/** Whole months a plan pays for, or null when it is not a selector option. */
export function monthsPaidFor(plan: TierablePlan): number | null {
  const perMonth = plan.included_sessions_per_month;
  if (!perMonth || perMonth < 1 || plan.session_credits < 1) return null;
  const months = plan.session_credits / perMonth;
  return Number.isInteger(months) ? months : null;
}

export type Tier<P extends TierablePlan> = { plan: P; perMonth: number; months: number };

export type TierMatrix<P extends TierablePlan> = {
  /** Selector options, in the order the plans were given. */
  tiers: Tier<P>[];
  /** Plans that are not selector options; shown as plain pack cards. */
  others: P[];
  /** Distinct billing lengths on offer, ascending (e.g. [1, 3]). */
  monthOptions: number[];
};

export function buildTierMatrix<P extends TierablePlan>(plans: P[]): TierMatrix<P> {
  const tiers: Tier<P>[] = [];
  const others: P[] = [];
  // First plan wins a (perMonth, months) clash, so two plans can never fight
  // over one stepper position; the loser stays buyable as a plain card.
  const taken = new Set<string>();
  for (const plan of plans) {
    const months = monthsPaidFor(plan);
    const perMonth = plan.included_sessions_per_month;
    const key = `${perMonth}x${months}`;
    if (months === null || !perMonth || taken.has(key)) {
      others.push(plan);
      continue;
    }
    taken.add(key);
    tiers.push({ plan, perMonth, months });
  }
  const monthOptions = [...new Set(tiers.map((t) => t.months))].sort((a, b) => a - b);
  return { tiers, others, monthOptions };
}

/** Sessions-per-month choices available for one billing length, ascending. */
export function sessionOptions<P extends TierablePlan>(tiers: Tier<P>[], months: number): number[] {
  return tiers
    .filter((t) => t.months === months)
    .map((t) => t.perMonth)
    .sort((a, b) => a - b);
}

export function findTier<P extends TierablePlan>(
  tiers: Tier<P>[],
  perMonth: number,
  months: number,
): Tier<P> | null {
  return tiers.find((t) => t.perMonth === perMonth && t.months === months) ?? null;
}

/**
 * Where the selector opens: the featured option if an admin marked one, else
 * the smallest option of the shortest billing length.
 */
export function defaultTier<P extends TierablePlan>(tiers: Tier<P>[]): Tier<P> | null {
  if (tiers.length === 0) return null;
  const featured = tiers.find((t) => t.plan.is_featured);
  if (featured) return featured;
  return [...tiers].sort((a, b) => a.months - b.months || a.perMonth - b.perMonth)[0];
}

/**
 * The option to show after switching billing length: the same sessions a month
 * when that length offers it, otherwise the closest count it does offer.
 */
export function nearestTier<P extends TierablePlan>(
  tiers: Tier<P>[],
  perMonth: number,
  months: number,
): Tier<P> | null {
  const candidates = tiers.filter((t) => t.months === months);
  if (candidates.length === 0) return null;
  return candidates.reduce((best, t) =>
    Math.abs(t.perMonth - perMonth) < Math.abs(best.perMonth - perMonth) ? t : best,
  );
}

/**
 * Whole-percent saving of paying `amount` for `months` months against paying
 * the one-month price each month. Null when there is nothing to compare with
 * or no saving, so the UI never prints "Save 0%" or a negative.
 */
export function savingPercent(amount: number, months: number, oneMonthAmount: number | null): number | null {
  if (months <= 1 || !oneMonthAmount || oneMonthAmount <= 0) return null;
  const pct = Math.round((1 - amount / months / oneMonthAmount) * 100);
  return pct > 0 ? pct : null;
}
