# What should a second operator be able to observe?

This earlier experiment measures input alone. [The follow-up](EVIDENCE.md#the-last-output-unit) shows why that misses a final output payment and compares two ways to cover both sides.

The proposed condition for this study is narrow. Before executing a fresh instruction for C, abort if **any positive claim input** has been consumed from C's position since the observation. A different rule, “do not execute this particular instruction twice”, needs an instruction identifier. A different legitimate claim can invalidate our condition without executing that instruction.

## Why the two histories matter

The two baseline branches have identical final state and disagree on whether C has claimed. Any deterministic answer based only on that state must be identical in both branches. The missing information is in the path to that state. An auditor with the receipt can read the controller. An on-chain reader would need additional evidence or a stored observation.

A control comparing a claim and refill with no action at all would be insufficient. The receiver balance, funder balance and totals would differ. The paired histories hold these fixed by changing only which controller was selected for the claim, replacement request and fulfillment. All three transactions fit into one sibling block, so the earlier block hash stored under [EIP-2935](https://eips.ethereum.org/EIPS/eip-2935) is the same. The block driver pins the next base fee from the common parent on each branch. Restoring a local snapshot alone can leave a different fee estimate and change the fee recipient balance.

The comparison is intentionally limited to the branch tips. A caller supplying history, a proof or pre-agreed off-chain evidence has more information. Equal state at those tips makes no claim about future block hashes, finality or canonical inclusion.

## When two existing reads suffice

Suppose the controller has 60 pending. The vault makes 30 claimable twice, with a claim between allocations. A caller has an observation from just after the first allocation.

| Step | Pending | Claimable | Sum | Input spent since observation |
| --- | ---: | ---: | ---: | ---: |
| First allocation | 30 | 30 | 60 | 0 |
| Claim | 30 | 0 | 30 | 30 |
| Second allocation | 0 | 30 | 30 | 30 |

The same claimable balance appears twice. The sum distinguishes the two rows. If the only transitions are exact fulfillment and claims, fulfillment moves input between columns and each claim subtracts its input. Over that interval, **input spent = initial sum − current sum**. An exact-output call counts the rounded input actually consumed. Both sums must fit in the reader's integer type.

This calculation is per vault, flow, controller and request ID. The caller must have an earlier trusted observation, reliable getters, and a reason to know that the interval is closed to other changes. A nonzero ID alone supplies no such assurance. The [ERC-7540 security considerations](https://eips.ethereum.org/EIPS/eip-7540#security-considerations) caution that the views can be stale. A cancellation, transfer between controllers, write-down or key reuse also invalidates the calculation.

[BalanceReader](fixtures/BalanceReader.sol) keeps no persistent state. The controller supplies the previous sum. The reader checks it, attempts an ordinary claim and checks the remainder within one call. Its [deposit and redemption tests](test/balances.test.mjs) set explicit limits on this approach.

- **Closed epochs.** A and B hold 70 and 10. A request for 10 at B would take 10 from A through the ordinary call. The postcondition reverts the claim. After a separate call takes 70 from A and 5 from B, a stale observation of 10 at B fails, while a fresh observation of 5 permits the final 5. The reader can refuse an allocation but cannot select B ahead of A.
- **Additional funding.** With 30 ready and no claim, another 30 pending raises the sum to 60. Treating every change as a claim would stop a valid instruction.
- **Replacement funding.** With 30 ready, spending 30 and restoring 30 leaves the sum unchanged. The reader admits both branches in the [paired histories](README.md#same-state-different-payments) even though only one satisfies the condition.

No extra vault storage is needed in the closed case. The guard still makes external calls and costs gas. An integration that can constrain the interval should try this approach before adding a persistent counter. An integration that can receive trusted receipts or a proof can also use information outside the current vault state.

## Two storage choices

A revision that advances at every positive debit is enough for equality checks. Cumulative input also tells the caller how much has been consumed. Both need one current value per observed key unless the host already keeps enough accounting data. In the measured example, two claims for 15 and one claim for 30 deliberately give the same cumulative input. They would produce different revision counts.

The experimental aggregate vault exposes `consumed(depositSide, controller)`. Request ID zero is implicit. The second operator is a contract. When the controller calls it, it checks the expected input total and calls the existing vault entry point in the same execution. Both ordinary and exact-output paths share the accounting hooks.

- Count consumed **assets** for deposit and mint, **shares** for redemption and withdrawal. Asking for 3 output units at 30 input for 20 output consumes 5 after rounding up in the fixture.
- Funding, fulfillment, approval changes, reverted calls and zero-input calls contribute nothing. An outer revert restores the old total.
- A change to the conversion rate can alter the payout while the observed total stays fixed. Output limits remain the integrator's responsibility.
- In a nonzero-ID vault the aggregate can give a false positive. The [queue example](README.md#same-epoch-different-ordinary-limits) spends 30 at A without touching B. An ordinary claim spanning A and B would need to account separately for the 70 and the 5. The aggregate prototype cannot supply this information.

## Cost in the pinned fixture

Anvil receipt gas for the first successful claim on an untouched counter and a later claim for the same controller after a refill. Each row compares the same operation in two contracts. The first operation also pays a previously empty receiver. The later one pays a receiver with a balance. The difference within a row includes changes in dispatch and compiled code. It excludes the cost of the separate reader.

| Operation | Baseline | With consumed input | Difference |
| --- | ---: | ---: | ---: |
| Deposit, first | 90,744 | 113,080 | 22,336 |
| Deposit, later | 56,544 | 61,780 | 5,236 |
| Redeem, first | 77,351 | 99,692 | 22,341 |
| Redeem, later | 60,251 | 65,492 | 5,241 |

[Raw block observations](results/anvil.json) include the three receipt gas values in order and the later claim in `subsequentGas`. These deltas are specific to this harness. A long-lived aggregate key needs a defined response to cumulative overflow, migrations and resets. A per-ID design may retain a storage slot for each exhausted position.

## Existing tools and their limits

| Requirement | First choice | Remaining distinction |
| --- | --- | --- |
| Recover the outcome of a wallet bundle | [EIP-5792](https://eips.ethereum.org/EIPS/eip-5792#wallet_sendcalls) and its status query | Rejecting duplicate bundle IDs does not observe a different operator's new call. |
| Prevent authorization reuse | [ERC-3009](https://eips.ethereum.org/EIPS/eip-3009), [ERC-7741](https://eips.ethereum.org/EIPS/eip-7741) | An authorization nonce tracks that authorization. Ordinary settlement need not use it. |
| Sequence a smart account's operations | [ERC-4337](https://eips.ethereum.org/EIPS/eip-4337#semi-abstracted-nonce-support) | A second operator can be a different account. |
| Check a single-use withdrawal request | [Lido's withdrawal queue](https://docs.lido.fi/contracts/withdrawal-queue-erc721/) exposes `isClaimed` per request | A terminal flag suffices there. Replenishable positions can have several valid claims. |
| Track payouts for a vesting NFT | [ERC-5725](https://eips.ethereum.org/EIPS/eip-5725) already specifies `claimedPayout(tokenId)` | A vault's controller, flow and possibly request ID identify the position. Inputs and outputs can use different units. |
| Reconstruct payments off chain | Canonical receipts and documented vault events | This is sufficient for the two aggregate histories when the log is available. |
| Restrict all activity to one gateway | Keep an application ledger there | This can be enough when no other authorized path can spend the balance. |

[ERC-7540](https://eips.ethereum.org/EIPS/eip-7540#request-ids) defines pending and claimable amounts. [ERC-7887](https://eips.ethereum.org/EIPS/eip-7887) covers cancellation and [ERC-8161](https://eips.ethereum.org/EIPS/eip-8161) covers pending transfers. Neither should silently count a reduction in pending input as a paid claim. These comparisons do not establish novelty.

## A real retry question with a different answer

[Centrifuge’s VDK integration guide](https://docs.centrifuge.io/developer/vault-development-kit/integrating/) describes a dual-mode vault. Depending on the controller’s current state and the entry point, a retry by the owner can be an instant trade. The guide distinguishes claim-only calls and advises checking what can be claimed. This is a question about **which operation will run**. A consumption counter alone cannot constrain the operation. Use an entry point with the required semantics.

There is a separate question once a caller knows that a call can only claim. Has another authorized path consumed any of the controller’s position since the observation? The paired histories isolate this question. The guide also distinguishes per-request pending data from aggregated claims. Adding one request’s pending amount to a controller-wide claimable balance would mix different keys.

This comparison uses the published [VDK documentation](https://docs.centrifuge.io/developer/vault-development-kit/specification/). The tests here use OpenZeppelin fixtures. There is no VDK execution result or claim that its integrators need this interface.

## When would this be worth standardizing?

A useful counterexample would be an integration in which two independent operators can spend the same position, an on-chain caller must condition execution on prior consumption, and neither event reconciliation nor one gateway meets the requirement. Which observation would that caller need, a changed value or an exact quantity? Which ordinary or custom entry points can change it?

First establish a real consumer. For an integration that cannot close the interval, compare a stored revision with existing accounting records and measure the cost of a multi-ID claim. Specify key reuse, deletion, migration, overflow and rollback before proposing an interface. For a wallet that only needs to display whether its own call succeeded, start with existing receipts.
