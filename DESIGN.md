# What should a second operator be able to observe?

The proposed condition for this study is narrow. Before executing a fresh instruction for C, abort if **any positive claim input** has been consumed from C's position since the observation. A different rule, “do not execute this particular instruction twice”, needs an instruction identifier. A different legitimate claim can invalidate our condition without executing that instruction.

## Why the two histories matter

The two baseline branches have identical final state and disagree on whether C has claimed. Any deterministic answer based only on that state must be identical in both branches. The missing information is in the path to that state. An auditor with the receipt can read the controller. An on-chain reader would need additional evidence or a stored observation.

A control comparing a claim and refill with no action at all would be insufficient. The receiver balance, funder balance and totals would differ. The paired histories hold these fixed by changing only which controller was selected for the claim, replacement request and fulfillment. All three transactions fit into one sibling block, so the earlier block hash stored under [EIP-2935](https://eips.ethereum.org/EIPS/eip-2935) is the same. The block driver pins the next base fee from the common parent on each branch. Restoring a local snapshot alone can leave a different fee estimate and change the fee recipient balance.

The comparison is intentionally limited to the branch tips. A caller supplying history, a proof or pre-agreed off-chain evidence has more information. Equal state at those tips makes no claim about future block hashes, finality or canonical inclusion.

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
| Track payouts for a vesting NFT | [ERC-5725](https://eips.ethereum.org/EIPS/eip-5725) already specifies `claimedPayout(tokenId)` | A vault's controller, flow and possibly request ID identify the position. Inputs and outputs can use different units. |
| Reconstruct payments off chain | Canonical receipts and documented vault events | This is sufficient for the two aggregate histories when the log is available. |
| Restrict all activity to one gateway | Keep an application ledger there | This can be enough when no other authorized path can spend the balance. |

[ERC-7540](https://eips.ethereum.org/EIPS/eip-7540#request-ids) defines pending and claimable amounts. [ERC-7887](https://eips.ethereum.org/EIPS/eip-7887) covers cancellation and [ERC-8161](https://eips.ethereum.org/EIPS/eip-8161) covers pending transfers. Neither should silently count a reduction in pending input as a paid claim. These comparisons do not establish novelty.

## When would this be worth standardizing?

A useful counterexample would be an integration in which two independent operators can spend the same position, an on-chain caller must condition execution on prior consumption, and neither event reconciliation nor one gateway meets the requirement. Which observation would that caller need, a changed value or an exact quantity? Which ordinary or custom entry points can change it?

First establish a real consumer. Then compare a derived getter against a stored revision in a second accounting model and measure the cost of a multi-ID claim. Specify key reuse, deletion, migration, overflow and rollback before proposing an interface. For a wallet that only needs to display whether its own call succeeded, start with existing receipts.
