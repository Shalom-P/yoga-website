"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { motion } from "motion/react";
import { Check, X, Loader2, Tag, AlertCircle, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import { formatMoney } from "@/lib/i18n/money";
import { currencyForTimezone, DEFAULT_CURRENCY, type Currency } from "@/lib/geo/region";
import { detectBrowserTimezone } from "@/lib/timezone";
import { useHasMounted } from "@/components/dashboard/local-time";
import { track } from "@/lib/analytics/events";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { startCheckout, type BankTransferIntent } from "@/components/shared/checkout";
import { BankTransferDialog } from "@/components/shared/BankTransferDialog";
import { toast } from "sonner";
import type { PlanWithFeatures } from "@/lib/data/landing";
import { promoCodeForCheckout, type PromoPreviewResult } from "@/lib/billing/promoPreview";
import {
  buildTierMatrix,
  defaultTier,
  findTier,
  nearestTier,
  savingPercent,
  sessionOptions,
} from "@/lib/pricing/tiers";

function payForLabel(months: number): string {
  return months === 1 ? "Pay for 1 month" : `Pay for ${months} months`;
}

/**
 * Wait for a pause in typing before asking the server to price a code. Every
 * non-empty value is checked, however short: an unchecked value would still be
 * forwarded to checkout (promoCodeForCheckout can only withhold what it has a
 * verdict on), and checkout rejects an unknown code by refusing the sale.
 */
const PROMO_DEBOUNCE_MS = 450;

/** What we know about one specific code. */
type PromoOutcome =
  /** The server priced it (or rejected it outright); `result` says which. */
  | { kind: "answered"; result: PromoPreviewResult }
  /** Not signed in, so the code can't be checked yet. Not a failure. */
  | { kind: "signed_out" }
  | { kind: "failed" };

type PricingTeaserProps = {
  plans: PlanWithFeatures[];
  /** Landing needs the section header; /pricing has its own PageHeader above. */
  showHeader?: boolean;
  /** Paint the section as a pale eucalyptus band (the home page). */
  band?: boolean;
  /**
   * Replaces the default header. The dashboard passes a quieter one after a
   * booking, where the marketing-sized heading would out-shout the confirmation.
   */
  header?: React.ReactNode;
};

export function PricingTeaser({ plans, showHeader = true, header, band = false }: PricingTeaserProps) {
  const router = useRouter();
  const [pending, setPending] = useState<string | null>(null);
  const [promo, setPromo] = useState("");
  const [bankIntent, setBankIntent] = useState<BankTransferIntent | null>(null);
  // Live promo pricing. The outcome is stored against the exact code it answers,
  // so everything the UI needs is DERIVED below rather than reset field by field
  // on every keystroke: a result for a stale code simply stops matching. It also
  // means backspacing to a code we already priced re-shows it with no round trip.
  const [outcome, setOutcome] = useState<{ code: string; result: PromoOutcome } | null>(null);
  const trimmedPromo = promo.trim();
  const promoActive = trimmedPromo.length > 0;
  const settled = promoActive && outcome?.code === trimmedPromo ? outcome.result : null;
  const checkingPromo = promoActive && settled === null;
  // Null whenever we can't say (checking, failed, signed out), which is exactly
  // what promoCodeForCheckout treats as "let the server decide".
  const previewResult = settled?.kind === "answered" ? settled.result : null;
  const preview = previewResult?.ok ? previewResult : null;
  const promoError =
    previewResult && !previewResult.ok
      ? previewResult.message
      : settled?.kind === "failed"
        ? "Couldn't check that code. Please try again."
        : null;
  const promoNeedsSignIn = settled?.kind === "signed_out";
  // The charged currency is resolved server-side (GeoIP-first). Ask the server
  // what it would charge rather than guessing, so the price on the card is the
  // price taken at checkout; a browser-timezone guess disagrees whenever the
  // device clock does not match where the device is. Until that answer lands we
  // show the timezone guess, which is right for most visitors and avoids a
  // flash of the wrong currency. Computed during render after mount so SSR and
  // the first client render both use the default (INR), no hydration mismatch.
  const mounted = useHasMounted();
  const [serverCurrency, setServerCurrency] = useState<Currency | null>(null);
  const guessedCurrency: Currency = mounted
    ? currencyForTimezone(detectBrowserTimezone()) ?? DEFAULT_CURRENCY
    : DEFAULT_CURRENCY;
  const currency: Currency = serverCurrency ?? guessedCurrency;

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const res = await fetch(
          `/api/region?tz=${encodeURIComponent(detectBrowserTimezone())}`,
          { signal: controller.signal },
        );
        if (!res.ok) return;
        const data = (await res.json()) as { currency?: Currency };
        if (data?.currency) setServerCurrency(data.currency);
      } catch {
        // Offline or aborted: the timezone guess already on screen stands.
      }
    })();
    return () => controller.abort();
  }, []);

  // Price the typed code across every pack, debounced, so the customer sees what
  // they'd pay before committing to checkout. Read-only server-side: previewing
  // reserves nothing, so an idle input can't burn the code's usage allowance.
  useEffect(() => {
    // Nothing typed: render already derives the cleared state.
    if (!trimmedPromo) return;

    let cancelled = false;
    const controller = new AbortController();

    const timer = setTimeout(async () => {
      let result: PromoOutcome;
      try {
        const res = await fetch("/api/promo/preview", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ code: trimmedPromo, clientTimezone: detectBrowserTimezone() }),
          signal: controller.signal,
        });
        if (res.status === 401) {
          // The code still survives the login redirect from the CTA, so being
          // signed out is guidance, not a failure.
          result = { kind: "signed_out" };
        } else {
          const data = (await res.json().catch(() => null)) as PromoPreviewResult | null;
          result =
            !res.ok || !data || typeof data.ok !== "boolean"
              ? { kind: "failed" }
              : { kind: "answered", result: data };
        }
      } catch {
        // An abort lands here too, and `cancelled` keeps it from overwriting the
        // outcome the newer request is about to record.
        result = { kind: "failed" };
      }
      if (!cancelled) setOutcome({ code: trimmedPromo, result });
    }, PROMO_DEBOUNCE_MS);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmedPromo]);

  // Pick a plan's price in the active currency. `price_base_cents` is an INR
  // figure, so it is only ever a fallback for INR: using it for another currency
  // would print the rupee number under a foreign symbol.
  function amountIn(p: PlanWithFeatures, c: Currency): number | null {
    const row = p.prices.find((pp) => pp.currency === c)?.amount_cents;
    return row ?? (c === DEFAULT_CURRENCY ? p.price_base_cents : null);
  }

  // Show a currency only when every pack is priced in it, mirroring the server's
  // pricedCurrencies() rule. A grid that quotes some packs in GBP and the rest in
  // rupees is worse than one entirely in rupees. In practice the server has
  // already applied this, so this is a belt-and-braces against a stale payload.
  const gridCurrency: Currency = plans.every((p) => amountIn(p, currency) !== null)
    ? currency
    : DEFAULT_CURRENCY;

  function planAmount(p: PlanWithFeatures): number {
    return amountIn(p, gridCurrency) ?? p.price_base_cents;
  }

  // Once a preview lands, trust its currency over the local guess: it came from
  // the same GeoIP-first resolution that will decide what the customer is charged.
  const displayCurrency: Currency = preview?.currency ?? gridCurrency;

  // The selector: "N private sessions a month, paid for 1 or 3 months". Each
  // position is an ordinary one-time pack (see lib/pricing/tiers.ts); plans that
  // are not part of it fall through to the plain pack cards below.
  const matrix = useMemo(() => buildTierMatrix(plans), [plans]);
  const openingTier = defaultTier(matrix.tiers);
  const [choice, setChoice] = useState<{ perMonth: number; months: number } | null>(null);
  // Derived, so a choice that stops existing after a revalidation (an admin hid
  // the plan) falls back to the opening option instead of an empty card.
  const selected =
    (choice && findTier(matrix.tiers, choice.perMonth, choice.months)) ?? openingTier;
  const stepOptions = selected ? sessionOptions(matrix.tiers, selected.months) : [];
  const stepIndex = selected ? stepOptions.indexOf(selected.perMonth) : -1;

  function stepSessions(direction: 1 | -1) {
    const next = stepOptions[stepIndex + direction];
    if (selected && next !== undefined) setChoice({ perMonth: next, months: selected.months });
  }

  function switchMonths(months: number) {
    if (!selected) return;
    const next = nearestTier(matrix.tiers, selected.perMonth, months);
    if (next) setChoice({ perMonth: next.perMonth, months: next.months });
  }

  /** "Save 5%" for a longer billing length, at the session count it would show. */
  function savingFor(months: number): number | null {
    if (!selected) return null;
    const tier = nearestTier(matrix.tiers, selected.perMonth, months);
    const oneMonth = tier ? findTier(matrix.tiers, tier.perMonth, 1) : null;
    if (!tier || !oneMonth) return null;
    return savingPercent(planAmount(tier.plan), months, planAmount(oneMonth.plan));
  }

  // Server-priced line for the selected option, if a code is currently applied.
  const selectedLine = selected
    ? (preview?.plans.find((pp) => pp.slug === selected.plan.slug) ?? null)
    : null;
  const selectedList = selected
    ? (selectedLine?.originalAmountCents ?? planAmount(selected.plan))
    : 0;
  const selectedDiscount = selectedLine?.eligible ? selectedLine : null;
  const selectedTotal = selectedDiscount?.finalAmountCents ?? selectedList;


  async function startBuy(planSlug: string) {
    setPending(planSlug);
    track("paid_plan_clicked", { plan_slug: planSlug, position: "pricing_teaser" });
    const supabase = createSupabaseBrowserClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    // Only forward a code the preview hasn't already ruled out for THIS pack.
    // Checkout has no "partially applies" path: it would reject the whole
    // reservation and refuse to sell a pack whose card is showing a valid price.
    const promoCode = promoCodeForCheckout(promo, planSlug, previewResult);
    // Logged out: send to login, then auto-resume checkout on /dashboard/plan.
    if (!user) {
      const promoQs = promoCode ? `&promo=${encodeURIComponent(promoCode)}` : "";
      const next = `/dashboard/plan?planSlug=${encodeURIComponent(planSlug)}${promoQs}`;
      router.push(`/login?next=${encodeURIComponent(next)}`);
      return;
    }
    await startCheckout({
      planSlug,
      keyId: process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID ?? "",
      promoCode,
      prefill: { email: user.email ?? undefined },
      onDiscountApplied: (d) =>
        toast.success(`Promo ${d.code} applied: ${formatMoney(d.amountCents, d.currency)} off.`),
      onPaid: () => {
        toast.success("Payment successful!");
        router.push("/dashboard/plan?purchased=1");
        router.refresh();
      },
      onBankTransfer: (intent) => {
        setBankIntent(intent);
        setPending(null);
      },
      onError: (message) => {
        toast.error(message);
        setPending(null);
      },
      onDismiss: () => {
        setPending(null);
        toast.info("Payment cancelled.");
      },
    });
  }

  return (
    <section
      id="pricing"
      className={band ? "myc-sec-eucalyptus px-6 py-[110px]" : "px-6 pb-[110px] pt-[60px]"}
    >
      <div className="mx-auto max-w-[1200px]">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.5 }}
          className="text-center mb-10"
        >
          {header ??
            (showHeader && (
              <>
                <div className="mb-4 text-[13px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                  Private sessions
                </div>
                <h2 className="mx-auto max-w-2xl text-[clamp(2.2rem,4.6vw,3.8rem)] font-medium leading-[1.06] tracking-[-0.015em] text-balance">
                  Choose your pace. No lock-ins.
                </h2>
                <p className="mx-auto mt-4 max-w-[32rem] text-[17px] text-muted-foreground">
                  Pick how many 1:1 sessions you want each month and pay once, for one month
                  or three. No subscription, and your sessions never expire.
                </p>
              </>
            ))}

          <div className="mx-auto mt-6 flex max-w-xs flex-col items-center">
            <label htmlFor="promo-code" className="sr-only">
              Promo code
            </label>
            <Input
              id="promo-code"
              value={promo}
              onChange={(e) => setPromo(e.target.value.toUpperCase())}
              placeholder="Promo code (optional)"
              autoComplete="off"
              autoCapitalize="characters"
              spellCheck={false}
              aria-describedby="promo-status"
              aria-invalid={promoError !== null}
              className={cn(
                "text-center font-mono uppercase tracking-wide",
                preview && "border-primary/60 ring-1 ring-primary/30",
                promoError && "border-destructive/60",
              )}
            />
            <p
              id="promo-status"
              aria-live="polite"
              className={cn(
                "mt-1.5 flex items-center justify-center gap-1.5 text-xs",
                preview ? "font-medium text-primary" : "text-muted-foreground",
                promoError && "text-destructive",
              )}
            >
              {checkingPromo ? (
                <>
                  <Loader2 className="size-3 animate-spin" />
                  Checking your code…
                </>
              ) : preview ? (
                <>
                  <Check className="size-3.5" />
                  {preview.code} applied. New prices shown below.
                </>
              ) : promoError ? (
                <>
                  <AlertCircle className="size-3.5 shrink-0" />
                  {promoError}
                </>
              ) : promoNeedsSignIn ? (
                <>Sign in to apply this code. We&apos;ll keep it for checkout.</>
              ) : (
                <>Have a code? Enter it before you buy.</>
              )}
            </p>
          </div>
        </motion.div>

        {selected && (
          <div className="mx-auto max-w-[560px]">
            {matrix.monthOptions.length > 1 && (
              <div
                role="radiogroup"
                aria-label="How many months to pay for"
                className="mx-auto mb-6 grid w-full auto-cols-fr grid-flow-col gap-1 rounded-full border border-border bg-card p-1 sm:w-fit"
              >
                {matrix.monthOptions.map((m) => {
                  const active = m === selected.months;
                  const saving = savingFor(m);
                  return (
                    <button
                      key={m}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => switchMonths(m)}
                      className={cn(
                        "flex flex-col items-center justify-center gap-1 rounded-full px-3 py-2.5 text-sm font-medium transition-colors sm:flex-row sm:gap-2 sm:px-4",
                        active
                          ? "bg-accent text-accent-foreground"
                          : "text-muted-foreground hover:text-foreground",
                      )}
                    >
                      {payForLabel(m)}
                      {saving !== null && (
                        <span
                          className={cn(
                            "rounded-full px-1.5 py-0.5 text-[11px] font-semibold",
                            active ? "bg-accent-foreground/15" : "bg-accent/15 text-accent",
                          )}
                        >
                          Save {saving}%
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            <div className="myc-glass px-6 py-9 text-center sm:px-[38px]">
              <div className="flex items-center justify-center gap-4">
                <button
                  type="button"
                  aria-label="Fewer sessions a month"
                  disabled={stepIndex <= 0}
                  onClick={() => stepSessions(-1)}
                  className="flex size-10 shrink-0 items-center justify-center rounded-full border border-border bg-[var(--myc-mint)] text-foreground transition-colors hover:bg-[var(--myc-sky)] disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <Minus className="size-4" />
                </button>
                <h3
                  aria-live="polite"
                  className="min-w-[11ch] font-[family-name:var(--font-heading)] text-[clamp(1.6rem,5.4vw,2.1rem)] font-semibold leading-[1.1]"
                >
                  {selected.perMonth} Private Sessions
                </h3>
                <button
                  type="button"
                  aria-label="More sessions a month"
                  disabled={stepIndex === -1 || stepIndex >= stepOptions.length - 1}
                  onClick={() => stepSessions(1)}
                  className="flex size-10 shrink-0 items-center justify-center rounded-full border border-border bg-[var(--myc-mint)] text-foreground transition-colors hover:bg-[var(--myc-sky)] disabled:cursor-not-allowed disabled:opacity-35"
                >
                  <Plus className="size-4" />
                </button>
              </div>
              <div className="mt-1.5 text-[15px] text-muted-foreground">a month</div>

              <div className="mt-7 flex flex-wrap items-baseline justify-center gap-x-2.5 gap-y-1">
                <div
                  className={cn(
                    "font-[family-name:var(--font-heading)] text-[64px] font-medium leading-none tracking-[-0.02em]",
                    selectedDiscount && "text-accent",
                  )}
                >
                  {selectedDiscount && <span className="sr-only">New price </span>}
                  {formatMoney(Math.round(selectedTotal / selected.months), displayCurrency)}
                </div>
                <div className="text-lg text-muted-foreground">/mo</div>
                {selectedDiscount && (
                  <div className="text-lg text-muted-foreground line-through">
                    <span className="sr-only">was </span>
                    {formatMoney(Math.round(selectedList / selected.months), displayCurrency)}
                  </div>
                )}
              </div>
              {selectedDiscount && (
                <div className="mt-2.5 inline-flex items-center gap-1.5 bg-accent/15 px-2.5 py-1 text-xs font-medium text-accent">
                  <Tag className="size-3" />
                  You save {formatMoney(selectedDiscount.discountAmountCents, displayCurrency)}
                </div>
              )}

              <p className="mt-4 text-[15px]">
                One payment of{" "}
                <span className="font-semibold">{formatMoney(selectedTotal, displayCurrency)}</span>{" "}
                for {selected.plan.session_credits} sessions
                {selected.months > 1 && `, ${selected.months} months of practice`}.
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {formatMoney(
                  Math.round(selectedTotal / selected.plan.session_credits),
                  displayCurrency,
                )}{" "}
                per 60-minute session
              </p>
              {selectedLine && !selectedLine.eligible && (
                <p className="mt-2 text-xs text-muted-foreground">
                  {selectedLine.reason === "amount_below_minimum"
                    ? `${preview?.code} can't be applied to this choice.`
                    : `${preview?.code} doesn't apply to this choice.`}{" "}
                  Full price applies.
                </p>
              )}

              <Button
                size="lg"
                variant="ghost"
                className="mt-7 h-auto w-full bg-accent py-4 text-[15px] font-semibold text-accent-foreground hover:bg-[var(--myc-accent-hover)] hover:text-accent-foreground"
                disabled={pending !== null}
                onClick={() => startBuy(selected.plan.slug)}
              >
                {pending === selected.plan.slug ? (
                  <>
                    <Loader2 className="mr-1 size-4 animate-spin" />
                    Starting checkout…
                  </>
                ) : (
                  `Buy ${selected.plan.session_credits} sessions for ${formatMoney(selectedTotal, displayCurrency)}`
                )}
              </Button>
              <p className="mt-3 text-xs text-muted-foreground">
                One-time payment. Nothing renews, and the monthly pace is yours to set.
              </p>

              {(selected.plan.features?.length ?? 0) > 0 && (
                <ul className="mt-7 flex flex-col gap-[11px] border-t border-foreground/10 pt-6 text-left">
                  {selected.plan.features.map((f) => (
                    <li key={f.id} className="flex gap-2.5 text-[15px]">
                      {f.is_included ? (
                        <Check className="mt-0.5 size-4 shrink-0 text-accent" />
                      ) : (
                        <X className="mt-0.5 size-4 shrink-0 text-muted-foreground/60" />
                      )}
                      <span className={cn(!f.is_included && "text-muted-foreground/70 line-through")}>
                        {f.feature_text}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        )}

        {matrix.others.length > 0 && (
        <motion.div
          initial="hidden"
          whileInView="show"
          viewport={{ once: true, amount: 0.15 }}
          variants={{ hidden: {}, show: { transition: { staggerChildren: 0.1 } } }}
          className={cn(
            "mx-auto grid max-w-[1080px] items-stretch gap-5 [grid-template-columns:repeat(auto-fit,minmax(280px,1fr))]",
            selected && "mt-12",
          )}
        >
          {matrix.others.map((p) => {
            // Server-priced line for this pack, if a code is currently applied.
            const line = preview?.plans.find((pp) => pp.slug === p.slug) ?? null;
            const listPrice = line?.originalAmountCents ?? planAmount(p);
            const discounted = line?.eligible ? line : null;

            return (
              <motion.div
                key={p.id}
                variants={{
                  hidden: { opacity: 0, y: 24 },
                  show: { opacity: 1, y: 0, transition: { duration: 0.5 } },
                }}
                className={cn(
                  "myc-glass relative flex flex-col px-[30px] py-[34px] transition-transform duration-500 ease-[cubic-bezier(.2,.7,.2,1)] hover:-translate-y-1.5",
                  p.is_featured &&
                    "border-accent/60 shadow-[0_40px_100px_-40px_color-mix(in_srgb,var(--accent)_40%,transparent)]",
                )}
              >
                {p.is_featured && (
                  <Badge className="absolute -top-[13px] left-1/2 -translate-x-1/2 whitespace-nowrap rounded-none px-3.5 py-[5px] text-xs font-semibold tracking-[0.04em] bg-accent text-accent-foreground">
                    Most popular
                  </Badge>
                )}
                <div>
                  <h3 className="font-[family-name:var(--font-heading)] text-[26px] font-semibold leading-[1.1]">{p.name}</h3>
                  <p className="mt-1.5 text-[14.5px] text-muted-foreground">{p.description}</p>
                </div>
                <div className="mt-6">
                  {discounted ? (
                    <>
                      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                        <div className="font-[family-name:var(--font-heading)] text-[54px] font-medium leading-none tracking-[-0.02em] text-accent">
                          <span className="sr-only">New price </span>
                          {formatMoney(discounted.finalAmountCents, displayCurrency)}
                        </div>
                        <div className="text-lg text-muted-foreground line-through">
                          <span className="sr-only">was </span>
                          {formatMoney(listPrice, displayCurrency)}
                        </div>
                      </div>
                      <div className="mt-2 inline-flex items-center gap-1.5 bg-accent/15 px-2.5 py-1 text-xs font-medium text-accent">
                        <Tag className="size-3" />
                        You save {formatMoney(discounted.discountAmountCents, displayCurrency)}
                      </div>
                    </>
                  ) : (
                    <div className="font-[family-name:var(--font-heading)] text-[54px] font-medium leading-none tracking-[-0.02em]">
                      {formatMoney(listPrice, displayCurrency)}
                    </div>
                  )}
                  <div className="mt-1 text-sm text-muted-foreground">
                    {p.session_credits} session{p.session_credits === 1 ? "" : "s"} included
                  </div>
                  {line && !line.eligible && (
                    <div className="mt-1.5 text-xs text-muted-foreground">
                      {line.reason === "amount_below_minimum"
                        ? `${preview?.code} can't be applied to this pack.`
                        : `${preview?.code} doesn't apply to this pack.`}{" "}
                      Full price applies.
                    </div>
                  )}
                </div>

                <ul className="mt-[26px] flex flex-1 flex-col gap-[11px]">
                  {p.features?.map((f) => (
                    <li key={f.id} className="flex gap-2.5 text-[15px]">
                      {f.is_included ? (
                        <Check className="mt-0.5 size-4 shrink-0 text-accent" />
                      ) : (
                        <X className="size-4 text-muted-foreground/60 mt-0.5 shrink-0" />
                      )}
                      <span className={cn(!f.is_included && "text-muted-foreground/70 line-through")}>
                        {f.feature_text}
                      </span>
                    </li>
                  ))}
                </ul>

                <Button
                  size="lg"
                  variant="ghost"
                  className={cn(
                    "mt-7 h-auto py-3.5 text-[15px] font-semibold",
                    p.is_featured
                      ? "bg-accent text-accent-foreground hover:bg-[var(--myc-accent-hover)] hover:text-accent-foreground"
                      : "border border-foreground/18 bg-foreground/[0.07] text-foreground hover:bg-foreground/12 hover:text-foreground",
                  )}
                  disabled={pending !== null}
                  onClick={() => startBuy(p.slug)}
                >
                  {pending === p.slug ? (
                    <>
                      <Loader2 className="size-4 mr-1 animate-spin" />
                      Starting checkout…
                    </>
                  ) : discounted ? (
                    `Get this pack for ${formatMoney(discounted.finalAmountCents, displayCurrency)}`
                  ) : (
                    "Get this pack"
                  )}
                </Button>
              </motion.div>
            );
          })}
        </motion.div>
        )}

        <p className="mx-auto mt-9 max-w-[44rem] text-center text-sm text-muted-foreground">
          Prices shown in {displayCurrency}. One-time payment, no subscription. Book from
          anywhere in the world.{" "}
          <Link href="/faq" className="text-accent underline underline-offset-4 hover:text-[var(--myc-accent-hover)]">
            Read the FAQ →
          </Link>
        </p>
      </div>

      <BankTransferDialog
        intent={bankIntent}
        open={bankIntent !== null}
        onOpenChange={(o) => !o && setBankIntent(null)}
      />
    </section>
  );
}
