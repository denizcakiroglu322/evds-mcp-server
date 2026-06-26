/**
 * EVDS REST adapter (evds3 / igmevdsms-dis).
 *
 * Responsibilities:
 *   - authenticated requests (API key as the `key` HTTP header)
 *   - the evds3 quirk: query strings are appended to the path WITHOUT "?"
 *     (e.g. `.../igmevdsms-dis/series=TP.DK.USD.A.YTL&startDate=...&type=json`)
 *   - date / frequency / formula parameter construction
 *   - tolerant, zod-validated parsing of `{ items: [...] }`
 *     (EVDS replaces "." with "_" in series columns; a formula suffixes "-<n>")
 *   - catalog navigation (categories / serieList) for resolving + verifying codes
 *   - clear, actionable, Turkish error messages
 */

import { z } from "zod";
import {
  DEFAULT_EVDS_BASE_URL,
  DEFAULT_TIMEOUT_MS,
  type AggregationName,
} from "./constants.js";
import type { Observation } from "./types.js";
import type { SeriesDef } from "./series.js";

/** Typed error so tools can produce friendly messages. */
export class EvdsError extends Error {
  constructor(
    message: string,
    public readonly kind:
      | "missing_key"
      | "auth"
      | "rate_limit"
      | "server"
      | "timeout"
      | "network"
      | "bad_response"
      | "no_data"
      | "unresolved_series" = "network",
  ) {
    super(message);
    this.name = "EvdsError";
  }
}

// --------------------------------------------------------------------------
// Configuration (read lazily so the server can start without a key and return
// a clear per-call error instead of crashing).
// --------------------------------------------------------------------------

export function getApiKey(): string {
  const key = process.env.EVDS_API_KEY?.trim();
  if (!key) {
    throw new EvdsError(
      "EVDS_API_KEY tanımlı değil. Anahtarınızı .env dosyasına ekleyin (bkz. .env.example) " +
        "veya MCP istemci yapılandırmasında 'env' olarak geçin. Ücretsiz anahtar: https://evds3.tcmb.gov.tr",
      "missing_key",
    );
  }
  return key;
}

function getBaseUrl(): string {
  const base = process.env.EVDS_BASE_URL?.trim() || DEFAULT_EVDS_BASE_URL;
  return base.endsWith("/") ? base : base + "/";
}

function getTimeoutMs(): number {
  const raw = process.env.EVDS_TIMEOUT_MS?.trim();
  const n = raw ? Number(raw) : NaN;
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_TIMEOUT_MS;
}

// --------------------------------------------------------------------------
// Date helpers — EVDS wants dd-mm-yyyy.
// --------------------------------------------------------------------------

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function lastDayOfMonth(year: number, month1to12: number): number {
  return new Date(Date.UTC(year, month1to12, 0)).getUTCDate();
}

/**
 * Convert an ISO-ish date ('YYYY', 'YYYY-MM', 'YYYY-MM-DD') to EVDS 'dd-mm-yyyy'.
 * For the period start we snap to the first day; for the end we snap to the last.
 */
export function toEvdsDate(iso: string, edge: "start" | "end"): string {
  const parts = iso.split("-");
  const year = Number(parts[0]);
  if (parts.length === 1) {
    return edge === "start" ? `01-01-${year}` : `31-12-${year}`;
  }
  const month = Number(parts[1]);
  if (parts.length === 2) {
    const day = edge === "start" ? 1 : lastDayOfMonth(year, month);
    return `${pad2(day)}-${pad2(month)}-${year}`;
  }
  const day = Number(parts[2]);
  return `${pad2(day)}-${pad2(month)}-${year}`;
}

/** EVDS JSON replaces "." with "_" in series column keys. */
export function seriesJsonKey(code: string): string {
  return code.replace(/\./g, "_");
}

// --------------------------------------------------------------------------
// Low-level request
// --------------------------------------------------------------------------

// Non-data columns in a series response.
const RESERVED_KEYS = new Set(["Tarih", "UNIXTIME", "YEARWEEK", "MONTHDAY", "YEAR", "Year"]);

/**
 * Perform a GET against EVDS. `path` is "" for the data endpoint or a catalog
 * segment like "categories/" or "serieList/". The evds3 API does NOT use "?";
 * the query string is glued to the path. `type=json` is always appended.
 */
async function evdsGet(path: string, params: Record<string, string | number | undefined>): Promise<unknown> {
  const apiKey = getApiKey();
  const parts: string[] = [];
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== "") parts.push(`${k}=${v}`);
  }
  parts.push("type=json");
  const url = `${getBaseUrl()}${path}${parts.join("&")}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), getTimeoutMs());
  let res: Response;
  try {
    res = await fetch(url, {
      method: "GET",
      redirect: "manual",
      headers: { key: apiKey, Accept: "application/json" },
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new EvdsError(`EVDS isteği zaman aşımına uğradı (${getTimeoutMs()} ms).`, "timeout");
    }
    throw new EvdsError(
      `EVDS'ye ağ bağlantısı kurulamadı: ${err instanceof Error ? err.message : String(err)}`,
      "network",
    );
  } finally {
    clearTimeout(timer);
  }

  // A redirect from the service usually means the base URL is wrong (e.g. the
  // retired evds2 path bouncing to the evds3 web UI).
  if (res.status >= 300 && res.status < 400) {
    throw new EvdsError(
      "EVDS isteği yönlendirildi — EVDS_BASE_URL yanlış olabilir (servis evds3/igmevdsms-dis altında). " +
        "Varsayılan tabanı kullanın.",
      "network",
    );
  }
  if (res.status === 401 || res.status === 403) {
    throw new EvdsError("EVDS erişimi reddedildi (401/403). API anahtarınızı kontrol edin.", "auth");
  }
  if (res.status === 429) {
    throw new EvdsError("EVDS hız sınırı aşıldı (429). Bir süre bekleyip tekrar deneyin.", "rate_limit");
  }
  if (res.status === 500) {
    // EVDS returns a generic 500 for most problems; the most common cause for a
    // well-formed request is an invalid/missing API key or an invalid series code.
    throw new EvdsError(
      "EVDS 500 döndürdü — büyük olasılıkla geçersiz/eksik API anahtarı veya geçersiz seri kodu. " +
        "EVDS_API_KEY ve seri kodunu kontrol edin.",
      "auth",
    );
  }
  if (res.status >= 500) {
    throw new EvdsError(`EVDS sunucu hatası (${res.status}). Daha sonra tekrar deneyin.`, "server");
  }
  if (!res.ok) {
    throw new EvdsError(`EVDS isteği başarısız (HTTP ${res.status}).`, "network");
  }

  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    if (text.includes("error-title") || text.toLowerCase().includes("error")) {
      throw new EvdsError("EVDS geçersiz seri kodu/parametre bildirdi (JSON yerine hata sayfası döndü).", "bad_response");
    }
    throw new EvdsError("EVDS JSON olmayan bir yanıt döndürdü (anahtar/endpoint sorunu olabilir).", "bad_response");
  }
}

// --------------------------------------------------------------------------
// Series data
// --------------------------------------------------------------------------

const SeriesResponseSchema = z
  .object({ items: z.array(z.record(z.string(), z.unknown())) })
  .passthrough();

export interface FetchObservationsOptions {
  code: string;
  start: string;
  end: string;
  frequency?: number;
  /** EVDS `formulas` code; omit or 0 for the raw level. */
  formula?: number;
  aggregation?: AggregationName;
}

function coerceValue(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === "") return null;
  if (typeof raw === "object") return null; // e.g. UNIXTIME {$numberLong: ...}
  const n = typeof raw === "number" ? raw : Number(String(raw).replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/**
 * Read the value column for an item. EVDS names it after the underscored code,
 * and appends "-<formula>" when a formula is applied (e.g. "TP_FG_J0-3"). We try
 * the exact key, then any "<key>-..." variant, then the first non-reserved column.
 */
function readObservation(item: Record<string, unknown>, preferredKey: string): Observation {
  const date = item["Tarih"] != null ? String(item["Tarih"]) : "";
  let key = preferredKey;
  if (!(preferredKey in item)) {
    const keys = Object.keys(item);
    key =
      keys.find((k) => k === preferredKey || k.startsWith(preferredKey + "-")) ??
      keys.find((k) => !RESERVED_KEYS.has(k)) ??
      preferredKey;
  }
  return { date, value: coerceValue(item[key]) };
}

/** Fetch a single series and return normalized observations (oldest → newest). */
export async function fetchObservations(opts: FetchObservationsOptions): Promise<Observation[]> {
  const json = await evdsGet("", {
    series: opts.code,
    startDate: toEvdsDate(opts.start, "start"),
    endDate: toEvdsDate(opts.end, "end"),
    frequency: opts.frequency,
    formulas: opts.formula,
    aggregationTypes: opts.aggregation,
  });

  const parsed = SeriesResponseSchema.safeParse(json);
  if (!parsed.success) {
    throw new EvdsError(
      `EVDS yanıtı beklenen şekilde değil (items dizisi yok). Ayrıntı: ${parsed.error.issues
        .map((i) => i.message)
        .join("; ")}`,
      "bad_response",
    );
  }

  const key = seriesJsonKey(opts.code);
  return parsed.data.items.map((item) => readObservation(item, key));
}

/** True when every observation value is null (EVDS returned the dates but no data). */
export function isAllNull(observations: Observation[]): boolean {
  return observations.length === 0 || observations.every((o) => o.value === null);
}

// --------------------------------------------------------------------------
// Catalog (categories / serieList) — used for verify + resolve
// --------------------------------------------------------------------------

function asArray(json: unknown): Record<string, unknown>[] {
  if (Array.isArray(json)) return json as Record<string, unknown>[];
  if (json && typeof json === "object") {
    const obj = json as Record<string, unknown>;
    for (const k of ["items", "serieList", "datagroups", "categories"]) {
      if (Array.isArray(obj[k])) return obj[k] as Record<string, unknown>[];
    }
  }
  throw new EvdsError("EVDS katalog yanıtı beklenen dizide değil.", "bad_response");
}

export interface CatalogSerie {
  code: string;
  name: string;
  datagroup?: string;
  frequency?: string;
}

export interface CatalogCategory {
  id: string;
  titleTr: string;
  datagroups: { code: string; name: string }[];
}

/** Flat category list (also used to validate the API key, like tcmb-py does). */
export async function getCategories(): Promise<{ id: string; titleTr: string }[]> {
  const json = await evdsGet("categories/", {});
  return asArray(json).map((r) => ({
    id: String(r["CATEGORY_ID"] ?? ""),
    titleTr: String(r["TOPIC_TITLE_TR"] ?? r["TOPIC_TITLE_ENG"] ?? ""),
  }));
}

/** Categories with their nested data groups (one call). */
export async function getCategoriesWithDatagroups(): Promise<CatalogCategory[]> {
  const json = await evdsGet("categories/withDatagroups/", {});
  return asArray(json).map((r) => ({
    id: String(r["CATEGORY_ID"] ?? ""),
    titleTr: String(r["TOPIC_TITLE_TR"] ?? r["TOPIC_TITLE_ENG"] ?? ""),
    datagroups: Array.isArray(r["DATAGROUPS"])
      ? (r["DATAGROUPS"] as Record<string, unknown>[]).map((g) => ({
          code: String(g["DATAGROUP_CODE"] ?? ""),
          name: String(g["DATAGROUP_NAME"] ?? g["DATAGROUP_TYPE"] ?? ""),
        }))
      : [],
  }));
}

export async function getSerieList(datagroup: string): Promise<CatalogSerie[]> {
  const json = await evdsGet("serieList/", { code: datagroup });
  return asArray(json).map((r) => ({
    code: String(r["SERIE_CODE"] ?? ""),
    name: String(r["SERIE_NAME"] ?? "").replace(/\s+/g, " ").trim(),
    datagroup: r["DATAGROUP_CODE"] != null ? String(r["DATAGROUP_CODE"]) : undefined,
    frequency: r["FREQUENCY_STR"] != null ? String(r["FREQUENCY_STR"]) : undefined,
  }));
}

function trLower(s: string): string {
  return s.toLocaleLowerCase("tr-TR");
}

function nameMatches(name: string, include: string[] = [], exclude: string[] = []): boolean {
  const n = trLower(name);
  if (!include.every((kw) => n.includes(trLower(kw)))) return false;
  if (exclude.some((kw) => n.includes(trLower(kw)))) return false;
  return true;
}

export interface ResolvedSeries {
  code: string;
  name: string;
  /** True when the code came from the catalog rather than a hard-coded value. */
  fromCatalog: boolean;
}

/**
 * Resolve a SeriesDef to a concrete EVDS code.
 *   - if `def.code` is set, return it as-is (no catalog call);
 *   - otherwise navigate the catalog (data group directly, or category → data
 *     groups → serieList) and pick the unique series matching the name filters.
 * Throws a descriptive error (listing candidates) when the match is ambiguous or
 * empty, so the operator can lock the code in series.ts.
 */
export async function resolveSeriesCode(def: SeriesDef): Promise<ResolvedSeries> {
  if (def.code) return { code: def.code, name: def.label, fromCatalog: false };

  const candidateGroups: string[] = [];
  if (def.datagroup) {
    candidateGroups.push(def.datagroup);
  } else if (def.categoryIncludes?.length) {
    const categories = await getCategoriesWithDatagroups();
    const cat = categories.find((c) => def.categoryIncludes!.some((kw) => trLower(c.titleTr).includes(trLower(kw))));
    if (!cat) {
      throw new EvdsError(
        `Kategori bulunamadı (${def.categoryIncludes.join(" / ")}). '${def.id}' serisi çözümlenemedi.`,
        "unresolved_series",
      );
    }
    for (const g of cat.datagroups) {
      if (!def.datagroupIncludes?.length || def.datagroupIncludes.some((kw) => trLower(g.name).includes(trLower(kw)))) {
        candidateGroups.push(g.code);
      }
    }
  } else {
    throw new EvdsError(`'${def.id}' için katalog ipucu yok (datagroup/categoryIncludes).`, "unresolved_series");
  }

  const matches: CatalogSerie[] = [];
  for (const group of candidateGroups) {
    const series = await getSerieList(group);
    for (const s of series) {
      if (nameMatches(s.name, def.resolveInclude, def.resolveExclude)) matches.push(s);
    }
    if (matches.length) break; // first group that yields a match wins
  }

  if (matches.length === 1) {
    return { code: matches[0].code, name: matches[0].name, fromCatalog: true };
  }
  if (matches.length === 0) {
    throw new EvdsError(
      `'${def.id}' serisi katalogda bulunamadı (gruplar: ${candidateGroups.join(", ") || "—"}). ` +
        "Filtreleri kontrol edip kodu series.ts içine sabitleyin.",
      "unresolved_series",
    );
  }
  const top = matches.slice(0, 8).map((m) => `${m.code} = ${m.name}`).join(" | ");
  throw new EvdsError(
    `'${def.id}' için birden fazla aday bulundu; tek bir kod seçilemedi. Adaylar: ${top}. ` +
      "Doğru kodu series.ts içine sabitleyin.",
    "unresolved_series",
  );
}
