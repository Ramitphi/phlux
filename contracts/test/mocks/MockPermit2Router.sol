// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MockERC20} from "./MockERC20.sol";
import {MockPermit2} from "./MockPermit2.sol";

/// @dev Universal-Router-like mock: pulls tokenIn through Permit2, mints tokenOut at a fixed rate.
contract MockPermit2Router {
    MockPermit2 public immutable permit2;
    uint256 public immutable rate; // 1e18-scaled

    constructor(MockPermit2 permit2_, uint256 rate_) {
        permit2 = permit2_;
        rate = rate_;
    }

    function swap(address tokenIn, address tokenOut, uint256 amountIn) external {
        permit2.transferFrom(msg.sender, address(this), uint160(amountIn), tokenIn);
        MockERC20(tokenOut).mint(msg.sender, amountIn * rate / 1e18);
    }
}
