// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {MockRouter} from "./MockRouter.sol";
import {PhluxVault} from "../../src/PhluxVault.sol";

/// @dev Router that tries to re-enter the vault mid-swap. The vault's agent is set to this router
///      so the reentrant call passes `onlyAgent` and must be stopped by `nonReentrant`.
contract ReentrantRouter is MockRouter {
    constructor(uint256 rate_) MockRouter(rate_) {}

    function swap(address tokenIn, address tokenOut, uint256 amountIn) public override {
        PhluxVault(msg.sender)
            .execute(
                address(this),
                address(this),
                abi.encodeCall(this.swap, (tokenIn, tokenOut, amountIn)),
                tokenIn,
                amountIn,
                tokenOut,
                0
            );
        super.swap(tokenIn, tokenOut, amountIn);
    }
}
