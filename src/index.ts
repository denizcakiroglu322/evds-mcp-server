#!/usr/bin/env node
/**
 * EVDS MCP Server — Türkiye economic data (TCMB EVDS) as curated tools.
 *
 * Stateless: no database, no cache. Every tool call goes live to EVDS.
 * Transport: stdio. Auth: EVDS_API_KEY (HTTP header).
 */

import "dotenv/config";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";

import { registerFxTool } from "./tools/fx.js";
import { registerInflationTool } from "./tools/inflation.js";
import { registerPolicyRateTool } from "./tools/policyRate.js";
import { registerTradeBalanceTool } from "./tools/tradeBalance.js";
import { registerGrowthTool } from "./tools/growth.js";
import { registerCompareIndicatorsTool } from "./tools/compareIndicators.js";

const NAME = "evds-mcp-server";
const VERSION = "0.1.0";

const HELP = `${NAME} v${VERSION}
Türkiye ekonomik verisi (TCMB EVDS) için MCP server. stdio üzerinden çalışır.

Araçlar: get_fx, get_inflation, get_policy_rate, get_trade_balance, get_growth, compare_indicators

Kurulum:
  EVDS_API_KEY ortam değişkenini ayarlayın (.env veya MCP istemci 'env').
  Ücretsiz anahtar: https://evds2.tcmb.gov.tr

Çalıştırma:
  node dist/index.js          # MCP istemcisi tarafından stdio ile başlatılır
  npm run verify              # seri kodlarını canlı katalogdan doğrular
`;

function buildServer(): McpServer {
  const server = new McpServer({ name: NAME, version: VERSION });
  registerFxTool(server);
  registerInflationTool(server);
  registerPolicyRateTool(server);
  registerTradeBalanceTool(server);
  registerGrowthTool(server);
  registerCompareIndicatorsTool(server);
  return server;
}

async function main(): Promise<void> {
  if (process.argv.includes("--help") || process.argv.includes("-h")) {
    // CLI invocation, not an MCP session — stdout is fine here.
    process.stdout.write(HELP);
    return;
  }

  if (!process.env.EVDS_API_KEY?.trim()) {
    // stdio servers must not write to stdout; use stderr for diagnostics.
    console.error(
      "[evds-mcp-server] UYARI: EVDS_API_KEY tanımlı değil. Araç çağrıları, anahtar ayarlanana kadar hata döndürecek.",
    );
  }

  const server = buildServer();
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error(`[evds-mcp-server] v${VERSION} stdio üzerinde çalışıyor (6 araç kayıtlı).`);
}

main().catch((error) => {
  console.error("[evds-mcp-server] Sunucu hatası:", error);
  process.exit(1);
});
