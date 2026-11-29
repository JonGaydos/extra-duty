import type { Cents } from "@/domain/types";

/**
 * The estimated federal tax a deputy sees (owner decision 2026-11-29): an all-in rate they pick, kept only in their
 * browser, never sent to the server.
 */
export const TAX_RATES = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50] as const;
export const DEFAULT_TAX_RATE = 30;
export const TAX_RATE_KEY = "ed-tax-rate";

/** The tax on `cents` at `rate` percent, to the nearest cent. */
export function taxEstimateCents(cents: Cents, rate: number): Cents {
  return Math.round((cents * rate) / 100);
}

/** A stored rate read back: one of the slider's steps, or the default for anything else (missing, edited, old). */
export function parseTaxRate(stored: string | null): number {
  const n = Number(stored);
  return (TAX_RATES as readonly number[]).includes(n) ? n : DEFAULT_TAX_RATE;
}
