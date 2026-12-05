// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @dev Pulls tokens from the caller and "sends" them to another chain (keeps them).
contract MockBridge {
    event Sent(address token, uint256 amount, uint256 dstChainId, address receiver);

    function bridge(address token, uint256 amount, uint256 dstChainId, address receiver) external {
        IERC20(token).transferFrom(msg.sender, address(this), amount);
        emit Sent(token, amount, dstChainId, receiver);
    }
}
