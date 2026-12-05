// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {PhluxVaultFactory} from "../src/PhluxVaultFactory.sol";
import {PhluxVault} from "../src/PhluxVault.sol";
import {PhluxDeploy} from "./PhluxDeploy.sol";

/// @notice Prints `OWNER`'s vault address (the same on every chain). Read-only, sends nothing.
/// @dev Env: OWNER, plus either FACTORY (read from chain via --rpc-url) or ADMIN (computed offline, no RPC):
///        ADMIN=0x... OWNER=0x... forge script script/PredictVault.s.sol
contract PredictVault is Script, PhluxDeploy {
    function run() external view returns (address vault) {
        address owner = vm.envAddress("OWNER");
        address factory = vm.envOr("FACTORY", address(0));
        if (factory == address(0)) factory = _predictFactory(vm.envAddress("ADMIN"));

        if (factory.code.length != 0) {
            vault = PhluxVaultFactory(factory).predictVault(owner);
        } else {
            // Same formula as PhluxVaultFactory.predictVault, for when the factory is not deployed (or no RPC).
            vault = vm.computeCreate2Address(
                keccak256(abi.encode(owner)), keccak256(type(PhluxVault).creationCode), factory
            );
        }
        console2.log("factory", factory);
        console2.log("owner  ", owner);
        console2.log("vault  ", vault);
        console2.log(
            "vault deployed here", factory.code.length != 0 && PhluxVaultFactory(factory).vaultOf(owner) != address(0)
        );
    }
}
