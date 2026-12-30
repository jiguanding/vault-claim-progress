// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.39;

import {Aggregate} from "Study.sol";
import {IERC20} from "contracts/token/ERC20/ERC20.sol";

interface IClaimCheckpoint {
    function claimCheckpoint(address controller, bool depositSide) external view returns (bytes32);
}

// Test-only flows, not deployed vendor code. Both variants use the same aggregate vault.
abstract contract Position is Aggregate, IClaimCheckpoint {
    constructor(IERC20 a) Aggregate(a) {}

    function supportsInterface(bytes4 id) public view override returns (bool) {
        return id == type(IClaimCheckpoint).interfaceId || super.supportsInterface(id);
    }

    // Controller explicitly initiates both steps. The old payment and the new
    // request occur under one outer selector. A failed second step undoes both.
    function collectAndRequest(bool dep, uint256 n) external {
        address c = msg.sender;
        if (dep) {
            uint256 old = claimableDepositRequest(0, c);
            if (old != 0) deposit(old, c, c);
            requestDeposit(n, c, c);
        } else {
            uint256 old = claimableRedeemRequest(0, c);
            if (old != 0) redeem(old, c, c);
            requestRedeem(n, c, c);
        }
    }
}

// Strategy A advances once per nonempty claim, regardless of its size.
contract Serial is Position {
    mapping(address => mapping(bool => uint256)) private _serial;
    constructor(IERC20 a) Position(a) {}

    function claimCheckpoint(address c, bool dep) external view returns (bytes32) {
        return bytes32(_serial[c][dep]);
    }

    function _deposit(address c, address r, uint256 assets, uint256 shares) internal override {
        if (assets != 0 || shares != 0) ++_serial[c][true];
        super._deposit(c, r, assets, shares);
    }

    function _withdraw(address caller, address r, address c, uint256 assets, uint256 shares) internal override {
        if (assets != 0 || shares != 0) ++_serial[c][false];
        super._withdraw(caller, r, c, assets, shares);
    }
}

// Strategy B writes at fulfillment only. This model has exact claimable
// balances, no non-claim removals and bounded totals. Read between calls.
contract Inferred is Position {
    struct Credit { uint128 input; uint128 output; }
    mapping(address => mapping(bool => Credit)) private _credited;
    constructor(IERC20 a) Position(a) {}

    function _credit(address c, bool dep, uint256 n, uint256 out) private {
        require(n <= type(uint128).max && out <= type(uint128).max);
        Credit storage a = _credited[c][dep];
        a.input += uint128(n);
        a.output += uint128(out);
    }

    function _fulfillDeposit(uint256 n, uint256 out, address c) internal override {
        super._fulfillDeposit(n, out, c);
        _credit(c, true, n, out);
    }

    function _fulfillRedeem(uint256 n, uint256 out, address c) internal override {
        super._fulfillRedeem(n, out, c);
        _credit(c, false, n, out);
    }

    function claimCheckpoint(address c, bool dep) external view returns (bytes32) {
        Credit memory a = _credited[c][dep];
        uint256 input = a.input - (dep ? claimableDepositRequest(0, c) : claimableRedeemRequest(0, c));
        // Only valid here because the maxima equal gross output remaining.
        uint256 output = a.output - (dep ? maxMint(c) : maxWithdraw(c));
        return bytes32((input << 128) | output);
    }
}

// One job per contract. The controller approves a specific job and is always the payee.
// Relayers cannot change the terms. Single-use works on the unmodified baseline.
contract Job {
    enum Policy { Once, IfUnchanged }
    address public immutable controller;
    Aggregate public immutable vault;
    bool public immutable dep;
    uint256 public immutable amount;
    Policy public immutable policy;
    bytes32 public immutable saved;
    bool public done;
    error AlreadyDone();
    error Changed();

    constructor(Aggregate v, address c, bool depositSide, uint256 n, Policy p) {
        require(n != 0);
        vault = v;
        controller = c;
        dep = depositSide;
        amount = n;
        policy = p;
        saved = p == Policy.Once ? bytes32(0) : IClaimCheckpoint(address(v)).claimCheckpoint(c, depositSide);
    }

    // The controller activates this specific job by approving it on the fixture.
    function execute() external returns (uint256) {
        if (done) revert AlreadyDone();
        done = true;
        if (policy == Policy.IfUnchanged &&
            IClaimCheckpoint(address(vault)).claimCheckpoint(controller, dep) != saved) revert Changed();
        return dep ? vault.deposit(amount, controller, controller) : vault.redeem(amount, controller, controller);
    }
}
