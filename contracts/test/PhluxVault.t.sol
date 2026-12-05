// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PhluxVault} from "../src/PhluxVault.sol";
import {MockERC20} from "./mocks/MockERC20.sol";
import {MockRouter} from "./mocks/MockRouter.sol";
import {ReentrantRouter} from "./mocks/ReentrantRouter.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

contract PhluxVaultTest is Test {
    PhluxVault vault; // this test contract acts as the factory
    MockERC20 usdc;
    MockERC20 stock;
    MockRouter router;

    address owner = makeAddr("owner");
    address agent = makeAddr("agent");
    address permit2 = makeAddr("permit2");

    uint256 constant USDC = 1e6;
    uint256 constant MAX_TRADE = 1_000 * USDC;
    uint256 constant DAILY_CAP = 2_500 * USDC;
    uint256 constant BRIDGE_CAP = 500 * USDC;

    function setUp() public {
        vm.warp(1_765_000_000);
        usdc = new MockERC20("USD Coin", "USDC", 6);
        stock = new MockERC20("Stock", "STK", 18);
        router = new MockRouter(1e30); // 1 USDC unit (1e-6) -> 1e12 stock units: 1 USDC = 1 STK
        vault = _deploy(address(router));
        usdc.mint(address(vault), 10_000 * USDC);
    }

    function _deploy(address target) internal returns (PhluxVault v) {
        v = new PhluxVault();
        address[] memory targets = new address[](1);
        targets[0] = target;
        address[] memory tokens = new address[](2);
        tokens[0] = address(usdc);
        tokens[1] = address(stock);
        v.initialize(owner, agent, _policy(), targets, tokens, address(usdc), permit2);
    }

    function _policy() internal pure returns (PhluxVault.Policy memory) {
        return PhluxVault.Policy(MAX_TRADE, DAILY_CAP, BRIDGE_CAP);
    }

    function _buy(uint256 amountIn, uint256 minOut) internal returns (uint256) {
        bytes memory data = abi.encodeCall(MockRouter.swap, (address(usdc), address(stock), amountIn));
        vm.prank(agent);
        return vault.execute(address(router), address(router), data, address(usdc), amountIn, address(stock), minOut);
    }

    // ------------------------------------------------------------ initialize

    function test_initialize_setsState() public view {
        assertEq(vault.factory(), address(this));
        assertEq(vault.owner(), owner);
        assertEq(vault.agent(), agent);
        assertEq(vault.usdc(), address(usdc));
        assertEq(vault.permit2(), permit2);
        assertTrue(vault.allowedTarget(address(router)));
        assertTrue(vault.allowedToken(address(stock)));
        (uint256 maxTrade,,) = vault.policy();
        assertEq(maxTrade, MAX_TRADE);
    }

    function test_initialize_onlyFactory() public {
        PhluxVault v = new PhluxVault();
        vm.prank(owner);
        vm.expectRevert(PhluxVault.NotFactory.selector);
        v.initialize(owner, agent, _policy(), new address[](0), new address[](0), address(usdc), permit2);
    }

    function test_initialize_onlyOnce() public {
        vm.expectRevert(PhluxVault.AlreadyInitialized.selector);
        vault.initialize(owner, agent, _policy(), new address[](0), new address[](0), address(usdc), permit2);
    }

    // ------------------------------------------------------------ execute

    function test_execute_happyPath() public {
        uint256 out = _buy(100 * USDC, 99e18);
        assertEq(out, 100e18);
        assertEq(stock.balanceOf(address(vault)), 100e18);
        assertEq(usdc.balanceOf(address(vault)), 9_900 * USDC);
        assertEq(vault.spentUsdcByDay(vault.currentDay()), 100 * USDC);
    }

    function test_execute_resetsApproval() public {
        _buy(100 * USDC, 0);
        assertEq(usdc.allowance(address(vault), address(router)), 0);
    }

    function test_execute_sellStockSkipsUsdcCaps() public {
        _buy(1_000 * USDC, 0);
        bytes memory data = abi.encodeCall(MockRouter.swap, (address(stock), address(usdc), 1_000e18));
        vm.prank(owner);
        vault.setPolicy(PhluxVault.Policy(0, 0, 0));
        vm.prank(agent);
        vault.execute(address(router), address(router), data, address(stock), 1_000e18, address(usdc), 0);
        assertEq(stock.balanceOf(address(vault)), 0);
    }

    function test_execute_onlyAgent() public {
        vm.prank(owner);
        vm.expectRevert(PhluxVault.NotAgent.selector);
        vault.execute(address(router), address(router), "", address(usdc), 1, address(stock), 0);
    }

    function test_execute_revertsWhenPaused() public {
        vm.prank(owner);
        vault.pause();
        vm.expectRevert(PhluxVault.IsPaused.selector);
        _buy(100 * USDC, 0);
    }

    function test_execute_targetNotAllowed() public {
        MockRouter other = new MockRouter(1e30);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PhluxVault.TargetNotAllowed.selector, address(other)));
        vault.execute(address(other), address(router), "", address(usdc), 1, address(stock), 0);
    }

    function test_execute_spenderNotAllowed() public {
        address eoa = makeAddr("eoa");
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PhluxVault.SpenderNotAllowed.selector, eoa));
        vault.execute(address(router), eoa, "", address(usdc), 1, address(stock), 0);
    }

    function test_execute_tokenNotAllowed() public {
        MockERC20 junk = new MockERC20("Junk", "J", 18);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PhluxVault.TokenNotAllowed.selector, address(junk)));
        vault.execute(address(router), address(router), "", address(usdc), 1, address(junk), 0);

        vm.prank(owner);
        vault.setAllowedToken(address(stock), false);
        vm.prank(agent);
        vm.expectRevert(abi.encodeWithSelector(PhluxVault.TokenNotAllowed.selector, address(stock)));
        vault.execute(address(router), address(router), "", address(usdc), 1, address(stock), 0);
    }

    function test_execute_overTradeCap() public {
        vm.expectRevert(abi.encodeWithSelector(PhluxVault.TradeCapExceeded.selector, MAX_TRADE + 1, MAX_TRADE));
        _buy(MAX_TRADE + 1, 0);
    }

    function test_execute_overDailyCap_thenNextDayReset() public {
        _buy(1_000 * USDC, 0);
        _buy(1_000 * USDC, 0);
        vm.expectRevert(abi.encodeWithSelector(PhluxVault.DailyCapExceeded.selector, 3_000 * USDC, DAILY_CAP));
        _buy(1_000 * USDC, 0);
        _buy(500 * USDC, 0); // exactly at the cap is fine

        vm.warp(block.timestamp + 1 days);
        _buy(1_000 * USDC, 0);
        assertEq(vault.spentUsdcByDay(vault.currentDay()), 1_000 * USDC);
    }

    function test_execute_minOutNotMet() public {
        router.setShortPct(5);
        vm.expectRevert(abi.encodeWithSelector(PhluxVault.InsufficientOutput.selector, 95e18, 99e18));
        _buy(100 * USDC, 99e18);
    }

    function test_execute_targetRevertBubbles() public {
        vm.prank(agent);
        vm.expectPartialRevert(PhluxVault.CallFailed.selector);
        vault.execute(address(router), address(router), hex"deadbeef", address(usdc), 1, address(stock), 0);
    }

    function test_execute_reentrancyBlocked() public {
        ReentrantRouter evil = new ReentrantRouter(1e30);
        PhluxVault v = _deploy(address(evil));
        usdc.mint(address(v), 1_000 * USDC);
        vm.prank(owner);
        v.setAgent(address(evil)); // worst case: the malicious router also holds the agent key

        bytes memory data = abi.encodeCall(MockRouter.swap, (address(usdc), address(stock), 100 * USDC));
        bytes memory inner = abi.encodeWithSelector(ReentrancyGuard.ReentrancyGuardReentrantCall.selector);
        vm.prank(address(evil));
        vm.expectRevert(abi.encodeWithSelector(PhluxVault.CallFailed.selector, inner));
        v.execute(address(evil), address(evil), data, address(usdc), 100 * USDC, address(stock), 0);
    }

    // ------------------------------------------------------------ withdraw + admin

    function test_withdraw_paysOwnerEvenWhenPaused() public {
        vm.startPrank(owner);
        vault.pause();
        vault.withdraw(address(usdc), 1_000 * USDC);
        vm.stopPrank();
        assertEq(usdc.balanceOf(owner), 1_000 * USDC);
    }

    function test_withdraw_onlyOwner() public {
        vm.prank(agent);
        vm.expectRevert(PhluxVault.NotOwner.selector);
        vault.withdraw(address(usdc), 1);
    }

    function test_admin_onlyOwner() public {
        vm.startPrank(agent);
        vm.expectRevert(PhluxVault.NotOwner.selector);
        vault.setAgent(agent);
        vm.expectRevert(PhluxVault.NotOwner.selector);
        vault.setPolicy(_policy());
        vm.expectRevert(PhluxVault.NotOwner.selector);
        vault.setAllowedTarget(agent, true);
        vm.expectRevert(PhluxVault.NotOwner.selector);
        vault.setAllowedToken(agent, true);
        vm.expectRevert(PhluxVault.NotOwner.selector);
        vault.pause();
        vm.expectRevert(PhluxVault.NotOwner.selector);
        vault.unpause();
        vm.stopPrank();
    }

    function test_setAgent_revokesOldAgent() public {
        vm.prank(owner);
        vault.setAgent(address(0));
        vm.expectRevert(PhluxVault.NotAgent.selector);
        _buy(100 * USDC, 0);
    }

    function test_unpause_restoresTrading() public {
        vm.startPrank(owner);
        vault.pause();
        vault.unpause();
        vm.stopPrank();
        _buy(100 * USDC, 0);
    }
}
