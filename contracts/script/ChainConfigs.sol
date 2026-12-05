// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PhluxVault} from "../src/PhluxVault.sol";
import {PhluxVaultFactory} from "../src/PhluxVaultFactory.sol";

/// @title ChainConfigs
/// @notice Per-chain PhluxVaultFactory config (WP-09). Every address has its source next to it, and all were
///         checked to have code onchain on 2026-12-05 (`cast codesize`).
/// @dev Stock tokens are copied from `config/src/assets.data.ts`; keep the two in sync.
library ChainConfigs {
    error UnsupportedChain(uint256 chainId);

    uint256 internal constant ETHEREUM = 1;
    uint256 internal constant BASE = 8453;
    uint256 internal constant ROBINHOOD = 4663;
    uint256 internal constant ARBITRUM = 42161;

    // Uniswap Permit2, same address on every chain: https://github.com/Uniswap/permit2#deployment-addresses
    address internal constant PERMIT2 = 0x000000000022D473030F116dDEE9F6B43aC78BA3;
    // Circle CCTP v2 TokenMessengerV2, same address on Ethereum, Base and Arbitrum:
    // https://developers.circle.com/cctp/evm-smart-contracts
    address internal constant CCTP_TOKEN_MESSENGER_V2 = 0x28b5a0e9C621a5BadaA536219b3a228C8168cf5d;
    // LI.FI diamond on Ethereum, Base and Arbitrum: `transactionRequest.to` / `estimate.approvalAddress` of
    // GET https://li.quest/v1/quote?fromChain=8453&toChain=4663&fromToken=<USDC>... (LI.FI API, 2026-12-05).
    address internal constant LIFI_DIAMOND = 0x1231DEB6f5749EF6cE6943a275A1D3E7486F4EaE;

    // Default agent policy, in cash-token units (USDC and USDG both have 6 decimals):
    // $100 per trade, $500 per UTC day, no bridging until the owner raises it.
    uint256 internal constant MAX_TRADE = 100e6;
    uint256 internal constant DAILY_CAP = 500e6;
    uint256 internal constant DAILY_BRIDGE_CAP = 0;

    // ---------------------------------------------------------------- Base (8453)
    // USDC: https://developers.circle.com/stablecoins/usdc-contract-addresses
    address internal constant BASE_USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    // Universal Router, https://github.com/Uniswap/universal-router/blob/main/deploy-addresses/base.json
    // V2_1_2 is the `to` the Uniswap Trading API returns for /swap on 8453; V2 is the v4 launch router.
    address internal constant BASE_UR_V2_1_2 = 0xd6145b2D3F379919E8CdEda7B97e37c4b2Ca9c40;
    address internal constant BASE_UR_V2 = 0x6fF5693b99212Da76ad316178A184AB56D299b43;
    // Coinbase B20 stock tokens (8 decimals): https://api.coinbase.com/v1/tokenized-stocks
    address internal constant BASE_GOOGLC = 0xb2000000000000000000002D0BA3164cc74f58B7;
    address internal constant BASE_AAPLC = 0xb200000000000000000000C2e324d24d7eEcd1fb;
    address internal constant BASE_NVDAC = 0xb20000000000000000000078ee7ce2fE4908108C;
    address internal constant BASE_TSLAC = 0xb2000000000000000000001e800a7f5189430cD0;

    // ---------------------------------------------------------------- Ethereum (1)
    // USDC: https://developers.circle.com/stablecoins/usdc-contract-addresses
    address internal constant ETH_USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    // https://github.com/Uniswap/universal-router/blob/main/deploy-addresses/mainnet.json
    address internal constant ETH_UR_V2_1_2 = 0x23617e59A5925b2A4Bf75d73ff6711cD0b29De85;
    address internal constant ETH_UR_V2 = 0x66a9893cC07D91D95644AEDD05D03f95e1dBA8Af;
    // Ondo Global Markets tokens (18 decimals): https://docs.ondo.finance/addresses (spikes/wp-03-quotes)
    address internal constant ETH_GOOGLON = 0xbA47214eDd2bb43099611b208f75E4b42FDcfEDc;
    address internal constant ETH_AAPLON = 0x14c3abF95Cb9C93a8b82C1CdCB76D72Cb87b2d4c;
    address internal constant ETH_NVDAON = 0x2D1F7226Bd1F780AF6B9A49DCC0aE00E8Df4bDEE;
    address internal constant ETH_TSLAON = 0xf6b1117ec07684D3958caD8BEb1b302bfD21103f;

    // ---------------------------------------------------------------- Robinhood Chain (4663)
    // USDG (cash token here, no Circle USDC): https://robinhoodchain.blockscout.com/token/0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168
    address internal constant RH_USDG = 0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168;
    // https://github.com/Uniswap/universal-router/blob/main/deploy-addresses/robinhood.json
    address internal constant RH_UR_V2_1_2 = 0x204FAca1764B154221e35c0d20aBb3c525710498;
    // LI.FI diamond on 4663: `transactionRequest.to` of GET https://li.quest/v1/quote?fromChain=4663...
    address internal constant RH_LIFI_DIAMOND = 0xB477751B76CF82d00a686A1232f5fCD772414Af3;
    // Robinhood stock tokens (18 decimals), https://robinhoodchain.blockscout.com/token/<address>
    address internal constant RH_GOOGL = 0x2e0847E8910a9732eB3fb1bb4b70a580ADAD4FE3;
    address internal constant RH_AAPL = 0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9;
    address internal constant RH_NVDA = 0xd0601CE157Db5bdC3162BbaC2a2C8aF5320D9EEC;
    address internal constant RH_TSLA = 0x322F0929c4625eD5bAd873c95208D54E1c003b2d;
    // Ondo tokens bridged to Robinhood Chain, https://robinhoodchain.blockscout.com/token/<address>
    address internal constant RH_GOOGLON = 0xe10cc5f0cd0C90322ebEB33e7757B2c9090146DC;
    address internal constant RH_AAPLON = 0x9Bf86418CaF2b7a939603d6c24219a77Bf7F9b33;
    address internal constant RH_NVDAON = 0xf1b95AE4E7700b962714702EA53784Dc8492a856;
    address internal constant RH_TSLAON = 0xB197F36C25BA9b66960688882A4dC595C6b04309;

    // ---------------------------------------------------------------- Arbitrum One (42161)
    // Vault + cash chain only (WP-38): no stock token has a Uniswap route on 42161 (spikes/wp-38-arbitrum),
    // so the token list is just USDC. Addresses below could not be `cast codesize`-checked: Arbitrum RPCs
    // are blocked in the WP-38 environment. Run the check in DEPLOY.md step 6 before broadcasting.
    // Native USDC: https://developers.circle.com/stablecoins/usdc-contract-addresses
    address internal constant ARB_USDC = 0xaf88d065e77c8cC2239327C5EDb3A432268e5831;
    // https://github.com/Uniswap/universal-router/blob/main/deploy-addresses/arbitrum.json
    // V2_1_2 is the `to` the Uniswap Trading API returns for /swap on 42161 (checked 2026-12-05); V2 is the v4 launch router.
    address internal constant ARB_UR_V2_1_2 = 0x2d01411773c8C24805306E89A41F7855C3c4Fe65;
    address internal constant ARB_UR_V2 = 0xA51afAFe0263b40EdaEf0Df8781eA9aa03E381a3;

    // CCTP v2 TokenMessengerV2 is CREATE2-deployed at the same address on every EVM chain, Arbitrum included:
    // https://developers.circle.com/cctp/evm-smart-contracts  (CCTP_TOKEN_MESSENGER_V2 above)
    // LI.FI diamond on 42161: `transactionRequest.to` of GET https://li.quest/v1/quote?fromChain=42161&toChain=8453...
    // (2026-12-05), same address as on Ethereum/Base (LIFI_DIAMOND above).

    /// @notice Factory config for `chainId`. Reverts on chains Phlux does not deploy to.
    function get(uint256 chainId) internal pure returns (PhluxVaultFactory.ChainConfig memory c) {
        c.permit2 = PERMIT2;
        c.defaultPolicy = PhluxVault.Policy(MAX_TRADE, DAILY_CAP, DAILY_BRIDGE_CAP);
        if (chainId == BASE) {
            c.cashToken = BASE_USDC;
            c.targets = _list(BASE_UR_V2_1_2, BASE_UR_V2, PERMIT2, LIFI_DIAMOND, CCTP_TOKEN_MESSENGER_V2);
            c.tokens = _list(BASE_USDC, BASE_GOOGLC, BASE_AAPLC, BASE_NVDAC, BASE_TSLAC);
        } else if (chainId == ETHEREUM) {
            c.cashToken = ETH_USDC;
            c.targets = _list(ETH_UR_V2_1_2, ETH_UR_V2, PERMIT2, LIFI_DIAMOND, CCTP_TOKEN_MESSENGER_V2);
            c.tokens = _list(ETH_USDC, ETH_GOOGLON, ETH_AAPLON, ETH_NVDAON, ETH_TSLAON);
        } else if (chainId == ROBINHOOD) {
            c.cashToken = RH_USDG;
            c.targets = new address[](3);
            (c.targets[0], c.targets[1], c.targets[2]) = (RH_UR_V2_1_2, PERMIT2, RH_LIFI_DIAMOND);
            c.tokens = new address[](9);
            c.tokens[0] = RH_USDG;
            (c.tokens[1], c.tokens[2], c.tokens[3], c.tokens[4]) = (RH_GOOGL, RH_AAPL, RH_NVDA, RH_TSLA);
            (c.tokens[5], c.tokens[6], c.tokens[7], c.tokens[8]) = (RH_GOOGLON, RH_AAPLON, RH_NVDAON, RH_TSLAON);
        } else if (chainId == ARBITRUM) {
            c.cashToken = ARB_USDC;
            c.targets = _list(ARB_UR_V2_1_2, ARB_UR_V2, PERMIT2, LIFI_DIAMOND, CCTP_TOKEN_MESSENGER_V2);
            c.tokens = new address[](1);
            c.tokens[0] = ARB_USDC;
        } else {
            revert UnsupportedChain(chainId);
        }
    }

    function _list(address a, address b, address c, address d, address e) private pure returns (address[] memory l) {
        l = new address[](5);
        (l[0], l[1], l[2], l[3], l[4]) = (a, b, c, d, e);
    }
}
