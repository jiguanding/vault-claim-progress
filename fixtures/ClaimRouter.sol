// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.39;

import {Aggregate} from "Study.sol";

// Local experiment for request ID zero. Anyone may relay an instruction.
// Its controller chooses the input and always receives the output.
contract ClaimRouter {
    Aggregate public immutable vault;
    struct Instruction {
        uint256 input;
        bool done;
    }
    mapping(address controller => mapping(bool depositSide => mapping(uint256 id => Instruction))) public jobs;

    error InvalidInstruction();
    error Completed();
    error InsufficientLimit();

    constructor(Aggregate v) {
        vault = v;
    }

    function schedule(bool dep, uint256 id, uint256 input) external {
        Instruction storage job = jobs[msg.sender][dep][id];
        if (input == 0 || job.input != 0) revert InvalidInstruction();
        job.input = input;
    }

    function execute(address controller, bool dep, uint256 id) external returns (uint256) {
        Instruction storage job = jobs[controller][dep][id];
        if (job.input == 0) revert InvalidInstruction();
        if (job.done) revert Completed();
        job.done = true;
        uint256 limit = dep ? vault.maxDeposit(controller) : vault.maxRedeem(controller);
        if (limit < job.input) revert InsufficientLimit();
        return dep
            ? vault.deposit(job.input, controller, controller)
            : vault.redeem(job.input, controller, controller);
    }
}
