// ENS name availability + price on Ethereum mainnet, plus per-subname cost estimates. Read-only.
import { createPublicClient, http, parseAbi, formatEther, formatGwei, keccak256, toHex } from "viem";
import { base, mainnet } from "viem/chains";
import { writeOut } from "./lib.ts";

// Source: https://docs.ens.domains/learn/deployments (ENSv2 is the default for new .eth registrations)
const ENSV2_ETH_REGISTRAR = "0xd6d8369e55c94ae8afa714e6cf7ab5be54d5cc81";
const ENSV1_CONTROLLER = "0x59E16fcCd424Cc24e280Be16E11Bcd56fb0CE547"; // legacy; new registrations disabled
const BASE_REGISTRAR = "0x57f1887a8BF19b14fC0dF6Fd9B2acc9Af147eA85"; // .eth BaseRegistrarImplementation (ENSv1 tokens)
const USDC = "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48"; // payment token listed on docs.ens.domains/ensv2/eth-registrar
// Source: https://data.chain.link/feeds/ethereum/mainnet/eth-usd
const ETH_USD = "0x5f4eC3Df9cbd43714FE2740f5E3616155c5b8419";

const NAMES = ["phlux", "phluxagent", "phlux-agents", "phluxai"];
const ONE_YEAR = 31536000n;

const l1 = createPublicClient({ chain: mainnet, transport: http("https://ethereum-rpc.publicnode.com") });
const l2 = createPublicClient({ chain: base, transport: http("https://base-rpc.publicnode.com") });
const v2 = parseAbi([
  "function isAvailable(string label) view returns (bool)",
  "function getRegisterPrice(string label, uint64 duration, address paymentToken) view returns (uint256 base, uint256 premium)",
  "error NameNotAvailable(string label)", // getRegisterPrice reverts with this for taken names
]);
const v1 = parseAbi([
  "function available(string label) view returns (bool)",
  "function rentPrice(string label, uint256 duration) view returns ((uint256 base, uint256 premium) price)",
]);
const registrar = parseAbi(["function nameExpires(uint256 id) view returns (uint256)"]);
const feed = parseAbi(["function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)"]);

const ethUsd = Number((await l1.readContract({ address: ETH_USD, abi: feed, functionName: "latestRoundData" }))[1]) / 1e8;

const names = [];
for (const label of NAMES) {
  const [availV2, expires, availV1, priceV1] = await Promise.all([
    l1.readContract({ address: ENSV2_ETH_REGISTRAR, abi: v2, functionName: "isAvailable", args: [label] }),
    l1.readContract({ address: BASE_REGISTRAR, abi: registrar, functionName: "nameExpires", args: [BigInt(keccak256(toHex(label)))] }),
    l1.readContract({ address: ENSV1_CONTROLLER, abi: v1, functionName: "available", args: [label] }),
    l1.readContract({ address: ENSV1_CONTROLLER, abi: v1, functionName: "rentPrice", args: [label, ONE_YEAR] }),
  ]);
  const reg = availV2
    ? await l1.readContract({ address: ENSV2_ETH_REGISTRAR, abi: v2, functionName: "getRegisterPrice", args: [label, ONE_YEAR, USDC] })
    : null;
  names.push({
    name: `${label}.eth`, ensv2Available: availV2,
    ensv2RegisterUsdc1y: reg ? Number(reg[0] + reg[1]) / 1e6 : null, ensv2PremiumUsdc: reg ? Number(reg[1]) / 1e6 : null,
    expiresV1: expires > 0n ? new Date(Number(expires) * 1000).toISOString() : null,
    currentAddr: availV2 ? null : await l1.getEnsAddress({ name: `${label}.eth` }).catch(() => null),
    ensv1Available: availV1, ensv1RentPriceEth1y: formatEther(priceV1.base + priceV1.premium),
  });
}

// Per-subname cost. Gas units are observed medians of successful mainnet txs (eth.blockscout.com, 2026-12-04):
// NameWrapper.setSubnodeRecord ≈ 140,972; PublicResolverV2.setText ≈ 93,526 (first write of a key).
// Inside a resolver multicall each extra setText costs less (no 21k base); we assume ~70k per record.
const GAS = { createSubname: 140_972, setTextFirst: 93_526, setTextInMulticall: 70_000 };
const RECORDS_PER_AGENT = 6; // see README "ENS plan" for the key list
const [l1Gas, l2Gas] = await Promise.all([l1.getGasPrice(), l2.getGasPrice()]);
const gasUnitsPerAgentL1 = GAS.createSubname + GAS.setTextFirst + (RECORDS_PER_AGENT - 1) * GAS.setTextInMulticall;
const usd = (units: number, price: bigint) => (units * Number(price) / 1e18) * ethUsd;

const out = {
  fetchedAt: new Date().toISOString(), ethUsd, registrar: { ensv2: ENSV2_ETH_REGISTRAR, ensv1Legacy: ENSV1_CONTROLLER }, names,
  subnameCost: {
    assumptions: { ...GAS, recordsPerAgent: RECORDS_PER_AGENT, gasUnitsPerAgent: gasUnitsPerAgentL1 },
    l1GasGwei: formatGwei(l1Gas), baseGasGwei: formatGwei(l2Gas),
    l1NameWrapperPerAgentUsd: usd(gasUnitsPerAgentL1, l1Gas),
    l1RecordsOnlyPerAgentUsd: usd(gasUnitsPerAgentL1 - GAS.createSubname, l1Gas), // ENSv2 wildcard resolver: no mint
    durinBaseL2PerAgentUsd: usd(gasUnitsPerAgentL1, l2Gas), // execution gas only; Base L1 data fee adds cents at most
    offchainGatewayPerAgentUsd: 0,
    oneTimeL1SetResolverUsd: usd(GAS.setTextFirst, l1Gas), // ~ setResolver + setL2Registry, order of magnitude
  },
};
console.table(names);
console.log(out.subnameCost);
writeOut("ens", out);
