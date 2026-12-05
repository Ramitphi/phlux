// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {PhluxVaultFactory} from "../src/PhluxVaultFactory.sol";
import {PhluxDeploy} from "./PhluxDeploy.sol";
import {ChainConfigs} from "./ChainConfigs.sol";

/// @notice Deploys PhluxVaultFactory at its deterministic address and sets this chain's config (WP-09).
/// @dev Env: ADMIN (required, the same on every chain), PRIVATE_KEY (optional; must belong to ADMIN).
///      Without PRIVATE_KEY the script broadcasts as ADMIN, so pass `--account`/`--ledger`, or `--sender $ADMIN`
///      for a dry run. Dry run (no transactions sent):
///        ADMIN=0x... forge script script/Deploy.s.sol --rpc-url https://mainnet.base.org --sender $ADMIN
///      See contracts/DEPLOY.md for the broadcast command.
contract Deploy is Script, PhluxDeploy {
    error AdminKeyMismatch(address keyAddress, address admin);

    function run() external returns (PhluxVaultFactory factory) {
        address admin = vm.envAddress("ADMIN");
        uint256 pk = vm.envOr("PRIVATE_KEY", uint256(0));
        PhluxVaultFactory.ChainConfig memory config = ChainConfigs.get(block.chainid);

        if (pk != 0) {
            if (vm.addr(pk) != admin) revert AdminKeyMismatch(vm.addr(pk), admin);
            vm.startBroadcast(pk);
        } else {
            vm.startBroadcast(admin);
        }
        bool deployed;
        (factory, deployed) = _deployFactory(admin);
        factory.setChainConfig(config);
        vm.stopBroadcast();

        console2.log("chain id        ", block.chainid);
        console2.log("admin           ", admin);
        console2.log("factory         ", address(factory));
        console2.log("newly deployed  ", deployed);
        console2.log("cash token      ", config.cashToken);
        console2.log("targets         ", config.targets.length);
        console2.log("tokens          ", config.tokens.length);
    }
}
