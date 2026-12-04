// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {PhluxVault} from "../src/PhluxVault.sol";
import {PhluxVaultFactory} from "../src/PhluxVaultFactory.sol";

contract PhluxVaultFactoryTest is Test {
    /// @dev Canonical deterministic deployer (https://github.com/Arachnid/deterministic-deployment-proxy).
    address constant DETERMINISTIC_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    bytes constant DEPLOYER_RUNTIME =
        hex"7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3";
    bytes32 constant FACTORY_SALT = keccak256("phlux.vault.factory.v1");

    address admin = makeAddr("admin");
    address owner = makeAddr("owner");
    address agent = makeAddr("agent");

    PhluxVaultFactory factory;
    uint256 emptyChain; // state snapshot before anything is deployed

    function setUp() public {
        emptyChain = vm.snapshotState();
        factory = _deployFactory();
        vm.prank(admin);
        factory.setChainConfig(_config("eth"));
    }

    /// @dev Deploy the factory exactly as on a real chain: through the deterministic deployer.
    function _deployFactory() internal returns (PhluxVaultFactory) {
        if (DETERMINISTIC_DEPLOYER.code.length == 0) vm.etch(DETERMINISTIC_DEPLOYER, DEPLOYER_RUNTIME);
        bytes memory initCode = abi.encodePacked(type(PhluxVaultFactory).creationCode, abi.encode(admin));
        (bool ok, bytes memory ret) = DETERMINISTIC_DEPLOYER.call(abi.encodePacked(FACTORY_SALT, initCode));
        require(ok && ret.length == 20, "factory deploy failed");
        return PhluxVaultFactory(address(bytes20(ret)));
    }

    /// @dev Chain-specific config; `tag` makes addresses differ per simulated chain.
    function _config(string memory tag) internal returns (PhluxVaultFactory.ChainConfig memory c) {
        c.targets = new address[](2);
        c.targets[0] = makeAddr(string.concat(tag, ".router"));
        c.targets[1] = makeAddr(string.concat(tag, ".bridge"));
        c.cashToken = makeAddr(string.concat(tag, ".cash"));
        c.tokens = new address[](2);
        c.tokens[0] = c.cashToken;
        c.tokens[1] = makeAddr(string.concat(tag, ".stock"));
        c.permit2 = makeAddr(string.concat(tag, ".permit2"));
        c.defaultPolicy = PhluxVault.Policy(1_000e6, 2_500e6, 500e6);
    }

    function _create() internal returns (PhluxVault) {
        vm.prank(owner);
        return PhluxVault(factory.createVault(owner, agent));
    }

    // ------------------------------------------------------------ createVault

    function test_predictedAddress_matchesDeployed() public {
        address predicted = factory.predictVault(owner);
        assertEq(predicted.code.length, 0);
        vm.expectEmit(true, true, false, false, address(factory));
        emit PhluxVaultFactory.VaultCreated(owner, predicted);
        PhluxVault v = _create();
        assertEq(address(v), predicted);
        assertEq(factory.vaultOf(owner), predicted);
    }

    function test_createVault_initializesFromChainConfig() public {
        PhluxVault v = _create();
        PhluxVaultFactory.ChainConfig memory c = factory.chainConfig();
        assertEq(v.factory(), address(factory));
        assertEq(v.owner(), owner);
        assertEq(v.agent(), agent);
        assertEq(v.usdc(), c.cashToken);
        assertEq(v.permit2(), c.permit2);
        assertTrue(v.allowedTarget(c.targets[0]) && v.allowedTarget(c.targets[1]));
        assertTrue(v.allowedToken(c.tokens[1]));
        (uint256 maxTrade, uint256 daily, uint256 bridge) = v.policy();
        assertEq(maxTrade, 1_000e6);
        assertEq(daily, 2_500e6);
        assertEq(bridge, 500e6);
    }

    function test_sameVaultAddress_acrossChains_differentConfig() public {
        vm.chainId(1);
        address vaultEth = address(_create());
        address factoryEth = address(factory);
        address ethStock = _config("eth").tokens[1];
        assertTrue(PhluxVault(vaultEth).allowedToken(ethStock));

        // Fresh chain: nothing deployed yet.
        vm.revertToState(emptyChain);
        vm.chainId(4663);
        factory = _deployFactory();
        assertEq(address(factory), factoryEth, "factory address differs");
        vm.prank(admin);
        factory.setChainConfig(_config("robinhood"));
        PhluxVault vaultRh = _create();

        assertEq(address(vaultRh), vaultEth, "vault address differs");
        assertEq(vaultRh.usdc(), _config("robinhood").cashToken);
        assertTrue(vaultRh.allowedToken(_config("robinhood").tokens[1]));
        assertFalse(vaultRh.allowedToken(ethStock));
    }

    function test_createVault_revertsIfExists() public {
        address v = address(_create());
        vm.prank(owner);
        vm.expectRevert(abi.encodeWithSelector(PhluxVaultFactory.VaultExists.selector, v));
        factory.createVault(owner, agent);
    }

    function test_createVault_byAdmin() public {
        vm.prank(admin);
        assertEq(factory.createVault(owner, agent), factory.predictVault(owner));
    }

    function test_createVault_revertsForStranger() public {
        vm.prank(makeAddr("stranger"));
        vm.expectRevert(PhluxVaultFactory.NotOwnerOrAdmin.selector);
        factory.createVault(owner, agent);
    }

    function test_createVault_revertsWithoutConfig() public {
        vm.chainId(8453);
        PhluxVaultFactory fresh = new PhluxVaultFactory(admin);
        vm.prank(owner);
        vm.expectRevert(PhluxVaultFactory.ConfigNotSet.selector);
        fresh.createVault(owner, agent);
    }

    function test_initialize_onlyViaFactory() public {
        PhluxVault v = _create();
        PhluxVaultFactory.ChainConfig memory c = _config("evil");
        vm.prank(owner);
        vm.expectRevert(PhluxVault.NotFactory.selector);
        v.initialize(owner, agent, c.defaultPolicy, c.targets, c.tokens, c.cashToken, c.permit2);
        // Even the factory can't re-initialize.
        vm.prank(address(factory));
        vm.expectRevert(PhluxVault.AlreadyInitialized.selector);
        v.initialize(owner, agent, c.defaultPolicy, c.targets, c.tokens, c.cashToken, c.permit2);
    }

    // ------------------------------------------------------------ admin

    function test_setChainConfig_onlyAdmin() public {
        PhluxVaultFactory.ChainConfig memory c = _config("base");
        vm.prank(owner);
        vm.expectRevert(PhluxVaultFactory.NotAdmin.selector);
        factory.setChainConfig(c);
    }

    function test_setChainConfig_affectsOnlyNewVaults() public {
        PhluxVault before_ = _create();
        vm.prank(admin);
        factory.setChainConfig(_config("base"));

        address other = makeAddr("other");
        vm.prank(other);
        PhluxVault after_ = PhluxVault(factory.createVault(other, agent));

        assertEq(before_.usdc(), _config("eth").cashToken);
        assertEq(after_.usdc(), _config("base").cashToken);
        assertFalse(before_.allowedToken(_config("base").tokens[1]));
    }

    function test_setChainConfig_rejectsZeroCash() public {
        PhluxVaultFactory.ChainConfig memory c = _config("base");
        c.cashToken = address(0);
        vm.prank(admin);
        vm.expectRevert(PhluxVaultFactory.ZeroAddress.selector);
        factory.setChainConfig(c);
    }

    function test_transferAdmin() public {
        address newAdmin = makeAddr("newAdmin");
        vm.prank(owner);
        vm.expectRevert(PhluxVaultFactory.NotAdmin.selector);
        factory.transferAdmin(newAdmin);

        vm.prank(admin);
        factory.transferAdmin(newAdmin);
        assertEq(factory.admin(), newAdmin);

        PhluxVaultFactory.ChainConfig memory c = _config("base");
        vm.prank(admin);
        vm.expectRevert(PhluxVaultFactory.NotAdmin.selector);
        factory.setChainConfig(c);
        vm.prank(newAdmin);
        factory.setChainConfig(c);
    }
}
