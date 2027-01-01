# Claim checkpoints for aggregate asynchronous vaults

**Working paper for implementer review.** Guanding Ji (Oovix Inc.). No ERC number has been assigned. [Evidence and costs](EVIDENCE.md) · [Open question](https://github.com/jiguanding/vault-claim-progress/issues/1)

**Scope after implementer feedback.** Use [caller-side scheduling and receipts](ROUTES.md) for shared instructions and off-chain handoffs. This optional read is under study only for explicit conditions on other authorized claims that a caller must check at execution. We are seeking a concrete integration that needs this behavior.

## Abstract

A vault can expose one value that changes whenever a claim consumes input or pays output for a controller. A caller can save that value and compare it immediately before submitting an ordinary claim in the same execution. The comparison works even when a second request has restored the original claimable balance.

## Motivation

A controller approves a job to redeem 30 shares. The instruction is to stop for review if anyone has claimed from that redemption position in the meantime. An operator withdraws the full amount. Another request settles and the controller again has 30 claimable. The job has never run, and an ordinary redemption would succeed. Neither fact answers the controller's question.

A wallet trying to learn whether one transaction landed should check its receipt. A job that may run once can keep its own completion flag. The narrower case here arises when a contract needs to notice *other* authorized activity before proceeding, with no trusted off-chain observer and no common gateway.

## Proposed interface

```solidity
interface IClaimCheckpoint {
    function claimCheckpoint(address controller, bool depositSide) external view returns (bytes32);
}
```

The proposed [ERC-165](https://eips.ethereum.org/EIPS/eip-165) identifier is `0x7092051e`. The interface is optional. The following rules define the experimental profile.

1. Scope is one [ERC-7540](https://eips.ethereum.org/EIPS/eip-7540#request-ids) vault using request ID zero throughout, one controller and one asynchronous flow. `true` selects deposits and `false` selects redemptions. A vault advertising support MUST cover every asynchronous flow it provides. A query for a synchronous flow MUST revert.
2. At completed operation boundaries the result MUST be independent of the caller. An unused position MUST have a stable initial value. Zero is valid. A consumer MUST compare only for equality, on the same chain, vault, controller and flow, along a single canonical history.
3. A qualifying claim consumes a positive amount of the position's claimable input **or** pays positive claim output. For deposits the pair is assets consumed and shares paid. For redemptions it is shares consumed and assets paid. Use the actual accounting of the claim, including rounding. A cancellation refund is a separate operation.
4. Each committed qualifying claim MUST leave a value never previously returned at a completed boundary for that key. Cover every entry point, including authorized operators, composed calls and any other route spending the same position. Two successive claims in the same block count separately. A claim drawing down the position to zero MUST preserve its history.
5. Without a qualifying claim, the result MUST stay unchanged. This includes new requests, fulfillment, operator changes, cancellation, pending transfers, zero-for-zero calls and reverted execution. For a composite operation apply the rule to its constituent claims. An outer revert undoes every change.
6. An implementation MUST NOT recycle values after a refill, upgrade or change of accounting backend. It MUST NOT advertise support if it cannot track all paths or preserve continuity. Consumers requiring the condition MUST stop if support is absent, the read fails or the value differs.

The interface confers no authority and changes no ordinary claim method. Callers still need to check the intended operation, receiver, amount limits, output terms and authorization. In particular, unchanged progress does not establish unchanged pricing or availability.

## Observation interval

A caller enforcing a condition of no intervening claims MUST bind the expected value and its scope to the instruction at the intended starting observation. It MUST NOT silently refresh the value during job deployment or execution. The controller may explicitly choose a later starting observation for a new instruction. An operator grant alone does not select an interval.

The caller checks support and compares the value immediately before settlement in the same execution. A value of zero cannot stand for an uninitialized instruction. An application that intends two independent payments should avoid applying a shared stop condition by default. A second 15-unit job can otherwise stop while 15 units remain available.

[Four consumer policies](WINDOWS.md) distinguish the first observation, deployment and explicit activation. These choices require no new vault methods.

## Rationale

**Why both sides?** A claim for one output unit can cost zero *additional* input after the previous call rounded up. Conversely a positive input debit can round to zero output. A test based on either amount alone misses one of these cases.

**Why an opaque value?** A sequence number and a pair of cumulative amounts answer the same equality question. Their numerical changes differ. The user does not need a universal unit, a lifetime payout statement or per-claim history. A block number cannot distinguish two updates within a block. An event alone cannot be read directly by another contract from past transaction logs.

**Why no request ID?** Requiring a policy over unrelated epochs would reject jobs that touch disjoint positions. Selecting a nonzero ID and testing whether its history changed are different operations. This study covers only the aggregate case.

## Compatibility and deployment

Existing vaults can remain unchanged. A current-balance adapter cannot recover omitted history in the [paired blocks](results/anvil.json). A restricted caller that already mediates every claim can implement the policy itself. A vault with reliable historical accounting might compute the value on demand.

A newly enabled implementation can choose its initial value at activation. Consumers need a fresh observation after activation. A wrapper that can observe only its own calls cannot advertise coverage for an underlying position with independent spending paths.

## Test cases

| Completed operations after the observation | Expected comparison |
| --- | --- |
| Request, then fulfill, with no payment | Equal |
| Operator claims and a funder restores both balances | Different |
| Same activity for another controller or only the opposite flow | Equal |
| Mint or withdraw the remaining output at zero incremental input | Different |
| Deposit or redeem positive input for zero rounded output | Different |
| Claim inside a new request, followed by an outer revert | Equal |
| Two claims separated by a read, even in the same block | Three distinct observations including the initial read |

The [test fixtures](fixtures/Checkpoint.sol) implement two alternatives. [Replay instructions](README.md#reproduce) cover EthereumJS and Anvil. The fixtures implement two asynchronous flows. Synchronous-flow rejection, upgrades, shared backends and cancellation remain integration requirements outside those fixtures.

## Security considerations

Record the observation together with the full scope and the intended action. A wallet must reassess after a reorganization. Separate branches can produce identical tokens. A comparison made in an earlier transaction cannot condition a subsequent transaction. Even a same-execution comparison is a point-in-time observation. It gives no lock across callbacks or intervening external calls.

A legitimate small claim can invalidate an outstanding job. A controller who wants independent jobs to continue should avoid this policy. An unchanged token gives no assurance about deposits, repricing, permissions, pending cancellations or execution on an instant-trade path.

Finite counters must be sized for the host's lifetime bounds. A wrapping or resettable counter breaks the equality guarantee. The bounded arithmetic in the example that derives a token from two totals is for the experiment only. A host must not introduce a new settlement limit simply to support this read.

## Open decision

[Community discussion on Ethereum Magicians](https://ethereum-magicians.org/t/should-an-erc-7540-claim-job-stop-if-another-operator-has-already-claimed/31043)

Which live integration would deliberately pause after an unrelated authorized payment? An example should identify the second spending route, the actual user instruction and why an existing gateway or receipt check cannot enforce it. A deployment that prefers to keep paying is equally useful evidence.
