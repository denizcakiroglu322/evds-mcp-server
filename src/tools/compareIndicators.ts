/**
 * compare_indicators — put two curated indicators on the same period, optionally
 * deflating one by inflation to show the REAL (reel) figure.
 *
 * Foundation for questions like "did rent/wage growth beat inflation" or "what is
 * the real interest rate / real currency change". The LLM may only pick from a
 * curated indicator list — never a raw series.
 */

import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { PeriodSchema, ObservationSchema, type Observation } from "../types.js";
import { SOURCE_LABEL, FREQUENCY, AGGREGATION, FORMULA } from "../constants.js";
import { INFLATION_SERIES, POLICY_RATE_SERIES, GDP_SERIES, fxSeries, type FxPair } from "../series.js";
import { fetchObservations, resolveSeriesCode } from "../evds.js";
import { toToolResult, errorResult } from "../format.js";

const COMPARE_INDICATORS = [
  "tufe",
  "ufe",
  "cekirdek",
  "usd",
  "eur",
  "gbp",
  "policy_rate",
  "gdp",
] as const;
type CompareId = (typeof COMPARE_INDICATORS)[number];

const IndicatorRefSchema = z.object({
  indicator: z
    .enum(COMPARE_INDICATORS)
    .describe(
      "Curated indicator: 'tufe'|'ufe'|'cekirdek' (yıllık % enflasyon), 'usd'|'eur'|'gbp' (kurun yıllık % değişimi), " +
        "'policy_rate' (AOFM %, aylık ort.), 'gdp' (GSYİH yıllık % büyüme).",
    ),
});

const CompareInputSchema = z.object({
  a: IndicatorRefSchema.describe("First indicator. For transform='real' this MUST be an inflation measure."),
  b: IndicatorRefSchema.describe("Second indicator (the one deflated when transform='real')."),
  period: PeriodSchema,
  transform: z
    .enum(["real", "yoy"])
    .optional()
    .describe("'real' = reel(b) = b enflasyondan (a) arındırılmış. 'yoy' / boş = her ikisi de yıllık % olarak."),
});
type CompareInput = z.infer<typeof CompareInputSchema>;

interface Block {
  series: string;
  label: string;
  unit: string;
  basis: string;
  observations: Observation[];
  isInflation: boolean;
  /** True for level rates (e.g. policy rate) — deflating gives a REAL RATE, not a real % change. */
  isRate?: boolean;
}

const IndicatorBlockSchema = z.object({
  series: z.string(),
  label: z.string(),
  unit: z.string(),
  basis: z.string(),
  observations: z.array(ObservationSchema),
});

const compareOutputShape = {
  transform: z.string().describe("Applied transform: 'real' | 'yoy'."),
  period: PeriodSchema,
  a: IndicatorBlockSchema,
  b: IndicatorBlockSchema,
  derived: IndicatorBlockSchema.optional().describe("reel(b), present only when transform='real' succeeds."),
  source: z.literal(SOURCE_LABEL),
  fetchedAt: z.string(),
  note: z.string().optional(),
} as const;

/** Fetch one curated indicator as a comparable percent (or rate) series. */
async function fetchComparable(id: CompareId, start: string, end: string): Promise<Block> {
  if (id === "tufe" || id === "ufe" || id === "cekirdek") {
    const def = INFLATION_SERIES[id];
    const observations = await fetchObservations({
      code: def.code,
      start,
      end,
      frequency: FREQUENCY.monthly,
      formula: FORMULA.yoyPercentChange,
    });
    return {
      series: def.code,
      label: `${def.label} (yıllık % değişim)`,
      unit: "%",
      basis: "yıllık % değişim",
      observations,
      isInflation: true,
    };
  }
  if (id === "usd" || id === "eur" || id === "gbp") {
    const def = fxSeries(id.toUpperCase() as FxPair, "satis");
    const observations = await fetchObservations({
      code: def.code,
      start,
      end,
      frequency: FREQUENCY.monthly,
      aggregation: AGGREGATION.last,
      formula: FORMULA.yoyPercentChange,
    });
    return {
      series: def.code,
      label: `${def.label} — yıllık % değişim`,
      unit: "%",
      basis: "nominal yıllık % değişim",
      observations,
      isInflation: false,
    };
  }
  if (id === "policy_rate") {
    const def = POLICY_RATE_SERIES;
    const observations = await fetchObservations({
      code: def.code,
      start,
      end,
      frequency: FREQUENCY.monthly,
      aggregation: AGGREGATION.avg,
    });
    return {
      series: def.code,
      label: `${def.label} (aylık ortalama)`,
      unit: "%",
      basis: "nominal faiz (düzey, %)",
      observations,
      isInflation: false,
      isRate: true,
    };
  }
  // gdp
  const resolved = await resolveSeriesCode(GDP_SERIES);
  const observations = await fetchObservations({
    code: resolved.code,
    start,
    end,
    frequency: FREQUENCY.quarterly,
    formula: FORMULA.yoyPercentChange,
  });
  return {
    series: resolved.code,
    label: "GSYİH — yıllık % büyüme",
    unit: "%",
    basis: "yıllık % değişim",
    observations,
    isInflation: false,
  };
}

/** reel(b) deflated by inflation a: ((1+b/100)/(1+a/100) − 1) × 100, aligned by date. */
function realize(inflation: Block, nominal: Block): Observation[] {
  const infByDate = new Map(inflation.observations.map((o) => [o.date, o.value]));
  const out: Observation[] = [];
  for (const o of nominal.observations) {
    if (!infByDate.has(o.date)) continue;
    const inf = infByDate.get(o.date)!;
    out.push({
      date: o.date,
      value: o.value === null || inf === null ? null : ((1 + o.value / 100) / (1 + inf / 100) - 1) * 100,
    });
  }
  return out;
}

const toBlockOut = (b: Block) => ({
  series: b.series,
  label: b.label,
  unit: b.unit,
  basis: b.basis,
  observations: b.observations,
});

export function registerCompareIndicatorsTool(server: McpServer): void {
  server.registerTool(
    "compare_indicators",
    {
      title: "Gösterge Karşılaştırma (nominal/reel)",
      description: `İki curated göstergeyi aynı dönemde karşılaştırır; istenirse birini enflasyondan arındırarak REEL değeri verir.

Ne zaman kullanılır:
  - "Reel faiz neydi" → a='tufe', b='policy_rate'? Hayır: reel için b nominal BÜYÜME olmalı. Reel faiz için a='tufe', b='policy_rate' yerine yorum gerekir; en sağlam kullanım:
  - "Dolar reel olarak arttı mı" → a='tufe', b='usd', transform='real'.
  - "Büyüme enflasyonun üstünde mi" → a='tufe', b='gdp', transform='yoy' (ikisini yan yana).

Parametreler:
  - a, b: { indicator: '${COMPARE_INDICATORS.join("' | '")}' }
  - period: { start, end }
  - transform: 'real' (b'yi a=enflasyon ile reelleştir) | 'yoy' (ikisi de yıllık %) | boş

Dönüş: { transform, period, a, b, derived?, source, fetchedAt, note }.
  - a/b: her biri { series, label, unit, basis, observations }.
  - derived: transform='real' başarılıysa reel(b) (basis 'reel'). Tarihler eşleşmezse (örn. aylık vs çeyreklik) reel hesaplanmaz ve not'ta belirtilir.
ÖNEMLİ: nominal/reel ayrımı her blokta 'basis' ile açıkça verilir; karıştırmayın. transform='real' için 'a' enflasyon (tufe/ufe/cekirdek) olmalıdır.`,
      inputSchema: CompareInputSchema.shape,
      outputSchema: compareOutputShape,
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true },
    },
    async (args: CompareInput) => {
      try {
        const aBlock = await fetchComparable(args.a.indicator as CompareId, args.period.start, args.period.end);
        const bBlock = await fetchComparable(args.b.indicator as CompareId, args.period.start, args.period.end);

        let derived: ReturnType<typeof toBlockOut> | undefined;
        const notes: string[] = [];

        if (args.transform === "real") {
          if (!aBlock.isInflation) {
            notes.push(
              "transform='real' için 'a' bir enflasyon göstergesi (tufe/ufe/cekirdek) olmalıdır; reel hesaplanmadı.",
            );
          } else {
            const obs = realize(aBlock, bBlock);
            if (obs.length === 0) {
              notes.push(
                "'a' ve 'b' için ortak tarih bulunamadı (frekanslar farklı olabilir); reel hesaplanamadı.",
              );
            } else {
              derived = {
                series: bBlock.series,
                label: `${bBlock.label} — ${bBlock.isRate ? "REEL FAİZ" : "REEL"} (${aBlock.label} ile arındırılmış)`,
                unit: "%",
                basis: bBlock.isRate
                  ? "reel faiz (oran, enflasyondan arındırılmış)"
                  : "reel (yıllık % değişim, enflasyondan arındırılmış)",
                observations: obs,
              };
            }
          }
        }

        notes.push("nominal/reel ve birim ayrımı her blokta 'basis'/'unit' ile verilir.");

        const output = {
          transform: args.transform ?? "yoy",
          period: args.period,
          a: toBlockOut(aBlock),
          b: toBlockOut(bBlock),
          ...(derived ? { derived } : {}),
          source: SOURCE_LABEL,
          fetchedAt: new Date().toISOString(),
          note: notes.join(" "),
        };
        return toToolResult(output);
      } catch (error) {
        return errorResult(error);
      }
    },
  );
}
