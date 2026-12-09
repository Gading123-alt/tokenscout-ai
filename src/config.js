// Central configuration. Everything tunable comes from the environment so an
// API key can be dropped in later without touching code (see CONCEPT.md §3).

function intFromEnv(name, fallback) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) ? n : fallback;
}

export const config = {
  // --- CoinGecko main API ---
  coingeckoBaseUrl: process.env.COINGECKO_BASE_URL || 'https://api.coingecko.com/api/v3',
  coingeckoApiKey: process.env.COINGECKO_API_KEY || '',
  // 'demo' -> x-cg-demo-api-key header, 'pro' -> x-cg-pro-api-key header
  coingeckoKeyType: (process.env.COINGECKO_KEY_TYPE || 'demo').toLowerCase(),

  // --- GeckoTerminal (CoinGecko on-chain API) ---
  geckoterminalBaseUrl: process.env.GECKOTERMINAL_BASE_URL || 'https://api.geckoterminal.com/api/v2',

  // --- Solana RPC ---
  solanaRpcUrl: process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com',

  // --- Politeness / rate limits ---
  // Public CoinGecko tier is roughly 5-15 calls/min; 6.5s spacing is safe.
  // When a key is configured the caller may lower this via env.
  cgMinIntervalMs: intFromEnv('CG_MIN_INTERVAL_MS', 6500),
  solanaMinIntervalMs: intFromEnv('SOLANA_MIN_INTERVAL_MS', 350),

  // --- Scan shape ---
  poolPages: intFromEnv('SCAN_POOL_PAGES', 2),          // new_pools pages to pull
  verifyTopN: intFromEnv('SCAN_VERIFY_TOP_N', 12),      // tokens fully verified on-chain
  signatureSample: intFromEnv('SCAN_SIGNATURE_SAMPLE', 100),

  // --- Dashboard server ---
  port: intFromEnv('PORT', 4173),

  // --- Cache TTLs (ms) ---
  cacheTtl: {
    newPools: 60_000,
    contractLookup: 24 * 60 * 60 * 1000,
    markets: 5 * 60 * 1000,
    mintInfo: 10 * 60 * 1000,
    largestAccounts: 10 * 60 * 1000,
    signatures: 2 * 60 * 1000,
  },
};

export function coingeckoHeaders() {
  const headers = { accept: 'application/json' };
  if (config.coingeckoApiKey) {
    const name = config.coingeckoKeyType === 'pro' ? 'x-cg-pro-api-key' : 'x-cg-demo-api-key';
    headers[name] = config.coingeckoApiKey;
  }
  return headers;
}
