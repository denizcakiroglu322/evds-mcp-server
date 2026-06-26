/**
 * get_trade_balance — foreign trade: exports, imports, or the balance (TÜİK via EVDS).
 *
 * The exact leaf codes are resolved from the EVDS catalog (locked to the trade
 * data group + an exports/imports name filter), so the LLM never free-selects a
 * series. `npm run verify` can pin the codes permanently into series.ts.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { PeriodSchema, commonOutputShape } from "../types.js";
import type { Observation } from "../types.js";
import { TRADE_SERIES, type TradeFlow } from "../series.js";
import { fetchObservations, isAllNull, resolveSeriesCode } from "../evds.js";
import { buildIndicatorOutput, toToolResult, errorResult } from "../format.js";

const TradeInputSchema = z.object({
  flow: z
    .enum(["export", "import", "balance"])
    .describe("'export' = ihracat, 'import' = ithalat, 'balance' = denge (ihracat − ithalat)."),
  period: PeriodSchema,
});
type TradeInput = z.infer<typeof TradeInputSchema>;

/** Align two date-keyed series and compute a − b (null when either is null). */
function difference(a: Observation[], b: Observation[]): Observation[] {
  const bByDate = new Map(b.map((o) => [o.date, o.value]));
  const out: Observation[] = [];
  for (const o of a) {
    if (!bByDate.has(o.date)) continue;
    const bv = bByDate.get(o.date)!;
    out.push({
      date: o.date,
      value: o.value === null || bv === null ? null : o.value - bv,
    });
  }
  return out;
}

async function fetchFlow(flow: TradeFlow, start: string, end: string) {
  const def = TRADE_SERIES[flow];
  const resolved = await resolveSeriesCode(def);
  const observations = await fetchObservations({
    code: resolved.code,
    start,
    end,
    frequency: def.defaultFrequency,
  });
  return { def, resolved, observations };
}

export function registerTradeBalanceTool(server: McpServer): void {
  server.registerTool(
    "get_trade_balance",
    {
      title: "Dış Ticaret (İhracat / İthalat / Denge)",
      description: `Türkiye dış ticareti: ihracat, ithalat veya dış ticaret dengesi (aylık, bin USD).

Ne zaman kullanılır:
  - "İhracat/ithalat X ayında ne kadardı", "dış ticaret açığı son dönemde nasıl" sorularında.
  - flow='balance' → ihracat − ithalat (negatif = açık).

Parametreler:
  - flow: 'export' | 'import' | 'balance'
  - period: { start, end }

Dönüş: ortak şema — unit 'bin USD', basis 'düzey' (balance için 'düzey (ihracat − ithalat)').
Seri: Genel Ticaret Sistemi, ISIC Rev.4 Toplam (ihracat TP.IHRISICREV4.TT / ithalat TP.ITHISICREV4.TT).`,
      inputSchema: TradeInputSchema.shape,
      outputSchema: commonOutputShape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (args: TradeInput) => {
      try {
        if (args.flow === "balance") {
          const exp = await fetchFlow("export", args.period.start, args.period.end);
          const imp = await fetchFlow("import", args.period.start, args.period.end);
          const observations = difference(exp.observations, imp.observations);
          const noData = isAllNull(observations)
            ? "Bu dönem için EVDS'de eşleşen ihracat/ithalat verisi bulunamadı."
            : undefined;
          return toToolResult(
            buildIndicatorOutput({
              code: `${exp.resolved.code} − ${imp.resolved.code}`,
              label: "Dış Ticaret Dengesi (İhracat − İthalat)",
              unit: "bin USD",
              basis: "düzey (ihracat − ithalat)",
              observations,
              note:
                `Hesap: ${exp.resolved.code} (${exp.resolved.name}) − ${imp.resolved.code} (${imp.resolved.name}). ` +
                (noData ?? ""),
            }),
          );
        }

        const flow = args.flow as TradeFlow;
        const { def, resolved, observations } = await fetchFlow(flow, args.period.start, args.period.end);
        const resolveNote = resolved.fromCatalog
          ? `Seri katalogdan çözüldü: ${resolved.code} = ${resolved.name}.`
          : undefined;
        const noData = isAllNull(observations) ? "Bu dönem için EVDS'de veri bulunamadı." : undefined;
        return toToolResult(
          buildIndicatorOutput({
            code: resolved.code,
            label: def.label,
            unit: def.unit,
            basis: def.basisLevel,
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
