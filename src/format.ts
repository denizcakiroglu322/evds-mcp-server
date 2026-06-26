/**
 * Output assembly shared by every tool.
 *
 * Guarantees the accuracy contract: each result always carries series code,
 * label, unit, basis (nominal/real/level/percent-change), source, and fetch time.
 */

import { SOURCE_LABEL } from "./constants.js";
import { EvdsError } from "./evds.js";
import type { IndicatorOutput, Observation } from "./types.js";

/** Keep responses bounded; a daily series over decades is too large to dump. */
export const MAX_OBSERVATIONS = 1200;

export interface BuildOutputArgs {
  code: string;
  label: string;
  unit: string;
  basis: string;
  observations: Observation[];
  note?: string;
}

function mergeNotes(...notes: (string | undefined)[]): string | undefined {
  const merged = notes.filter((n): n is string => !!n && n.trim().length > 0).join(" ");
  return merged.length ? merged : undefined;
}

/** Assemble the common indicator envelope, truncating oversized series. */
export function buildIndicatorOutput(args: BuildOutputArgs): IndicatorOutput {
  let observations = args.observations;
  let truncationNote: string | undefined;
  if (observations.length > MAX_OBSERVATIONS) {
    const kept = observations.slice(-MAX_OBSERVATIONS); // most recent
    truncationNote =
      `Sonuç ${observations.length} gözlemden son ${MAX_OBSERVATIONS} gözleme kırpıldı. ` +
      "Daha dar bir dönem veya daha düşük frekans (örn. aylık) seçin.";
    observations = kept;
  }

  return {
    series: args.code,
    label: args.label,
    unit: args.unit,
    basis: args.basis,
    observations,
    source: SOURCE_LABEL,
    fetchedAt: new Date().toISOString(),
    note: mergeNotes(args.note, truncationNote),
  };
}

/** Standard "data present" tool result: text (pretty JSON) + structuredContent. */
export function toToolResult(structured: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(structured, null, 2) }],
    structuredContent: structured as Record<string, unknown>,
  };
}

/** Standard error tool result with an actionable, Turkish message. */
export function errorResult(error: unknown) {
  const message =
    error instanceof EvdsError
      ? `Hata (${error.kind}): ${error.message}`
      : `Beklenmeyen hata: ${error instanceof Error ? error.message : String(error)}`;
  return {
    content: [{ type: "text" as const, text: message }],
    isError: true as const,
  };
}
