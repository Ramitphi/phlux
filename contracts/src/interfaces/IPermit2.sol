// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Minimal Uniswap Permit2 AllowanceTransfer interface.
/// @dev Source: https://github.com/Uniswap/permit2/blob/main/src/interfaces/IAllowanceTransfer.sol
interface IPermit2 {
    function approve(address token, address spender, uint160 amount, uint48 expiration) external;

    function allowance(address user, address token, address spender)
        external
        view
        returns (uint160 amount, uint48 expiration, uint48 nonce);
}
