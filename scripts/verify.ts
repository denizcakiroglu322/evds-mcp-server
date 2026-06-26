#!/usr/bin/env tsx
/**
 * First-run verification (run with YOUR EVDS_API_KEY):
 *
 *   npm run verify
 *
 * What it does:
 *   1. Confirms the API key works (a real call).
 *   2. For every curated series: resolves the code (catalog when needed),
 *      fetches a recent sample, and prints the OFFICIAL EVDS label so you can
 *      confirm it is the right series.
 *   3. Lists candidates/data-group contents for the unverified series so you can
 *      lock exact codes into src/series.ts.
 *   4. Prints a real get_fx USD sample to confirm the output schema.
 *
 * It only READS from EVDS. Nothing is modified.
 */

import "dotenv/config";
import {
  allSeriesForVerification,
  fxSeries,
  INFLATION_SERIES,
  GDP_SERIES,
  TRADE_SERIES,
  type SeriesDef,
} from "../src/series.js";
import {
  EvdsError,
  fetchObservations,
  getSerieList,
  isAllNull,
  resolveSeriesCode,
  type CatalogSerie,
} from "../src/evds.js";
import { FORMULA } from "../src/constants.js";
import { buildIndicatorOutput } from "../src/format.js";
import type { Observation } from "../src/types.js";

function recentWindow(yearsBack: number): { start: string; end: string } {
  const now = new Date();
  const end = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  const start = `${now.getFullYear() - yearsBack}-01`;
  return { start, end };
}

const serieListCache = new Map<string, CatalogSerie[]>();
async function officialName(datagroup: string | undefined, code: string): Promise<string | undefined> {
  if (!datagroup) return undefined;
  try {
    if (!serieListCache.has(datagroup)) serieListCache.set(datagroup, await getSerieList(datagroup));
    return serieListCache.get(datagroup)!.find((s) => s.code === code)?.name;
  } catch {
    return undefined;
  }
}

function lastNonNull(obs: Observation[]): Observation | undefined {
  for (let i = obs.length - 1; i >= 0; i--) if (obs[i].value !== null) return obs[i];
  return undefined;
}

const ok = (s: string) => `\x1b[32m${s}\x1b[0m`;
const warn = (s: string) => `\x1b[33m${s}\x1b[0m`;
const bad = (s: string) => `\x1b[31m${s}\x1b[0m`;
const dim = (s: string) => `\x1b[2m${s}\x1b[0m`;

async function verifyOne(def: SeriesDef, win: { start: string; end: string }): Promise<boolean> {
  try {
    const resolved = await resolveSeriesCode(def);
    const obs = await fetchObservations({
      code: resolved.code,
      start: win.start,
      end: win.end,
      frequency: def.defaultFrequency,
      formula: FORMULA.level,
    });
    const name = (await officialName(def.datagroup, resolved.code)) ?? resolved.name;
    const empty = isAllNull(obs);
    const last = lastNonNull(obs);
    const codeNote = resolved.fromCatalog ? warn(`(katalogdan: ${resolved.code})`) : "";
    const status = empty ? warn("VERİ YOK") : ok("OK");
    console.log(
      `  ${status}  ${def.id.padEnd(22)} ${resolved.code.padEnd(22)} ${codeNote}\n` +
        `        ${dim(name ?? "")}\n` +
        (last ? `        son: ${last.date} = ${last.value}\n` : "") +
        (def.verified ? "" : `        ${warn("verified:false — kodu teyit edin")}\n`),
    );
    return !empty;
  } catch (err) {
    const msg = err instanceof EvdsError ? `${err.kind}: ${err.message}` : String(err);
    console.log(`  ${bad("HATA")}  ${def.id.padEnd(22)} ${dim(msg)}`);
    return false;
  }
}

async function listGroup(title: string, datagroup: string, filter?: (s: CatalogSerie) => boolean) {
  console.log(`\n${title} (veri grubu: ${datagroup})`);
  try {
    const series = await getSerieList(datagroup);
    for (const s of series.filter((x) => (filter ? filter(x) : true)).slice(0, 25)) {
      console.log(`  ${s.code.padEnd(24)} ${dim(s.name)}`);
    }
  } catch (err) {
    console.log(`  ${bad("liste alınamadı")}: ${err instanceof Error ? err.message : String(err)}`);
  }
}

async function main() {
  if (!process.env.EVDS_API_KEY?.trim()) {
    console.error(bad("EVDS_API_KEY tanımlı değil. .env dosyasına ekleyip tekrar deneyin."));
    process.exit(1);
  }

  console.log("EVDS seri kodu doğrulama\n========================");
  const win = recentWindow(2);
  console.log(dim(`Örnek dönem: ${win.start} → ${win.end}\n`));

  console.log("Seriler:");
  const series = allSeriesForVerification();
  let okCount = 0;
  for (const def of series) {
    if (await verifyOne(def, win)) okCount++;
  }
  console.log(`\nÖzet: ${okCount}/${series.length} seri veri döndürdü.`);

  // Help the operator lock the unverified codes.
  await listGroup("Çekirdek (özel kapsamlı TÜFE) adayları", INFLATION_SERIES.cekirdek.datagroup!);
  await listGroup("GSYİH serileri (toplam serisini seçin)", GDP_SERIES.datagroup!, (s) =>
    s.name.toLocaleLowerCase("tr-TR").includes("gayri safi"),
  );
  console.log(
    dim(
      "\nDış ticaret (ihracat/ithalat) kodları kategori taramasıyla çözümlenir; " +
        "yukarıdaki 'trade_export/trade_import' satırlarında bulunan kodu src/series.ts içine yazabilirsiniz.",
    ),
  );

  // Confirm the output schema with a real get_fx USD (satış) call.
  console.log("\nÖrnek get_fx USD (satış) çıktısı (ortak şema):\n---------------------------------------------");
  try {
    const def = fxSeries("USD", "satis");
    const obs = await fetchObservations({
      code: def.code,
      start: recentWindow(0).start,
      end: recentWindow(0).end,
      frequency: def.defaultFrequency,
    });
    const out = buildIndicatorOutput({
      code: def.code,
      label: def.label,
      unit: def.unit,
      basis: def.basisLevel,
      observations: obs.slice(-5),
    });
    console.log(JSON.stringify(out, null, 2));
  } catch (err) {
    console.log(bad(`get_fx örneği başarısız: ${err instanceof Error ? err.message : String(err)}`));
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
