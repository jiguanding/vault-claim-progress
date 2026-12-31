// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.39;

import {Position, IClaimCheckpoint} from "Checkpoint.sol";

// Local consumer fixture. All terms except the observation are fixed at deployment.
// The vault operator grant is separate from the controller's one-time instruction.
contract WindowJob {
    Position public immutable vault;
    address public immutable controller;
    bool public immutable depositSide;
    uint256 public immutable amount;
    bytes32 public saved;
    bool public armed;
    bool public done;

    error NotController();
    error NotOperator();
    error AlreadyArmed();
    error Inactive();
    error Unsupported();
    error Changed();

    constructor(Position v, address c, bool side, uint256 n) {
        require(c != address(0) && n != 0);
        vault = v;
        controller = c;
        depositSide = side;
        amount = n;
    }

    function _observe() private view returns (bytes32) {
        if (!vault.supportsInterface(type(IClaimCheckpoint).interfaceId)) revert Unsupported();
        return vault.claimCheckpoint(controller, depositSide);
    }

    function _arm(bytes32 expected) private {
        if (msg.sender != controller) revert NotController();
        if (armed) revert AlreadyArmed();
        if (!vault.isOperator(controller, address(this))) revert NotOperator();
        saved = expected;
        armed = true;
    }

    // Preserve an earlier observation, including zero. A stale instruction
    // may be recorded but can never pass the execution comparison.
    function armFrom(bytes32 expected) external {
        _arm(expected);
    }

    // Explicitly start a fresh interval at this call, not at operator approval.
    function armNow() external {
        _arm(_observe());
    }

    function execute() external returns (uint256) {
        if (!armed || done) revert Inactive();
        done = true;
        if (_observe() != saved) revert Changed();
        return depositSide
            ? vault.deposit(amount, controller, controller)
            : vault.redeem(amount, controller, controller);
    }
}
