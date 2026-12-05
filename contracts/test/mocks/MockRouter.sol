// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MockERC20} from "./MockERC20.sol";

/// @dev Pulls `amountIn` of tokenIn from msg.sender and mints `amountIn * rate / 1e18 * (100 - shortPct) / 100`
///      of tokenOut to msg.sender. `shortPct > 0` simulates under-delivery.
contract MockRouter {
    uint256 public rate; // tokenOut per tokenIn, 1e18-scaled
    uint256 public shortPct;

    constructor(uint256 rate_) {
        rate = rate_;
    }

    function setShortPct(uint256 pct) external {
        shortPct = pct;
    }

    function swap(address tokenIn, address tokenOut, uint256 amountIn) public virtual {
        MockERC20(tokenIn).transferFrom(msg.sender, address(this), amountIn);
        uint256 out = amountIn * rate / 1e18 * (100 - shortPct) / 100;
        MockERC20(tokenOut).mint(msg.sender, out);
    }
}
