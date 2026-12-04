// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

interface IERC20Min {
    function transfer(address to, uint256 amount) external returns (bool);
    function transferFrom(address from, address to, uint256 amount) external returns (bool);
    function approve(address spender, uint256 amount) external returns (bool);
    function balanceOf(address who) external view returns (uint256);
}

/// @notice Minimal stand-in for PhluxVault: a contract that holds tokens and can approve/transfer.
contract Holder {
    function send(address token, address to, uint256 amount) external returns (bool) {
        return IERC20Min(token).transfer(to, amount);
    }

    function approve(address token, address spender, uint256 amount) external returns (bool) {
        return IERC20Min(token).approve(spender, amount);
    }
}

/// @notice Stand-in for a DEX router / Permit2: pulls tokens with transferFrom.
contract Puller {
    function pull(address token, address from, address to, uint256 amount) external returns (bool) {
        return IERC20Min(token).transferFrom(from, to, amount);
    }
}
