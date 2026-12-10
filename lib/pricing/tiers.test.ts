import { describe, expect, it } from "vitest";
import {
  buildTierMatrix,
  defaultTier,
  findTier,
  monthsPaidFor,
  nearestTier,
  savingPercent,
  sessionOptions,
  type TierablePlan,
} from "./tiers";

function plan(slug: string, credits: number, perMonth: number | null, featured = false): TierablePlan {
  return { slug, session_credits: credits, included_sessions_per_month: perMonth, is_featured: featured };
}

const PLANS = [
  plan("private-4-monthly", 4, 4),
  plan("private-8-monthly", 8, 8),
  plan("private-4-quarterly", 12, 4),
  plan("private-8-quarterly", 24, 8, true),
  plan("pack-5", 5, null),
];

describe("monthsPaidFor", () => {
  it("divides sessions granted by sessions a month", () => {
    expect(monthsPaidFor(plan("a", 8, 8))).toBe(1);
    expect(monthsPaidFor(plan("a", 24, 8))).toBe(3);
  });

  it("is null for a plain pack or an uneven split", () => {
    expect(monthsPaidFor(plan("a", 5, null))).toBeNull();
    expect(monthsPaidFor(plan("a", 10, 4))).toBeNull();
    expect(monthsPaidFor(plan("a", 8, 0))).toBeNull();
    expect(monthsPaidFor(plan("a", 0, 4))).toBeNull();
  });
});

describe("buildTierMatrix", () => {
  const matrix = buildTierMatrix(PLANS);

  it("splits selector options from plain packs", () => {
    expect(matrix.tiers.map((t) => t.plan.slug)).toEqual([
      "private-4-monthly",
      "private-8-monthly",
      "private-4-quarterly",
      "private-8-quarterly",
    ]);
    expect(matrix.others.map((p) => p.slug)).toEqual(["pack-5"]);
    expect(matrix.monthOptions).toEqual([1, 3]);
  });

  it("keeps a duplicate position buyable as a plain pack", () => {
    const m = buildTierMatrix([plan("first", 8, 8), plan("second", 8, 8)]);
    expect(m.tiers.map((t) => t.plan.slug)).toEqual(["first"]);
    expect(m.others.map((p) => p.slug)).toEqual(["second"]);
  });

  it("lists the session counts of one billing length in order", () => {
    expect(sessionOptions(matrix.tiers, 3)).toEqual([4, 8]);
    expect(sessionOptions(matrix.tiers, 6)).toEqual([]);
  });

  it("finds an exact option", () => {
    expect(findTier(matrix.tiers, 8, 3)?.plan.slug).toBe("private-8-quarterly");
    expect(findTier(matrix.tiers, 12, 3)).toBeNull();
  });
});

describe("defaultTier", () => {
  it("opens on the featured option", () => {
    expect(defaultTier(buildTierMatrix(PLANS).tiers)?.plan.slug).toBe("private-8-quarterly");
  });

  it("falls back to the smallest one-month option", () => {
    const tiers = buildTierMatrix([plan("q", 24, 8), plan("m8", 8, 8), plan("m4", 4, 4)]).tiers;
    expect(defaultTier(tiers)?.plan.slug).toBe("m4");
    expect(defaultTier([])).toBeNull();
  });
});

describe("nearestTier", () => {
  const tiers = buildTierMatrix([plan("m4", 4, 4), plan("m12", 12, 12), plan("q8", 24, 8)]).tiers;

  it("keeps the same count when the other length has it", () => {
    expect(nearestTier(tiers, 12, 1)?.plan.slug).toBe("m12");
  });

  it("moves to the closest count otherwise", () => {
    expect(nearestTier(tiers, 12, 3)?.plan.slug).toBe("q8");
    expect(nearestTier(tiers, 8, 6)).toBeNull();
  });
});

describe("savingPercent", () => {
  it("compares the per-month cost with the one-month price", () => {
    // 3 months for 295 against 104 a month: 98.33 a month, 5% less.
    expect(savingPercent(29500, 3, 10400)).toBe(5);
  });

  it("is null without a saving or a comparison", () => {
    expect(savingPercent(10400, 1, 10400)).toBeNull();
    expect(savingPercent(31200, 3, 10400)).toBeNull();
    expect(savingPercent(40000, 3, 10400)).toBeNull();
    expect(savingPercent(29500, 3, null)).toBeNull();
  });
});
