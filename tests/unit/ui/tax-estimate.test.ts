import { describe, expect, test } from "vitest";
import { DEFAULT_TAX_RATE, TAX_RATES, parseTaxRate, taxEstimateCents } from "@/ui/components/tax-estimate";

describe("estimated tax", () => {
  test("the slider runs from 5% to 50% in 5% steps and starts at 30%", () => {
    expect(TAX_RATES).toEqual([5, 10, 15, 20, 25, 30, 35, 40, 45, 50]);
    expect(DEFAULT_TAX_RATE).toBe(30);
  });

  test("the estimate is the rate's share of the pay, to the nearest cent", () => {
    expect(taxEstimateCents(48000, 30)).toBe(14400);
    expect(taxEstimateCents(1248000, 25)).toBe(312000);
    expect(taxEstimateCents(33333, 15)).toBe(5000);
    expect(taxEstimateCents(0, 50)).toBe(0);
  });

  test("a stored rate reads back only when it is one of the steps; anything else is the default", () => {
    expect(parseTaxRate("25")).toBe(25);
    for (const bad of [null, "", "abc", "7", "55", "0", "-5", "30.5"]) expect(parseTaxRate(bad), String(bad)).toBe(30);
  });
});
