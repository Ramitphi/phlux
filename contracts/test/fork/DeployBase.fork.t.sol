// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {PhluxVault} from "../../src/PhluxVault.sol";
import {PhluxVaultFactory} from "../../src/PhluxVaultFactory.sol";
import {PhluxDeploy} from "../../script/PhluxDeploy.sol";
import {ChainConfigs} from "../../script/ChainConfigs.sol";

/// @notice Base mainnet fork: deploy + configure exactly as Deploy.s.sol does, create a vault, and have the agent
///         swap USDC -> WETH through the real Uniswap Universal Router with the Permit2 allowance flow.
/// @dev Skipped unless FORK_TESTS=true (so offline `forge test` stays green). RPC: BASE_RPC_URL, default
///      https://base-rpc.publicnode.com (https://mainnet.base.org works but is load-balanced and often fails
///      with "block not found" mid-test).
///      Why WETH and not GOOGLc: Coinbase B20 stock tokens are Base precompiles (account code is just 0xef), which
///      forge's local EVM cannot execute; every call to them returns empty. So the route under test is the plain
///      v3 USDC/WETH 0.05% pool. The vault path (Permit2 approve -> UR.execute -> balance-delta check) is identical.
contract DeployBaseForkTest is Test, PhluxDeploy {
    // https://docs.base.org/base-chain/network-information/base-contracts (WETH9 predeploy)
    address constant WETH = 0x4200000000000000000000000000000000000006;
    // Universal Router command V3_SWAP_EXACT_IN:
    // https://github.com/Uniswap/universal-router/blob/main/contracts/libraries/Commands.sol
    bytes1 constant V3_SWAP_EXACT_IN = 0x00;

    address admin = makeAddr("admin");
    address owner = makeAddr("owner");
    address agent = makeAddr("agent");
    address usdc = ChainConfigs.BASE_USDC;
    address router = ChainConfigs.BASE_UR_V2_1_2;

    PhluxVaultFactory factory;
    PhluxVault vault;

    function setUp() public {
        if (!vm.envOr("FORK_TESTS", false)) {
            vm.skip(true, "set FORK_TESTS=true to run Base fork tests");
            return;
        }
        vm.createSelectFork(vm.envOr("BASE_RPC_URL", string("https://base-rpc.publicnode.com")));
        assertEq(block.chainid, ChainConfigs.BASE);

        vm.startPrank(admin);
        bool deployed;
        (factory, deployed) = _deployFactory(admin);
        assertTrue(deployed);
        factory.setChainConfig(ChainConfigs.get(block.chainid));
        vm.stopPrank();

        vm.prank(owner);
        vault = PhluxVault(factory.createVault(owner, agent));
        // WETH is not in the default token list; the owner can extend their own vault's allowlist.
        vm.prank(owner);
        vault.setAllowedToken(WETH, true);
        deal(usdc, address(vault), 1_000e6);
    }

    function test_deploymentMatchesPredictions() public view {
        assertEq(address(factory), _predictFactory(admin));
        assertEq(address(vault), factory.predictVault(owner));
        assertEq(factory.vaultOf(owner), address(vault));
        assertEq(factory.admin(), admin);

        assertEq(vault.owner(), owner);
        assertEq(vault.agent(), agent);
        assertEq(vault.usdc(), usdc);
        assertEq(vault.permit2(), ChainConfigs.PERMIT2);
        (uint256 maxTrade, uint256 daily, uint256 bridge) = vault.policy();
        assertEq(maxTrade, 100e6);
        assertEq(daily, 500e6);
        assertEq(bridge, 0);
        assertTrue(vault.allowedTarget(router));
        assertTrue(vault.allowedTarget(ChainConfigs.BASE_UR_V2));
        assertTrue(vault.allowedTarget(ChainConfigs.PERMIT2));
        assertTrue(vault.allowedToken(ChainConfigs.BASE_GOOGLC));
        assertTrue(vault.allowedToken(usdc));
    }

    function test_redeployIsNoop() public {
        vm.prank(admin);
        (PhluxVaultFactory again, bool deployed) = _deployFactory(admin);
        assertEq(address(again), address(factory));
        assertFalse(deployed);
    }

    function test_agentSwapsUsdcToWethThroughUniversalRouter() public {
        uint256 amountIn = 50e6;
        uint256 usdcBefore = IERC20(usdc).balanceOf(address(vault));

        vm.prank(agent);
        uint256 out = vault.execute(router, ChainConfigs.PERMIT2, _v3Swap(amountIn), usdc, amountIn, WETH, 1);

        assertGt(out, 0);
        assertEq(IERC20(WETH).balanceOf(address(vault)), out);
        assertEq(IERC20(usdc).balanceOf(address(vault)), usdcBefore - amountIn);
        assertEq(vault.spentUsdcByDay(vault.currentDay()), amountIn);
        // Allowances are reset after the call.
        assertEq(IERC20(usdc).allowance(address(vault), ChainConfigs.PERMIT2), 0);
    }

    function test_agentOverTradeCapReverts() public {
        uint256 amountIn = 150e6;
        bytes memory data = _v3Swap(amountIn);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PhluxVault.TradeCapExceeded.selector, amountIn, 100e6));
        vault.execute(router, ChainConfigs.PERMIT2, data, usdc, amountIn, WETH, 1);
    }

    function test_ownerOverrideAboveCap() public {
        uint256 amountIn = 150e6;
        vm.prank(owner);
        uint256 out = vault.ownerExecute(router, ChainConfigs.PERMIT2, _v3Swap(amountIn), usdc, amountIn, WETH, 1);
        assertGt(out, 0);
    }

    /// @dev UniversalRouter.execute(commands, inputs, deadline) with one V3_SWAP_EXACT_IN. On UR v2.1.x the input is
    ///      (recipient, amountIn, amountOutMin, path, payerIsUser, <dynamic extra field>); payerIsUser=true means the
    ///      router pulls USDC from the vault via Permit2. The trailing dynamic field is empty in calldata the Uniswap
    ///      Trading API returns for a plain v3 route on Base (checked 2026-12-05), so it is encoded as empty bytes;
    ///      the older 5-field layout reverts SliceOutOfBounds() on this router.
    function _v3Swap(uint256 amountIn) internal view returns (bytes memory) {
        bytes[] memory inputs = new bytes[](1);
        inputs[0] = abi.encode(
            address(vault), amountIn, uint256(0), abi.encodePacked(usdc, uint24(500), WETH), true, bytes("")
        );
        return abi.encodeWithSignature(
            "execute(bytes,bytes[],uint256)", abi.encodePacked(V3_SWAP_EXACT_IN), inputs, block.timestamp
        );
    }
}
