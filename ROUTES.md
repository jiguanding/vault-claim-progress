# Which claim attempts share an instruction?

[An implementer asked us to keep the decision in the wallet or router](https://github.com/jiguanding/vault-claim-progress/issues/1#issuecomment-8255187910). We tested that approach first. The controller decides whether two callers can deliver the same instruction or should deliver two separate payments. The vault only sees ordinary claims.

## One router, two possible instructions

In the [local router](fixtures/ClaimRouter.sol), the controller schedules an input amount and receives the entire output. Anyone can relay the call. A router serves a single vault and records completion by controller, deposit or redemption side, and local instruction number. The number belongs to the router. The [ERC-7540 request ID](https://eips.ethereum.org/EIPS/eip-7540#request-ids) stays zero throughout.

Start with 30 units ready for 20 output. Both callers have their direct operator grants removed for this comparison. Only the scheduled routes are used. The router checks the current ordinary input limit immediately before calling the vault. Deposit inputs are assets and redemption inputs are shares.

| Instructions scheduled by the controller | First attempt | Second attempt | Input left |
| --- | --- | --- | ---: |
| Same router, IDs 1 and 2 for 15 each | Pays 10 | Pays 10 | 0 |
| Same router, ID 1 for 15, two relayers | Pays 10 | Reverts with `Completed()` | 15 |
| Two routers, ID 1 for 15 on each | Pays 10 | Pays 10 | 0 |

The last row has two explicit authorizations. A matching number in separate stores carries no shared meaning. For interchangeable routes, use a single completion record. An instruction that reverts remains available for retry. Another controller or the opposite flow can reuse the same number independently.

## What can an incoming operator learn?

First schedule a 30-unit job for C. Both C and D have 30 ready. A separate operator sends the same output to the same receiver in two alternative histories. In one history the operator claims for C and replenishes C. In the other it claims for D and replenishes D.

The [handoff test](test/routes.test.mjs) compares the full EthereumJS state roots with the scheduled instruction already present. The starting roots match. After replenishment the roots match again, C's limit is 30 in both histories and the router pays 20 in both. The final roots also match. The settlement event in the pinned fixture identifies the controller in each history, so an off-chain reader can distinguish the two before relaying.

Use receipts for a handoff when an off-chain decision suffices. Check the host's event fields, canonical inclusion and ordering. These tests decode the settlement in a known interval. They do not model a live indexer, prove that every vault emits identical fields or guarantee that nothing else settles between a read and execution.

## Remaining question for implementers

Does a deployed integration need to enforce **stop after any intervening claim for this controller and flow**, inside the settlement call, even when an independent authorized route can settle outside the wallet? Which user instruction requires it, and why would a shared router or an off-chain handoff check be insufficient?

Only that narrower case motivates investigating an optional [read-only observation](CHECKPOINT.md). The [15 + 15 comparison](WINDOWS.md) shows why applying it by default would reject an intended payment. No vault extension is needed for the routing table above. Selecting the source request for settlement is a separate [ERC-8597 topic](https://github.com/ethereum/ERCs/pull/2456).

## Reproduce

Follow the [pinned setup](README.md#reproduce) and run `node --test test/routes.test.mjs`. Six cases on each side cover the three rows, controller and flow scope, retries and the paired histories. These are local fixtures. They omit production features such as cancellation, deadlines and minimum output constraints.
