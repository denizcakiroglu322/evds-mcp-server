/**
 * get_policy_rate — TCMB weighted average cost of funding (policy-rate proxy).
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { PeriodSchema, commonOutputShape } from "../types.js";
import { POLICY_RATE_SERIES } from "../series.js";
import { AGGREGATION, FREQUENCY } from "../constants.js";
import { fetchObservations, isAllNull } from "../evds.js";
import { buildIndicatorOutput, toToolResult, errorResult } from "../format.js";

const PolicyRateInputSchema = z.object({
  period: PeriodSchema,
  frequency: z
    .enum(["daily", "monthly"])
    .default("daily")
    .describe("'daily' = günlük seri (vars.), 'monthly' = aylık ortalama."),
});
type PolicyRateInput = z.infer<typeof PolicyRateInputSchema>;

export function registerPolicyRateTool(server: McpServer): void {
  server.registerTool(
    "get_policy_rate",
    {
      title: "Politika Faizi / AOFM (TCMB)",
      description: `TCMB Ağırlıklı Ortalama Fonlama Maliyeti (AOFM) — politika faizine en yakın günlük gösterge.

Ne zaman kullanılır:
  - "TCMB faizi (fonlama maliyeti) X tarihinde neydi", "faiz son dönemde nasıl seyretti" sorularında.
  - frequency='monthly' aylık ortalamayı verir (uzun dönem trend için).

Parametreler:
  - period: { start, end }
  - frequency: 'daily' (vars.) | 'monthly'

Dönüş: ortak şema — unit '%', basis 'nominal faiz (düzey, %)'.
Not: Bu, resmî 1 hafta vadeli repo politika faizinden farklı olabilen AOFM göstergesidir; not alanında belirtilir.`,
      inputSchema: PolicyRateInputSchema.shape,
      outputSchema: commonOutputShape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (args: PolicyRateInput) => {
      try {
        const def = POLICY_RATE_SERIES;
        const monthly = args.frequency === "monthly";
        const observations = await fetchObservations({
          code: def.code,
          start: args.period.start,
          end: args.period.end,
          frequency: monthly ? FREQUENCY.monthly : FREQUENCY.daily,
          aggregation: monthly ? AGGREGATION.avg : undefined,
        });
        const noData = isAllNull(observations)
          ? "Bu dönem için EVDS'de veri bulunamadı."
          : undefined;
        return toToolResult(
          buildIndicatorOutput({
            code: def.code,
            label: def.label,
            unit: def.unit,
            basis: monthly ? `${def.basisLevel}, aylık ortalama` : def.basisLevel,
            observations,
            note: [def.note, noData].filter(Boolean).join(" ") || undefined,
          }),
        );
      } catch (error) {
        return errorResult(error);
      }
    },
  );
}
