/**
 * get_inflation — TÜFE / Yİ-ÜFE / çekirdek (C) inflation, as index level or YoY %.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { PeriodSchema, commonOutputShape } from "../types.js";
import { INFLATION_SERIES, type InflationMeasure } from "../series.js";
import { FORMULA } from "../constants.js";
import { fetchObservations, isAllNull } from "../evds.js";
import { buildIndicatorOutput, toToolResult, errorResult } from "../format.js";

const InflationInputSchema = z.object({
  measure: z
    .enum(["tufe", "ufe", "cekirdek"])
    .describe("'tufe' = TÜFE (CPI), 'ufe' = Yİ-ÜFE (PPI), 'cekirdek' = core CPI (C indicator)."),
  period: PeriodSchema,
  change: z
    .enum(["yoy", "level"])
    .default("yoy")
    .describe("'yoy' = annual % change (yıllık enflasyon, default), 'level' = the index level."),
});
type InflationInput = z.infer<typeof InflationInputSchema>;

export function registerInflationTool(server: McpServer): void {
  server.registerTool(
    "get_inflation",
    {
      title: "Enflasyon (TÜFE / Yİ-ÜFE / Çekirdek)",
      description: `Türkiye enflasyon verisi: TÜFE (tüketici), Yİ-ÜFE (üretici) veya çekirdek (C) — aylık.

Ne zaman kullanılır:
  - "2023'te yıllık enflasyon neydi", "TÜFE son 12 ayda nasıl değişti" → change='yoy' (yıllık % değişim).
  - Endeks düzeyi gerektiğinde (örn. iki dönem arası kümülatif hesap) → change='level'.

Parametreler:
  - measure: 'tufe' | 'ufe' | 'cekirdek'
  - change: 'yoy' (vars.) | 'level'
  - period: { start, end }

Dönüş: ortak şema. change='yoy' → unit '%', basis 'yıllık % değişim'. change='level' → unit 'endeks (2025=100)', basis 'düzey (endeks)'.
Önemli: 'yoy' ile 'level' BİRBİRİNE KARIŞTIRILMAZ; basis alanını dikkate alın. TÜFE ve çekirdek 2025=100 yeni seridir.`,
      inputSchema: InflationInputSchema.shape,
      outputSchema: commonOutputShape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (args: InflationInput) => {
      try {
        const def = INFLATION_SERIES[args.measure as InflationMeasure];
        const isYoy = args.change === "yoy";
        const observations = await fetchObservations({
          code: def.code,
          start: args.period.start,
          end: args.period.end,
          frequency: def.defaultFrequency,
          formula: isYoy ? FORMULA.yoyPercentChange : FORMULA.level,
        });
        const unit = isYoy ? "%" : def.baseYear ? `${def.unit} (${def.baseYear})` : def.unit;
        const basis = isYoy ? "yıllık % değişim" : def.basisLevel;
        const noData = isAllNull(observations)
          ? "Bu dönem için EVDS'de veri bulunamadı."
          : undefined;
        return toToolResult(
          buildIndicatorOutput({
            code: def.code,
            label: def.label,
            unit,
            basis,
            observations,
            note: [def.verified ? undefined : def.note, noData].filter(Boolean).join(" ") || undefined,
          }),
        );
      } catch (error) {
        return errorResult(error);
      }
    },
  );
}
