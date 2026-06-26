/**
 * Curated EVDS series registry — the heart of this server.
 *
 * The LLM never picks a raw EVDS series; each tool is locked to a specific,
 * catalog-verified code. Every code below was confirmed live against the evds3
 * catalog + a real data call (see `npm run verify`). Codes/units reflect the
 * 2025 TÜİK rebasing (TÜFE & çekirdek are now 2025=100; the old 2003=100
 * TP.FG.J0 / TP.FE.OKTG* series stopped updating at 2025-12).
 */

import { AGGREGATION, FREQUENCY, type AggregationName } from "./constants.js";

export interface SeriesDef {
  /** Internal identifier (not sent to EVDS). */
  id: string;
  /** EVDS leaf series code, e.g. "TP.DK.USD.A.YTL". Empty ⇒ resolve from catalog. */
  code: string;
  /** Human-readable Turkish label. */
  label: string;
  /** Unit of the level/raw value. */
  unit: string;
  /** Base year note for index series, when applicable. */
  baseYear?: string;
  /** `basis` string to report for the raw level (yoy tools override this). */
  basisLevel: string;
  /** Default EVDS frequency code for this series. */
  defaultFrequency: number;
  /** Default aggregation when down-sampling (e.g. daily → monthly). */
  defaultAggregation?: AggregationName;
  /** True when the code was confirmed against the live catalog. */
  verified: boolean;
  /** Known EVDS data-group code (used by `npm run verify` for the official name). */
  datagroup?: string;
  // --- Optional catalog-resolution hints (unused once a code is locked) ---
  categoryIncludes?: string[];
  datagroupIncludes?: string[];
  resolveInclude?: string[];
  resolveExclude?: string[];
  candidates?: string[];
  note?: string;
}

/** Currencies this server exposes for get_fx. All quoted per 1 unit in TL. */
export const FX_PAIRS = ["USD", "EUR", "GBP", "CHF", "CAD", "AUD", "SAR", "DKK", "SEK", "NOK"] as const;
export type FxPair = (typeof FX_PAIRS)[number];

const FX_PAIR_LABELS: Record<FxPair, string> = {
  USD: "ABD Doları",
  EUR: "Euro",
  GBP: "İngiliz Sterlini",
  CHF: "İsviçre Frangı",
  CAD: "Kanada Doları",
  AUD: "Avustralya Doları",
  SAR: "Suudi Arabistan Riyali",
  DKK: "Danimarka Kronu",
  SEK: "İsveç Kronu",
  NOK: "Norveç Kronu",
};

/**
 * Build the FX series definition for a given pair/side.
 * EVDS daily indicative rates: TP.DK.<CUR>.<A|S>.YTL  (A = alış, S = satış).
 */
export function fxSeries(pair: FxPair, side: "alis" | "satis"): SeriesDef {
  const sideCode = side === "alis" ? "A" : "S";
  const sideLabel = side === "alis" ? "Döviz Alış" : "Döviz Satış";
  return {
    id: `fx_${pair}_${side}`,
    code: `TP.DK.${pair}.${sideCode}.YTL`,
    label: `${FX_PAIR_LABELS[pair]} (${sideLabel})`,
    unit: `TL (1 ${pair} karşılığı)`,
    basisLevel: "nominal",
    defaultFrequency: FREQUENCY.daily,
    defaultAggregation: AGGREGATION.last as AggregationName,
    verified: true,
    datagroup: "bie_dkdovytl",
  };
}

/** Inflation measures for get_inflation. */
export type InflationMeasure = "tufe" | "ufe" | "cekirdek";

export const INFLATION_SERIES: Record<InflationMeasure, SeriesDef> = {
  tufe: {
    id: "inflation_tufe",
    code: "TP.TUKFIY2025.GENEL",
    label: "TÜFE — Tüketici Fiyat Endeksi (Genel Endeks)",
    unit: "endeks",
    baseYear: "2025=100",
    basisLevel: "düzey (endeks)",
    defaultFrequency: FREQUENCY.monthly,
    verified: true,
    datagroup: "bie_tukfiy2025",
  },
  ufe: {
    id: "inflation_ufe",
    code: "TP.TUFE1YI.T1",
    label: "Yİ-ÜFE — Yurt İçi Üretici Fiyat Endeksi (Genel)",
    unit: "endeks",
    basisLevel: "düzey (endeks)",
    defaultFrequency: FREQUENCY.monthly,
    verified: true,
    datagroup: "bie_tufe1yi",
  },
  cekirdek: {
    id: "inflation_cekirdek",
    // C indicator (TCMB's policy reference): excludes energy, food & non-alcoholic
    // beverages, alcohol, tobacco, and gold. 2025=100.
    code: "TP.FE25.OKTG04",
    label: "Çekirdek TÜFE — Özel Kapsamlı Gösterge C (enerji, gıda, alkol-tütün, altın hariç)",
    unit: "endeks",
    baseYear: "2025=100",
    basisLevel: "düzey (endeks)",
    defaultFrequency: FREQUENCY.monthly,
    verified: true,
    datagroup: "bie_oktug2025",
  },
};

/** Policy rate proxy (weighted average cost of funding). */
export const POLICY_RATE_SERIES: SeriesDef = {
  id: "policy_rate_aofm",
  code: "TP.APIFON4",
  label: "TCMB Ağırlıklı Ortalama Fonlama Maliyeti (AOFM)",
  unit: "%",
  basisLevel: "nominal faiz (düzey, %)",
  defaultFrequency: FREQUENCY.daily,
  defaultAggregation: AGGREGATION.avg as AggregationName,
  verified: true,
  datagroup: "bie_apifon",
  note:
    "Politika faizine en yakın günlük gösterge: ağırlıklı ortalama fonlama maliyeti. " +
    "Resmî 1 hafta vadeli repo politika faizinden farklı olabilir.",
};

/** Foreign-trade flows for get_trade_balance (TÜİK, Genel Ticaret Sistemi, ISIC Rev.4). */
export type TradeFlow = "export" | "import";

export const TRADE_SERIES: Record<TradeFlow, SeriesDef> = {
  export: {
    id: "trade_export",
    code: "TP.IHRISICREV4.TT",
    label: "İhracat (Toplam — Genel Ticaret Sistemi, ISIC Rev.4)",
    unit: "bin USD",
    basisLevel: "düzey",
    defaultFrequency: FREQUENCY.monthly,
    verified: true,
    datagroup: "bie_ihrisicrev4",
  },
  import: {
    id: "trade_import",
    code: "TP.ITHISICREV4.TT",
    label: "İthalat (Toplam — Genel Ticaret Sistemi, ISIC Rev.4)",
    unit: "bin USD",
    basisLevel: "düzey",
    defaultFrequency: FREQUENCY.monthly,
    verified: true,
    datagroup: "bie_ithisicrev4",
  },
};

/** GDP for get_growth (expenditure approach, chained volume, total). */
export const GDP_SERIES: SeriesDef = {
  id: "gdp_total",
  code: "TP.GSYIH26.HY.ZH",
  label: "GSYİH — Gayri Safi Yurt İçi Hasıla (Harcama Yöntemiyle, Zincirlenmiş Hacim, Toplam)",
  unit: "bin TL",
  basisLevel: "düzey (zincirlenmiş hacim, bin TL)",
  defaultFrequency: FREQUENCY.quarterly,
  verified: true,
  datagroup: "bie_gsyhhyhe",
};

/** Flat list of every concrete series for verification (FX expanded for primary pairs). */
export function allSeriesForVerification(): SeriesDef[] {
  const fx: SeriesDef[] = [];
  for (const pair of ["USD", "EUR", "GBP"] as FxPair[]) {
    fx.push(fxSeries(pair, "alis"), fxSeries(pair, "satis"));
  }
  return [
    ...fx,
    INFLATION_SERIES.tufe,
    INFLATION_SERIES.ufe,
    INFLATION_SERIES.cekirdek,
    POLICY_RATE_SERIES,
    TRADE_SERIES.export,
    TRADE_SERIES.import,
    GDP_SERIES,
  ];
}
