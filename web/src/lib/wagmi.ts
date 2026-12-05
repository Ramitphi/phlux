import { CHAINS, VAULT_CHAINS, type ChainConfig } from '@phlux/config';
import { createConfig, http } from 'wagmi';
import { injected, walletConnect } from 'wagmi/connectors';
import { defineChain, type Chain } from 'viem';

/** Build a viem chain from the shared registry so RPCs/ids live only in @phlux/config. */
function toViemChain(c: ChainConfig): Chain {
  if (c.chainId == null) throw new Error(`${c.key} has no EVM chain id`);
  return defineChain({
    id: c.chainId,
    name: c.name,
    nativeCurrency: { name: c.nativeSymbol, symbol: c.nativeSymbol, decimals: 18 },
    rpcUrls: { default: { http: c.rpcUrls } },
    blockExplorers: { default: { name: 'Explorer', url: c.explorerUrl } },
  });
}

/**
 * EVM chains the web app connects to: the vault chains (Base first, the default vault chain).
 * Ethereum is quote-only; Hedera is reached via SODAX by the agent.
 */
export const WEB_CHAINS = VAULT_CHAINS.map((k) => toViemChain(CHAINS[k])) as [Chain, ...Chain[]];

const wcProjectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? '';
const hasWalletConnect = wcProjectId !== '' && wcProjectId !== 'placeholder';

export const wagmiConfig = createConfig({
  chains: WEB_CHAINS,
  connectors: [
    injected(),
    ...(hasWalletConnect ? [walletConnect({ projectId: wcProjectId, showQrModal: true })] : []),
  ],
  transports: Object.fromEntries(WEB_CHAINS.map((c) => [c.id, http()])),
  ssr: true,
});
