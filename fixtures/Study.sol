// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.39;

// Local test scaffolding only. The driver can issue assets and fulfill requests freely.
import {IERC20, ERC20} from "contracts/token/ERC20/ERC20.sol";
import {ERC7540} from "contracts/token/ERC20/extensions/ERC7540.sol";
import {ERC7540AdminMock} from "contracts/mocks/token/ERC7540AdminMock.sol";
import {ERC7540EpochMock, ERC7540ManualEpochMock} from "contracts/mocks/token/ERC7540EpochMock.sol";

contract Asset is ERC20 {
    constructor() ERC20("Test assets", "ASSET") {}
    function issue(uint256 n) external { _mint(msg.sender, n); }
}

// The two baseline contracts expose fulfillment for a test driver only. The inherited
// request, claim, accounting and discovery functions run without source changes.
contract Aggregate is ERC7540AdminMock {
    constructor(IERC20 a) ERC20("Test shares", "SHARE") ERC7540(a) ERC7540AdminMock(address(0)) {}

    function release(bool depositSide, address c, uint256 input, uint256 output) external {
        if (depositSide) _fulfillDeposit(input, output, c);
        else _fulfillRedeem(input, output, c);
    }
}

contract Queue is ERC7540ManualEpochMock {
    constructor(IERC20 a) ERC20("Test shares", "SHARE") ERC7540(a) ERC7540EpochMock(address(0)) {}

    function release(bool depositSide, uint256 id, uint256 output) external {
        if (depositSide) _fulfillDeposit(id, output);
        else _fulfillRedeem(id, output);
    }
}

// Experimental comparison only. ID zero is implicit in Aggregate. Count input
// units, never outputs. The two hooks cover all four ordinary claim methods.
contract Measured is Aggregate {
    mapping(bool depositSide => mapping(address controller => uint256)) public consumed;

    constructor(IERC20 a) Aggregate(a) {}

    function _deposit(address c, address r, uint256 assets, uint256 shares) internal override {
        consumed[true][c] += assets;
        super._deposit(c, r, assets, shares);
    }

    function _withdraw(address caller, address r, address c, uint256 assets, uint256 shares) internal override {
        consumed[false][c] += shares;
        super._withdraw(caller, r, c, assets, shares);
    }
}

// A second operator can check a public counter and call the ordinary entry point
// in one execution. The controller is always the caller. No signed data is involved.
contract Reader {
    error Changed(uint256 expected, uint256 observed);
    error Undo();

    function take(Measured vault, bool depositSide, uint256 expected, address r, uint256 n)
        public returns (uint256)
    {
        uint256 observed = vault.consumed(depositSide, msg.sender);
        if (observed != expected) revert Changed(expected, observed);
        if (depositSide) return vault.deposit(n, r, msg.sender);
        return vault.redeem(n, r, msg.sender);
    }

    function takeThenRevert(Measured vault, bool depositSide, uint256 expected, address r, uint256 n) external {
        take(vault, depositSide, expected, r, n);
        revert Undo();
    }
}
