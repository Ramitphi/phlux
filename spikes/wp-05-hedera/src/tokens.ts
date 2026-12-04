// Task 1: list SODAX swap tokens on Hedera, pick out the stock tokens, and cross-check each on the mirror node.
import { MIRROR, evmToHederaId, getJson, sodaxTokens, writeOut } from './lib.ts';

const WATCH = ['GOOGL', 'AAPL', 'NVDA', 'TSLA'];
// SODAX SpokeAssetManager on Hedera, per https://docs.sodax.com/developers/how-to/robinhood-stocks
const SPOKE_ASSET_MANAGER = '0.0.10495847';

async function mirrorToken(id: string) {
  const t = await getJson(`${MIRROR}/tokens/${id}`);
  const fees = t.custom_fees ?? {};
  return {
    mirrorSymbol: t.symbol, mirrorName: t.name, type: t.type, decimals: Number(t.decimals),
    totalSupply: t.total_supply, supplyType: t.supply_type, treasury: t.treasury_account_id,
    kycKey: !!t.kyc_key, freezeKey: !!t.freeze_key, freezeDefault: t.freeze_default,
    wipeKey: !!t.wipe_key, pauseKey: !!t.pause_key, adminKey: !!t.admin_key, supplyKey: !!t.supply_key,
    feeScheduleKey: !!t.fee_schedule_key,
    customFees: (fees.fixed_fees?.length ?? 0) + (fees.fractional_fees?.length ?? 0) + (fees.royalty_fees?.length ?? 0),
  };
}

async function heldBy(account: string, tokenId: string) {
  const r = await getJson(`${MIRROR}/accounts/${account}/tokens?token.id=${tokenId}`);
  return r.tokens?.[0]?.balance ?? null;
}

const hedera = await sodaxTokens('hedera');
const robinhood = await sodaxTokens('robinhood');
const stocks = hedera.filter((t) => t.isRwa);

const rows: any[] = [];
for (const t of [...hedera.filter((x) => x.symbol === 'USDC'), ...stocks]) {
  const id = evmToHederaId(t.address);
  const m = await mirrorToken(id);
  const rh = robinhood.find((r) => r.symbol === t.symbol);
  rows.push({
    symbol: t.symbol, name: t.name, isRwa: !!t.isRwa, hederaTokenId: id, evmAddress: t.address,
    sodaxDecimals: t.decimals, hubAsset: t.hubAsset,
    robinhoodChain: rh ? { address: rh.address, decimals: rh.decimals } : null,
    mirror: m,
    decimalsMatch: m.decimals === t.decimals,
    heldBySpokeAssetManager: t.isRwa ? await heldBy(SPOKE_ASSET_MANAGER, id) : undefined,
  });
}

const flagged = rows.filter((r) => r.mirror.kycKey || r.mirror.freezeKey || r.mirror.customFees > 0 || !r.decimalsMatch);
const summary = {
  fetchedAt: new Date().toISOString(),
  source: 'GET https://api.sodax.com/v1/swaps/tokens/hedera + mirror node /tokens/{id}',
  hederaTokenCount: hedera.length,
  stockTokenCount: stocks.length,
  watchlist: Object.fromEntries(WATCH.map((s) => [s, rows.find((r) => r.symbol === s)?.hederaTokenId ?? 'MISSING'])),
  flaggedKycFreezeOrFees: flagged.map((r) => `${r.symbol}: kyc=${r.mirror.kycKey} freeze=${r.mirror.freezeKey} fees=${r.mirror.customFees}`),
  nonStockHederaTokens: hedera.filter((t) => !t.isRwa).map((t) => t.symbol),
};
console.log(JSON.stringify(summary, null, 2));
writeOut('tokens.json', { summary, tokens: rows });
