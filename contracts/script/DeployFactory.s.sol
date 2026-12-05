// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console2} from "forge-std/Script.sol";
import {PhluxVaultFactory} from "../src/PhluxVaultFactory.sol";

/// @notice Computes (and prints) the PhluxVaultFactory address for a given admin. It does NOT broadcast.
/// @dev The factory is deployed via the canonical deterministic deployer
///      (https://github.com/Arachnid/deterministic-deployment-proxy), so the address depends only on
///      FACTORY_SALT, the factory init code and `admin`, and is identical on every chain.
///      Usage: FACTORY_ADMIN=0x... forge script script/DeployFactory.s.sol
///      Real deployment (per chain, with per-chain config) is WP-09.
contract DeployFactory is Script {
    address constant DETERMINISTIC_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    bytes32 constant FACTORY_SALT = keccak256("phlux.vault.factory.v1");

    function run() external view returns (address factory) {
        address admin = vm.envAddress("FACTORY_ADMIN");
        bytes memory initCode = abi.encodePacked(type(PhluxVaultFactory).creationCode, abi.encode(admin));
        factory = vm.computeCreate2Address(FACTORY_SALT, keccak256(initCode), DETERMINISTIC_DEPLOYER);
        console2.log("admin          ", admin);
        console2.log("init code hash ");
        console2.logBytes32(keccak256(initCode));
        console2.log("factory address", factory);
    }
}
