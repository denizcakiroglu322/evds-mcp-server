/**
 * Shared type definitions and the common output schema used by every tool.
 *
 * Every tool returns the SAME envelope so that an LLM (and a human) can always
 * see, without exception: which EVDS series produced the number, a human label,
 * the unit, whether the figure is nominal/real/level/percent-change, the source,
 * and when it was fetched. This is the contract the accuracy rules depend on.
 */

import { z } from "zod";
import { SOURCE_LABEL } from "./constants.js";

/** A single (date, value) data point. `value` is null when EVDS reports no data. */
export const ObservationSchema = z.object({
  date: z.string().describe("Observation date, as published by EVDS (e.g. '02-01-2023', '2023-1', '2023-Q1')."),
  value: z
    .number()
    .nullable()
    .describe("Numeric value, or null when EVDS has no value for this date."),
});
export type Observation = z.infer<typeof ObservationSchema>;

/**
 * Common output shape, expressed as a Zod raw shape so it can be reused directly
 * as an MCP `outputSchema` and spread into composite outputs.
 */
export const commonOutputShape = {
  series: z.string().describe("EVDS series code that produced these observations (e.g. 'TP.DK.USD.A.YTL')."),
  label: z.string().describe("Human-readable Turkish name of the series."),
  unit: z.string().describe("Unit of the values, e.g. '%', 'TL', 'endeks (2003=100)'."),
  basis: z
    .string()
    .describe("What the numbers represent: 'nominal' | 'reel' | 'düzey' | 'yıllık % değişim' | ..."),
  observations: z.array(ObservationSchema).describe("The time series, oldest to newest."),
  source: z.literal(SOURCE_LABEL).describe("Always 'TCMB EVDS'."),
  fetchedAt: z.string().describe("ISO-8601 timestamp of when the data was fetched."),
  note: z
    .string()
    .optional()
    .describe("Methodology, caveats, or verification warnings, when relevant."),
} as const;

export const IndicatorOutputSchema = z.object(commonOutputShape);
export type IndicatorOutput = z.infer<typeof IndicatorOutputSchema>;

/** A period, accepted by every tool. Dates are ISO-ish: YYYY, YYYY-MM, or YYYY-MM-DD. */
export const PeriodSchema = z
  .object({
    start: z
      .string()
      .regex(/^\d{4}(-\d{2}(-\d{2})?)?$/, "start must be YYYY, YYYY-MM or YYYY-MM-DD")
      .describe("Start of the period: 'YYYY', 'YYYY-MM' or 'YYYY-MM-DD'."),
    end: z
      .string()
      .regex(/^\d{4}(-\d{2}(-\d{2})?)?$/, "end must be YYYY, YYYY-MM or YYYY-MM-DD")
      .describe("End of the period: 'YYYY', 'YYYY-MM' or 'YYYY-MM-DD'."),
  })
  .describe("Inclusive date range to query.");
export type Period = z.infer<typeof PeriodSchema>;
