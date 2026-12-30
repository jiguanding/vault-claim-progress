// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.39;
import {Position} from "Checkpoint.sol";

// Compare at three operation boundaries within one transaction.
contract SameBlock {
    function split(Position v, bool dep) external returns (bytes32[3] memory seen) {
        address c = msg.sender;
        seen[0] = v.claimCheckpoint(c, dep);
        for (uint256 i = 1; i <= 2; ++i) {
            uint256 paid = dep ? v.deposit(15, c, c) : v.redeem(15, c, c);
            require(paid == 10);
            seen[i] = v.claimCheckpoint(c, dep);
        }
    }
}
