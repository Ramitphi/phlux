// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {PhluxVaultFactory} from "../src/PhluxVaultFactory.sol";

/// @notice Creates `OWNER`'s vault on this chain with `AGENT` as its agent key and prints the address.
/// @dev Env: FACTORY, OWNER, AGENT (may be 0x0 for no agent), PRIVATE_KEY (optional). The sender must be OWNER or
///      the factory admin. Without PRIVATE_KEY, pass `--account`/`--sender`. Dry run:
///        FACTORY=0x... OWNER=0x... AGENT=0x... forge script script/CreateVault.s.sol --rpc-url $RPC --sender $OWNER
contract CreateVault is Script {
    function run() external returns (address vault) {
        PhluxVaultFactory factory = PhluxVaultFactory(vm.envAddress("FACTORY"));
        address owner = vm.envAddress("OWNER");
        address agent = vm.envAddress("AGENT");
        uint256 pk = vm.envOr("PRIVATE_KEY", uint256(0));

        if (pk != 0) vm.startBroadcast(pk);
        else vm.startBroadcast();
        vault = factory.createVault(owner, agent);
        vm.stopBroadcast();

        console2.log("owner    ", owner);
        console2.log("agent    ", agent);
        console2.log("vault    ", vault);
        console2.log("predicted", factory.predictVault(owner));
    }
}
