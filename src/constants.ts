/**
 * Shared constants for the EVDS adapter.
 *
 * These mirror the numeric codes that the TCMB EVDS REST service expects as
 * query parameters. Centralising them keeps every tool speaking the same,
 * correct dialect.
 */

/**
 * Default live EVDS service base URL (overridable via EVDS_BASE_URL).
 *
 * TCMB migrated EVDS to evds3; the old evds2 `/service/evds/` REST path now
 * 302-redirects to the evds3 web UI. The programmatic API lives under
 * `evds3.tcmb.gov.tr/igmevdsms-dis/`, with the API key still sent as the `key`
 * HTTP header. NOTE: this API does NOT use "?" for query strings — parameters
 * are appended directly to the path (handled in evds.ts).
 */
export const DEFAULT_EVDS_BASE_URL = "https://evds3.tcmb.gov.tr/igmevdsms-dis/";

/** Default per-request timeout in milliseconds (overridable via EVDS_TIMEOUT_MS). */
export const DEFAULT_TIMEOUT_MS = 30_000;

/** Constant stamped on every tool response. */
export const SOURCE_LABEL = "TCMB EVDS" as const;

/**
 * EVDS `frequency` parameter codes.
 * Put the FIRST day of the requested frequency on startDate when querying.
 */
export const FREQUENCY = {
  daily: 1, // günlük
  businessDay: 2, // iş günü
  weekly: 3, // haftalık
  biweekly: 4, // ayda iki (iki haftada bir)
  monthly: 5, // aylık
  quarterly: 6, // üç aylık
  semiannual: 7, // altı aylık
  annual: 8, // yıllık
} as const;

export type FrequencyName = keyof typeof FREQUENCY;

/**
 * EVDS `formulas` parameter codes (value transformations).
 * NOTE: when a non-zero formula is applied EVDS returns the TRANSFORMED value in
 * the series column; the raw level is null. To get the raw level, request the
 * series again with formula = 0 (level).
 */
export const FORMULA = {
  level: 0, // düzey (no transformation)
  percentChange: 1, // yüzde değişim (bir önceki döneme göre)
  difference: 2, // fark (bir önceki döneme göre)
  yoyPercentChange: 3, // YILLIK yüzde değişim  <-- used for "yoy" inflation / growth
  yoyDifference: 4, // yıllık fark
  ytdPercentChange: 5, // bir önceki yılın sonuna göre yüzde değişim
  ytdDifference: 6, // bir önceki yılın sonuna göre fark
  movingAverage: 7, // hareketli ortalama
  movingSum: 8, // hareketli toplam
} as const;

/** EVDS `aggregationTypes` parameter values (frequency down-conversion). */
export const AGGREGATION = {
  avg: "avg",
  min: "min",
  max: "max",
  first: "first",
  last: "last",
  sum: "sum",
} as const;

export type AggregationName = keyof typeof AGGREGATION;
