// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {PhluxVault} from "./PhluxVault.sol";

/// @title PhluxVaultFactory
/// @notice Deploys one PhluxVault per owner at the same address on every EVM chain.
/// @dev Same-address guarantee: this factory is deployed through the canonical deterministic deployer
///      (0x4e59b44847b379578588920cA78FbF26c0B4956C) with a fixed salt and identical init code
///      (including the `admin_` constructor arg), so it has the same address on every chain. Vaults are
///      then created with CREATE2 using `salt = keccak256(abi.encode(owner))` and PhluxVault's
///      argument-less init code, so `vault = f(factory, owner)` only. Everything chain-specific
///      (allowlists, cash token, Permit2, default policy) lives in this factory's per-chain config and
///      is passed to `PhluxVault.initialize` in the same transaction.
contract PhluxVaultFactory {
    /// @notice Chain-specific settings applied to newly created vaults.
    struct ChainConfig {
        address[] targets; // DEX routers, Permit2, bridges
        address[] tokens; // cash token + stock tokens
        address cashToken; // USDC on Ethereum/Base, USDG on Robinhood Chain
        address permit2; // Uniswap Permit2, or address(0)
        PhluxVault.Policy defaultPolicy;
    }

    address public admin;
    ChainConfig internal _config;

    /// @notice Vault deployed for `owner` on this chain, or address(0).
    mapping(address owner => address vault) public vaultOf;

    event VaultCreated(address indexed owner, address indexed vault);
    event ChainConfigSet(address cashToken, address permit2, uint256 targets, uint256 tokens);
    event AdminTransferred(address indexed previousAdmin, address indexed newAdmin);

    error NotAdmin();
    error NotOwnerOrAdmin();
    error ZeroAddress();
    error ConfigNotSet();
    error VaultExists(address vault);

    modifier onlyAdmin() {
        if (msg.sender != admin) revert NotAdmin();
        _;
    }

    /// @param admin_ Config admin. Must be the same on every chain to keep the factory address identical.
    constructor(address admin_) {
        if (admin_ == address(0)) revert ZeroAddress();
        admin = admin_;
        emit AdminTransferred(address(0), admin_);
    }

    // ------------------------------------------------------------------ vaults

    /// @notice Deploy and initialize `owner`'s vault on this chain using the current chain config.
    /// @dev Callable by the owner, or by the admin (Phlux backend onboarding on the owner's behalf).
    ///      Restricting callers stops third parties from creating a vault with an agent of their choosing.
    function createVault(address owner, address agent) external returns (address vault) {
        if (msg.sender != owner && msg.sender != admin) revert NotOwnerOrAdmin();
        if (owner == address(0)) revert ZeroAddress();
        ChainConfig storage c = _config;
        if (c.cashToken == address(0)) revert ConfigNotSet();
        if (vaultOf[owner] != address(0)) revert VaultExists(vaultOf[owner]);

        vault = address(new PhluxVault{salt: _salt(owner)}());
        vaultOf[owner] = vault;
        PhluxVault(vault).initialize(owner, agent, c.defaultPolicy, c.targets, c.tokens, c.cashToken, c.permit2);
        emit VaultCreated(owner, vault);
    }

    /// @notice Address `owner`'s vault has (or will have) on any chain where this factory is deployed.
    function predictVault(address owner) public view returns (address) {
        bytes32 h = keccak256(
            abi.encodePacked(bytes1(0xff), address(this), _salt(owner), keccak256(type(PhluxVault).creationCode))
        );
        return address(uint160(uint256(h)));
    }

    // ------------------------------------------------------------------ admin

    /// @notice Replace this chain's config. Only affects vaults created afterwards.
    function setChainConfig(ChainConfig calldata config) external onlyAdmin {
        if (config.cashToken == address(0)) revert ZeroAddress();
        _config = config;
        emit ChainConfigSet(config.cashToken, config.permit2, config.targets.length, config.tokens.length);
    }

    function transferAdmin(address newAdmin) external onlyAdmin {
        if (newAdmin == address(0)) revert ZeroAddress();
        emit AdminTransferred(admin, newAdmin);
        admin = newAdmin;
    }

    /// @notice This chain's current config.
    function chainConfig() external view returns (ChainConfig memory) {
        return _config;
    }

    function _salt(address owner) internal pure returns (bytes32) {
        return keccak256(abi.encode(owner));
    }
}
