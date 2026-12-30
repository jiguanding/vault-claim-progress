// SPDX-License-Identifier: Apache-2.0
pragma solidity ^0.8.31;

interface IVaultViews {
    function pendingDepositRequest(uint256 id, address controller) external view returns (uint256);
    function claimableDepositRequest(uint256 id, address controller) external view returns (uint256);
    function pendingRedeemRequest(uint256 id, address controller) external view returns (uint256);
    function claimableRedeemRequest(uint256 id, address controller) external view returns (uint256);
    function deposit(uint256 assets, address receiver, address controller) external returns (uint256);
    function redeem(uint256 shares, address receiver, address controller) external returns (uint256);
}

// Local experiment only. The sum indicates progress only over an interval with
// exact, conserved inputs and no additions or removals other than claims.
contract BalanceReader {
    error Changed(uint256 expected, uint256 observed);
    error UnexpectedRemainder(uint256 expected, uint256 observed);

    function remaining(IVaultViews v, bool depositSide, uint256 id, address c) public view returns (uint256) {
        if (depositSide) return v.pendingDepositRequest(id, c) + v.claimableDepositRequest(id, c);
        return v.pendingRedeemRequest(id, c) + v.claimableRedeemRequest(id, c);
    }

    // Check the old observation, try the ordinary claim, then check the selected
    // position. The last check can undo the vault's choice but cannot change it.
    function take(IVaultViews v, bool depositSide, uint256 id, uint256 expected, address r, uint256 n)
        external returns (uint256 output)
    {
        address c = msg.sender;
        uint256 beforeClaim = remaining(v, depositSide, id, c);
        if (beforeClaim != expected) revert Changed(expected, beforeClaim);
        require(n > 0 && n <= beforeClaim);
        output = depositSide ? v.deposit(n, r, c) : v.redeem(n, r, c);
        uint256 afterClaim = remaining(v, depositSide, id, c);
        if (afterClaim != beforeClaim - n) revert UnexpectedRemainder(beforeClaim - n, afterClaim);
    }
}
