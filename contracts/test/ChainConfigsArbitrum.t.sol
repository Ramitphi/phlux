// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PhluxVaultFactory} from "../src/PhluxVaultFactory.sol";
import {ChainConfigs} from "../script/ChainConfigs.sol";

/// @notice WP-38: Arbitrum One is a cash/vault chain (USDC only, no stock tokens).
contract ChainConfigsArbitrumTest is Test {
    function get(uint256 chainId) external pure returns (PhluxVaultFactory.ChainConfig memory) {
        return ChainConfigs.get(chainId);
    }

    function test_arbitrumConfig() public pure {
        PhluxVaultFactory.ChainConfig memory c = ChainConfigs.get(ChainConfigs.ARBITRUM);
        assertEq(ChainConfigs.ARBITRUM, 42161);
        assertEq(c.cashToken, 0xaf88d065e77c8cC2239327C5EDb3A432268e5831);
        assertEq(c.permit2, ChainConfigs.PERMIT2);

        assertEq(c.tokens.length, 1);
        assertEq(c.tokens[0], c.cashToken);

        assertEq(c.targets.length, 5);
        assertEq(c.targets[0], ChainConfigs.ARB_UR_V2_1_2);
        assertEq(c.targets[1], ChainConfigs.ARB_UR_V2);
        assertEq(c.targets[2], ChainConfigs.PERMIT2);
        assertEq(c.targets[3], ChainConfigs.LIFI_DIAMOND);
        assertEq(c.targets[4], ChainConfigs.CCTP_TOKEN_MESSENGER_V2);

        (uint256 maxTrade, uint256 dailyCap, uint256 bridgeCap) =
            (c.defaultPolicy.maxTradeUsdc, c.defaultPolicy.dailyCapUsdc, c.defaultPolicy.dailyBridgeCapUsdc);
        assertEq(maxTrade, ChainConfigs.MAX_TRADE);
        assertEq(dailyCap, ChainConfigs.DAILY_CAP);
        assertEq(bridgeCap, ChainConfigs.DAILY_BRIDGE_CAP);
    }

    function test_unknownChainReverts() public {
        vm.expectRevert(abi.encodeWithSelector(ChainConfigs.UnsupportedChain.selector, uint256(10)));
        this.get(10);
    }
}
