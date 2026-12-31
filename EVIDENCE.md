# When should a second claim stop?

A wallet resubmitting a job wants to know whether **that job ran**. A controller coordinating multiple authorized routes might instead ask whether **any route has claimed** since an earlier observation. We ran both policies against the same replenishable position.

| Intervention before the job | One-use job | One-use job with checkpoint |
| --- | --- | --- |
| Someone else claims for C, then C is replenished | Pays C | Stops |
| Someone else claims for D, then D is replenished | Pays C | Pays C |
| Additional credit to C with no claim | Pays C | Pays C |
| A different relayer repeats the same successful job after refill | Stops | Stops |

The first row is a policy choice. A consumer whose job should still pay in that row does not need this extension. The [job fixture](fixtures/Checkpoint.sol) fixes the receiver, input and controller before approval. It uses a completion bit in both modes. The baseline needs no change to vault accounting. [Machine-readable traces](results/checkpoints.json) record the outcomes.

## When does the comparison begin?

The original conditional job observes at deployment. In the [expanded experiment](WINDOWS.md) a controller can keep an earlier observation or explicitly start a new interval after granting operator permission. A claim and refill before deployment separates the earlier observation from both later choices. Two fully funded independent jobs also show the cost of applying a position-wide stop condition indiscriminately.

## What real code establishes

**Centrifuge.** Its [router deposit path](https://github.com/centrifuge/protocol/blob/98c2e4b5e07d8e24340f6cf58f88fbfdcb8097c6/src/vaults/VaultRouter.sol#L154-L158) uses `maxMint` followed by `mint`. Its [redemption path](https://github.com/centrifuge/protocol/blob/98c2e4b5e07d8e24340f6cf58f88fbfdcb8097c6/src/vaults/VaultRouter.sol#L190-L194) uses `maxWithdraw` followed by `withdraw`. The [caller check](https://github.com/centrifuge/protocol/blob/98c2e4b5e07d8e24340f6cf58f88fbfdcb8097c6/src/vaults/VaultRouter.sol#L262-L266) also permits a third party when the controller is the receiver and the route is enabled. Our relay experiment uses that choice of amounts and receiver with an already authorized local operator.

The [position mapping](https://github.com/centrifuge/protocol/blob/98c2e4b5e07d8e24340f6cf58f88fbfdcb8097c6/src/vaults/README.md#L11) matters. A shared underlying position can span linked vaults. A local per-address counter would be insufficient if a second path could consume the same claimable position without updating the first view. The host would have to track the underlying position or decline support. The [VDK retry warning](https://docs.centrifuge.io/developer/vault-development-kit/integrating/) raises a separate question about whether a call can become a trade. This experiment cannot guarantee the execution mode.

**Lagoon.** The controller's own new request can collect an older payment in the [deposit library](https://github.com/hopperlabsxyz/lagoon-v0/blob/eaf5681d10379f3a72634ef2a9a78f0a16cba2b6/src/v1.0.0/libraries/ERC7540Lib.sol#L569-L578) or [redemption flow](https://github.com/hopperlabsxyz/lagoon-v0/blob/eaf5681d10379f3a72634ef2a9a78f0a16cba2b6/src/v1.0.0/ERC7540.sol#L466-L475). Despite the name of one [operator test](https://github.com/hopperlabsxyz/lagoon-v0/blob/eaf5681d10379f3a72634ef2a9a78f0a16cba2b6/test/v1.0.0/AutoClaimConsent.t.sol#L60-L77), the test expects the operator's first request to revert and then uses an explicit claim. Our composite call models the controller path only. A check based solely on the transaction's outer selector misses this payment.

The [Centrifuge base](https://github.com/centrifuge/protocol/blob/98c2e4b5e07d8e24340f6cf58f88fbfdcb8097c6/src/vaults/BaseVaults.sol#L27) fixes the request ID at zero. Lagoon [returns a deposit ID](https://github.com/hopperlabsxyz/lagoon-v0/blob/eaf5681d10379f3a72634ef2a9a78f0a16cba2b6/src/v1.0.0/libraries/ERC7540Lib.sol#L610-L620) and can interpret a zero query as the latest ID. Its composite operation illustrates a call pattern only. A zero query alone does not establish an aggregate position.

These are source readings. Neither codebase was executed here. The local fixtures model specific call patterns using a pinned OpenZeppelin mock. The examples establish multiple routes and composite payments. They do not establish demand for stopping the next job, endorsement, vendor conformance, or an issue with either implementation.

## The last output unit

The [deposit](https://github.com/OpenZeppelin/openzeppelin-contracts/blob/b7be722c5d5f006966283276e445f049a172973e/contracts/token/ERC20/extensions/ERC7540AdminDeposit.sol#L111-L145) and [redemption](https://github.com/OpenZeppelin/openzeppelin-contracts/blob/b7be722c5d5f006966283276e445f049a172973e/contracts/token/ERC20/extensions/ERC7540AdminRedeem.sol#L107-L138) fixtures round partial claims and drain the remainder on the final call. Start with one input unit and two output units.

| Call | Input consumed | Output received | Input total changes | Checkpoint changes |
| --- | ---: | ---: | --- | --- |
| Mint or withdraw one | 1 | 1 | Yes | Yes |
| Mint or withdraw the last one | 0 | 1 | No | Yes |

The second payment uses the remaining output of an already funded position. No extra value is created. Reverse the initial ratio to two inputs for one output and claim one input at a time. The first call consumes one and pays zero. Counting only payments misses that debit. The [test oracle](lib/checkpoint.mjs) uses differences in actual claimable input and receiver balances.

## Two implementations and their costs

[Serial](fixtures/Checkpoint.sol) advances a sequence when either leg is positive. Inferred records gross credited input and output at fulfillment. It subtracts the two remaining balances separately and packs both cumulative amounts. Under exact conservation both differences are nondecreasing. A qualifying claim increases at least one. Fulfillment increases credit and remainder equally.

Inferred is valid only for this bounded model. Its maxima must equal remaining output. For example, a policy cap dropping from 20 to 10 while 20 remains payable would manufacture an apparent payment of 10. A write-down of claimable value causes a similar ambiguity. The fixture uses checked 128-bit totals per leg. It is unsuitable where those bounds or accounting identities cannot be assured.

| Flow and strategy | First claim, extra gas | Next claim, extra gas | First fulfillment, extra gas | Next fulfillment, extra gas | Standalone read |
| --- | ---: | ---: | ---: | ---: | ---: |
| Deposit, Serial | 22,343 | 5,243 | 11 | 11 | 2,807 |
| Deposit, Inferred | −88 | −88 | 23,449 | 6,349 | 7,697 |
| Redeem, Serial | 22,436 | 5,336 | 22 | 22 | 2,807 |
| Redeem, Inferred | 0 | 0 | 23,448 | 6,348 | 7,719 |

The first four columns subtract the corresponding Aggregate message cost in [the report](results/checkpoints.json). Read is absolute. Each cycle requests 30, credits 30 for 20, reads where supported and claims in full. Costs are separate EthereumJS execution messages without transaction intrinsic gas, deployment or a relayer's overhead. Small variations include dispatch and compiler effects. The −88 delta provides no general gas-saving claim. The second design moves storage work to fulfillment, which can be a poor trade for a batch processor.

## What a reviewer can reject

- **A duplicate job.** A completion bit suffices in our control. [EIP-5792](https://eips.ethereum.org/EIPS/eip-5792) addresses wallet call bundles. [ERC-7741](https://eips.ethereum.org/EIPS/eip-7741) concerns operator authorization. Neither makes all independently authorized claims share one job.
- **A known fixed position.** With no other transitions the existing reads can identify input consumption under [these assumptions](DESIGN.md#when-two-existing-reads-suffice). [ERC-7887](https://eips.ethereum.org/EIPS/eip-7887) cancellation and [ERC-8161](https://eips.ethereum.org/EIPS/eip-8161) pending transfers complicate a pending-plus-claimable calculation. A pending transfer alone leaves claimable balances unchanged.
- **A lifecycle or payout query.** [ERC-5725](https://eips.ethereum.org/EIPS/eip-5725) exposes claimed payouts for vesting NFTs. [Fund metadata](https://github.com/ethereum/ERCs/pull/1845) and the [fixed-rate epoch proposal](https://github.com/ethereum/ERCs/pull/2009) describe other lifecycle information. A payment amount, current epoch or time window does not by itself establish both sides of an aggregate claim.
- **Choosing an epoch.** [The separate selection proposal](https://github.com/ethereum/ERCs/pull/2456) asks which nonzero ID to spend. This profile has no selection method and no dependency on that proposal.

The comparison covers the cited versions and proposals. It cannot establish global novelty. The strongest reason to defer standardization is still the lack of a documented consumer whose intended behavior differs from the one-use control.

## Reproduction

Follow [the setup](README.md#reproduce). Inspect [the tests](test/checkpoint.test.mjs) for the two relayers, failed-then-successful execution, operator changes, rollback, discovery, rounding and two successive reads after claims in one transaction. The [Anvil pairs](results/checkpoint-blocks.json) separately hold the parent block fixed and compare a claim and refill for C with the same operations for D. Only the checkpoint for the paying position changes. Each strategy produces different sibling state roots. The [unextended control](results/anvil.json) produces equal sibling state roots.
