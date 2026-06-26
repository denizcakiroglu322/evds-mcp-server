/**
 * get_fx — TCMB indicative foreign-exchange rates (daily).
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { PeriodSchema, commonOutputShape } from "../types.js";
import { FX_PAIRS, fxSeries, type FxPair } from "../series.js";
import { fetchObservations, isAllNull } from "../evds.js";
import { buildIndicatorOutput, toToolResult, errorResult } from "../format.js";

const FxInputSchema = z.object({
  pair: z.enum(FX_PAIRS).describe("Currency against TRY. One of: " + FX_PAIRS.join(", ") + "."),
  side: z
    .enum(["alis", "satis"])
    .default("satis")
    .describe("'alis' = TCMB buying rate, 'satis' = TCMB selling rate (default)."),
  period: PeriodSchema,
});
type FxInput = z.infer<typeof FxInputSchema>;

export function registerFxTool(server: McpServer): void {
  server.registerTool(
    "get_fx",
    {
      title: "Döviz Kuru (TCMB)",
      description: `TCMB'nin gösterge niteliğindeki günlük döviz alış/satış kurlarını döndürür (1 birim yabancı para = X TL).

Ne zaman kullanılır:
  - "Dolar/Euro kuru bugün/şu tarihte neydi", "son 1 yılda dolar nasıl değişti" gibi sorularda.
  - Kur SEVİYESİ (TL) gerekir; yüzde değişim gerekiyorsa observations'tan hesaplayın ya da compare_indicators kullanın.

Parametreler:
  - pair: ${FX_PAIRS.join(" | ")}
  - side: 'alis' | 'satis' (vars. 'satis')
  - period: { start, end }  (YYYY | YYYY-MM | YYYY-MM-DD)

Dönüş: ortak şema — series, label, unit ("TL (1 <pair> karşılığı)"), basis ("nominal"), observations[{date,value}], source, fetchedAt.
Notlar: Hafta sonu/tatil günlerinde değer null olabilir. Veri yoksa uydurmaz; not alanında belirtir.`,
      inputSchema: FxInputSchema.shape,
      outputSchema: commonOutputShape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (args: FxInput) => {
      try {
        const def = fxSeries(args.pair as FxPair, args.side);
        const observations = await fetchObservations({
          code: def.code,
          start: args.period.start,
          end: args.period.end,
          frequency: def.defaultFrequency,
        });
        const noData = isAllNull(observations)
          ? "Bu dönem için EVDS'de veri bulunamadı."
          : undefined;
        return toToolResult(
          buildIndicatorOutput({
            code: def.code,
            label: def.label,
            unit: def.unit,
            basis: def.basisLevel,
            observations,
            note: noData,
          }),
        );
      } catch (error) {
        return errorResult(error);
      }
    },
  );
}
