// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PhluxVaultFactory} from "../src/PhluxVaultFactory.sol";

/// @notice Deployment steps shared by `Deploy.s.sol` and the fork tests, so both run exactly the same code.
/// @dev The factory goes through the canonical deterministic deployer
///      (https://github.com/Arachnid/deterministic-deployment-proxy): calldata = salt ++ initCode, returns the
///      20-byte address. Salt and init code follow contracts/FACTORY.md, so the address is the same on every chain.
abstract contract PhluxDeploy {
    address internal constant DETERMINISTIC_DEPLOYER = 0x4e59b44847b379578588920cA78FbF26c0B4956C;
    bytes32 internal constant FACTORY_SALT = keccak256("phlux.vault.factory.v1");

    error DeployerMissing();
    error FactoryDeployFailed(bytes ret);
    error UnexpectedFactoryAddress(address got, address want);

    function _factoryInitCode(address admin) internal pure returns (bytes memory) {
        return abi.encodePacked(type(PhluxVaultFactory).creationCode, abi.encode(admin));
    }

    /// @notice Address the factory has (or will have) on any chain for this `admin`.
    function _predictFactory(address admin) internal pure returns (address) {
        bytes32 h = keccak256(
            abi.encodePacked(bytes1(0xff), DETERMINISTIC_DEPLOYER, FACTORY_SALT, keccak256(_factoryInitCode(admin)))
        );
        return address(uint160(uint256(h)));
    }

    /// @notice Deploy the factory unless it already exists. Idempotent, so a re-run only reconfigures.
    function _deployFactory(address admin) internal returns (PhluxVaultFactory factory, bool deployed) {
        address want = _predictFactory(admin);
        if (want.code.length != 0) return (PhluxVaultFactory(want), false);
        if (DETERMINISTIC_DEPLOYER.code.length == 0) revert DeployerMissing();

        (bool ok, bytes memory ret) =
            DETERMINISTIC_DEPLOYER.call(abi.encodePacked(FACTORY_SALT, _factoryInitCode(admin)));
        if (!ok || ret.length != 20) revert FactoryDeployFailed(ret);
        address got = address(bytes20(ret));
        if (got != want) revert UnexpectedFactoryAddress(got, want);
        return (PhluxVaultFactory(got), true);
    }
}
