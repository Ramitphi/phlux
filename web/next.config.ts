import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // @phlux/config ships TypeScript source; let Next compile it.
  transpilePackages: ['@phlux/config'],
  webpack: (config) => {
    // WalletConnect pulls optional Node-only deps; they are not needed in the browser.
    config.externals.push('pino-pretty', 'lokijs', 'encoding');
    // wagmi/connectors re-exports Base Account (CDP SDK, optional x402 peers) and MetaMask SDK
    // (React Native storage); none of these optional modules run in our browser build. Stub them.
    config.resolve.alias = {
      ...config.resolve.alias,
      ...Object.fromEntries(
        [
          '@x402/core/client',
          '@x402/evm',
          '@x402/evm/exact/client',
          '@x402/evm/upto/client',
          '@x402/svm/exact/client',
          '@react-native-async-storage/async-storage',
        ].map((m) => [m, false]),
      ),
    };
    return config;
  },
};

export default nextConfig;
