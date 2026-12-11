"use client";

import Link from "next/link";
import { motion } from "motion/react";
import { ArrowRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { track } from "@/lib/analytics/events";

export function FinalCTA({ headline }: { headline: string }) {
  return (
    <section className="px-6 pb-[120px] pt-5">
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true }}
        transition={{ duration: 0.6 }}
        // Pale stone plate (Quiet garden): lifted from the white page by tint
        // alone, with the forest-ink button as the one strong colour.
        style={{ background: "var(--myc-butter)" }}
        className="relative mx-auto max-w-[1200px] overflow-hidden rounded-[2.25rem] px-8 py-20 text-center text-foreground md:px-8 md:py-24"
      >
        {/* decorative orbs */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-[120px] -top-[140px] size-[420px] rounded-full bg-[rgba(127,176,143,0.28)] blur-[110px]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-[160px] -left-[100px] size-[380px] rounded-full bg-[rgba(231,241,238,0.9)] blur-[110px]"
        />

        <div className="relative z-10">
          <div className="mb-5 text-[13px] font-semibold uppercase tracking-[0.16em] text-accent">
            Start your practice
          </div>
          <h2 className="mx-auto max-w-[18ch] text-[clamp(2.4rem,5.2vw,4.6rem)] font-semibold leading-[1.04] tracking-[-0.025em] text-balance text-foreground">
            {headline}
          </h2>
          <p className="mx-auto mt-5 max-w-[34rem] text-lg text-muted-foreground text-pretty">
            Meet a teacher who&apos;ll know your name, and your goals.
          </p>
          <Button
            asChild
            size="lg"
            className="mt-9 h-auto rounded-full bg-primary px-[30px] py-4 text-base font-semibold text-primary-foreground shadow-[0_20px_50px_-18px_rgba(31,46,39,0.35)] hover:bg-[var(--myc-primary-hover)] hover:text-primary-foreground"
            onClick={() => track("cta_click", { position: "final" })}
          >
            <Link href="/login?next=/dashboard/book">
              Book a session
              <ArrowRight className="ml-1 size-4" />
            </Link>
          </Button>
          <div className="mt-6 text-sm text-muted-foreground">
            100% personalised 1:1s · No subscription · Pay only for what you book
          </div>
        </div>
      </motion.div>
    </section>
  );
}
