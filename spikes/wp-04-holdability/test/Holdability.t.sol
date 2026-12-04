// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

import {Test, console2} from "forge-std/Test.sol";
import {Holder, Puller, IERC20Min} from "../src/Holder.sol";

/// @notice Fork test: can a smart contract (PhluxVault stand-in) receive, hold and send an issuer stock token?
/// Configure with env vars, then run against a fork:
///   LABEL=googlon-eth TOKEN=0x.. WHALE=0x.. forge test --fork-url <rpc> -vv
/// WHALE=0x0 (or unset) falls back to `deal`, which writes storage directly and BYPASSES any
/// mint/transfer compliance hook for the funding step only. All later moves are real transfers.
contract HoldabilityTest is Test {
    struct Step {
        bool ok;
        bytes err;
    }

    IERC20Min token;
    address whale;
    string label;
    uint256 amount;
    Holder holder;
    Puller puller;
    string json = "result";

    function setUp() public {
        token = IERC20Min(vm.envAddress("TOKEN"));
        whale = vm.envOr("WHALE", address(0));
        label = vm.envString("LABEL");
        holder = new Holder();
        puller = new Puller();
    }

    function _try(address prankAs, address target, bytes memory data) internal returns (Step memory s) {
        return _try(prankAs, target, data, address(0), 0);
    }

    /// @dev If `receiver` is set, the step only passes if receiver's balance rose by exactly `amt`
    ///      (guards against false PASSes, e.g. calling an address whose code the local EVM can't run).
    function _try(address prankAs, address target, bytes memory data, address receiver, uint256 amt)
        internal
        returns (Step memory s)
    {
        uint256 before = receiver == address(0) ? 0 : token.balanceOf(receiver);
        if (prankAs != address(0)) vm.prank(prankAs);
        (bool ok, bytes memory ret) = target.call(data);
        // Some tokens return false instead of reverting.
        if (ok && ret.length == 32 && abi.decode(ret, (uint256)) == 0) ok = false;
        if (ok && receiver != address(0) && token.balanceOf(receiver) != before + amt) {
            ok = false;
            ret = bytes("no balance change");
        }
        s = Step({ok: ok, err: ok ? bytes("") : ret});
    }

    function _record(string memory key, Step memory s) internal {
        vm.serializeBool(json, string.concat(key, "_ok"), s.ok);
        vm.serializeBytes(json, string.concat(key, "_err"), s.err);
        console2.log(key, s.ok ? "PASS" : "FAIL");
        if (!s.ok) console2.logBytes(s.err);
    }

    function test_holdability() public {
        bool funded = whale != address(0);
        uint256 bal = funded ? token.balanceOf(whale) : 0;
        require(!funded || bal > 0, "whale has no balance at fork block");
        amount = funded ? bal / 10 : 1e18;
        if (amount > 1e18) amount = 1e18;

        address eoa = makeAddr("freshEOA");
        address eoa2 = makeAddr("freshEOA2");
        address eoa3 = makeAddr("freshEOA3");

        // (a) holder -> fresh EOA, (b) holder -> contract
        Step memory a;
        Step memory b;
        bool usedDeal;
        if (funded) {
            a = _try(whale, address(token), abi.encodeCall(IERC20Min.transfer, (eoa, amount / 4)), eoa, amount / 4);
            b = _try(
                whale,
                address(token),
                abi.encodeCall(IERC20Min.transfer, (address(holder), amount)),
                address(holder),
                amount
            );
        }
        if (!b.ok) {
            // Fallback so (c)/(d) can still be tested: put a balance into the contract by storage write.
            deal(address(token), address(holder), amount);
            usedDeal = true;
        }
        _record("a_whale_to_freshEOA", a);
        _record("b_whale_to_contract", b);
        vm.serializeBool(json, "funded_contract_via_deal", usedDeal);

        // (c) contract -> fresh EOA
        Step memory c = _try(
            address(0),
            address(holder),
            abi.encodeCall(Holder.send, (address(token), eoa2, amount / 4)),
            eoa2,
            amount / 4
        );
        _record("c_contract_to_freshEOA", c);

        // (d) contract approves a third contract that calls transferFrom (router / Permit2 pattern)
        Step memory d0 = _try(
            address(0), address(holder), abi.encodeCall(Holder.approve, (address(token), address(puller), amount))
        );
        _record("d0_contract_approve", d0);
        Step memory d1 = _try(
            address(0),
            address(puller),
            abi.encodeCall(Puller.pull, (address(token), address(holder), address(puller), amount / 4)),
            address(puller),
            amount / 4
        );
        _record("d1_transferFrom_contract_to_spender", d1);
        Step memory d2 = _try(
            address(0),
            address(puller),
            abi.encodeCall(Puller.pull, (address(token), address(holder), eoa3, amount / 4)),
            eoa3,
            amount / 4
        );
        _record("d2_transferFrom_contract_to_thirdEOA", d2);

        vm.serializeAddress(json, "token", address(token));
        vm.serializeAddress(json, "whale", whale);
        vm.serializeUint(json, "fork_block", block.number);
        vm.serializeUint(json, "chainid", block.chainid);
        string memory out = vm.serializeString(json, "label", label);
        vm.writeJson(out, string.concat("./out/raw/", label, ".json"));
    }
}
