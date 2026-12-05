import type { ChainKey } from './types';

/**
 * Live PhluxVaultFactory deployments (WP-09 scripts, broadcast by the builder on 2026-12-05).
 * Same CREATE2 address on every chain: deployer 0x4e59b44847b379578588920cA78FbF26c0B4956C,
 * salt keccak256("phlux.vault.factory.v1"), constructor arg = ADMIN. See contracts/DEPLOY.md.
 * Full records per chain: contracts/deployments/<chain>.json.
 */
export const VAULT_FACTORY_ADDRESS = '0x29280D2DB68C4Ed9087C1f5DA64876c030A01199' as const;

/** Factory admin (sets chain config; can also create vaults on an owner's behalf). Not the agent key. */
export const VAULT_FACTORY_ADMIN = '0x9f90F409384F5c6b49537D4A6d5bD277b1C0f967' as const;

export interface FactoryDeployment {
  chain: ChainKey;
  chainId: number;
  factory: `0x${string}`;
  /** Factory creation tx (call to the deterministic deployer). */
  factoryTx: `0x${string}`;
  /** setChainConfig tx. */
  configTx: `0x${string}`;
  block: number;
  /** Explorer page for the factory: the source for this record. */
  explorerUrl: string;
}

export const FACTORY_DEPLOYMENTS: Partial<Record<ChainKey, FactoryDeployment>> = {
  // https://basescan.org/address/0x29280D2DB68C4Ed9087C1f5DA64876c030A01199
  base: {
    chain: 'base',
    chainId: 8453,
    factory: VAULT_FACTORY_ADDRESS,
    factoryTx: '0xa46a83d21302a56ac033922d5d601b467437ea5e3355f28e4d6894d3b3b9384c',
    configTx: '0x0eec1dfb22f4da2c6c02e0a82f3f6bd30a1aa103cbd3488a3a873dd259a48ba5',
    block: 66500072,
    explorerUrl: 'https://basescan.org/address/0x29280D2DB68C4Ed9087C1f5DA64876c030A01199',
  },
  // https://arbiscan.io/address/0x29280D2DB68C4Ed9087C1f5DA64876c030A01199
  arbitrum: {
    chain: 'arbitrum',
    chainId: 42161,
    factory: VAULT_FACTORY_ADDRESS,
    factoryTx: '0xb801547e1b3b375f0c0586cbd29c1ac0731606334305765b278ca562826bd89c',
    configTx: '0xa3aeb140a3142853207f854f223d35b42bb16170e2994686adffe723b1e54415',
    block: 530510183,
    explorerUrl: 'https://arbiscan.io/address/0x29280D2DB68C4Ed9087C1f5DA64876c030A01199',
  },
  // https://robinhoodchain.blockscout.com/address/0x29280D2DB68C4Ed9087C1f5DA64876c030A01199
  robinhood: {
    chain: 'robinhood',
    chainId: 4663,
    factory: VAULT_FACTORY_ADDRESS,
    factoryTx: '0x8765f9a912a3fc15f7453f1f6ea199d03b138aee420d5c80fb44078f1e543b62',
    configTx: '0x674f1d9b1b8742f108442c282d33c9c885618210b144dfde45b09c26bb585e93',
    block: 130813412,
    explorerUrl: 'https://robinhoodchain.blockscout.com/address/0x29280D2DB68C4Ed9087C1f5DA64876c030A01199',
  },
};

/** Factory address on `chain`, or null where no factory is deployed (Ethereum, Hedera, Solana). */
export const factoryFor = (chain: ChainKey): `0x${string}` | null =>
  FACTORY_DEPLOYMENTS[chain]?.factory ?? null;
