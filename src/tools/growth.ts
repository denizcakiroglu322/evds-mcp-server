/**
 * get_growth — GDP (GSYİH), as YoY % growth or the chained-volume index level.
 *
 * The GDP total series is resolved from the bie_gsyhhyhe data group; `npm run
 * verify` can pin the exact code into series.ts.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { PeriodSchema, commonOutputShape } from "../types.js";
import { GDP_SERIES } from "../series.js";
import { FORMULA } from "../constants.js";
import { fetchObservations, isAllNull, resolveSeriesCode } from "../evds.js";
import { buildIndicatorOutput, toToolResult, errorResult } from "../format.js";

const GrowthInputSchema = z.object({
  period: PeriodSchema,
  basis: z
    .enum(["yoy", "level"])
    .default("yoy")
    .describe("'yoy' = yıllık % büyüme (vars.), 'level' = zincirlenmiş hacim endeksi düzeyi."),
});
type GrowthInput = z.infer<typeof GrowthInputSchema>;

export function registerGrowthTool(server: McpServer): void {
  server.registerTool(
    "get_growth",
    {
      title: "Büyüme / GSYİH (TÜİK)",
      description: `Türkiye ekonomik büyümesi (GSYİH, çeyreklik).

Ne zaman kullanılır:
  - "Türkiye 2023'te ne kadar büyüdü", "çeyreklik büyüme oranı" → basis='yoy' (yıllık % değişim).
  - Endeks düzeyi gerekirse → basis='level' (zincirlenmiş hacim endeksi).

Parametreler:
  - period: { start, end }
  - basis: 'yoy' (vars.) | 'level'

Dönüş: ortak şema. basis='yoy' → unit '%', basis 'yıllık % değişim'. basis='level' → unit 'bin TL' (zincirlenmiş hacim, düzey).
Seri: TP.GSYIH26.HY.ZH (Harcama Yöntemiyle, Zincirlenmiş Hacim, Toplam).`,
      inputSchema: GrowthInputSchema.shape,
      outputSchema: commonOutputShape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (args: GrowthInput) => {
      try {
        const def = GDP_SERIES;
        const resolved = await resolveSeriesCode(def);
        const isYoy = args.basis === "yoy";
        const observations = await fetchObservations({
          code: resolved.code,
          start: args.period.start,
          end: args.period.end,
          frequency: def.defaultFrequency,
          formula: isYoy ? FORMULA.yoyPercentChange : FORMULA.level,
        });
        const unit = isYoy ? "%" : def.baseYear ? `${def.unit} (${def.baseYear})` : def.unit;
        const basis = isYoy ? "yıllık % değişim" : def.basisLevel;
        const resolveNote = resolved.fromCatalog
          ? `Seri katalogdan çözüldü: ${resolved.code} = ${resolved.name}.`
          : undefined;
        const noData = isAllNull(observations) ? "Bu dönem için EVDS'de veri bulunamadı." : undefined;
        return toToolResult(
          buildIndicatorOutput({
            code: resolved.code,
            label: def.label,
            unit,
            basis,
            observations,
            note: [resolveNote, def.verified ? undefined : def.note, noData].filter(Boolean).join(" ") || undefined,
          }),
        );
      } catch (error) {
        return errorResult(error);
      }
    },
  );
}
