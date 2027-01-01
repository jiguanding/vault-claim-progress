# Can a vault tell who already claimed?

A second operator is ready to claim 30 for C. The instruction is valid only if nobody has claimed for C since the operator last checked. Both C and D now have 30 claimable and nothing pending. The receiver has been paid once. Which controller's balance paid for it?

In this [ERC-7540](https://eips.ethereum.org/EIPS/eip-7540) experiment, **two histories lead to the same state root and different receipts**. Reading the latest balances cannot answer that question. A receipt can. The distinction matters when a contract has only current state and must decide in the same execution whether to proceed.

[Anvil blocks](results/anvil.json) · [EthereumJS traces](results/ethereumjs.json) · [Tests](test/) · [Costs and alternatives](DESIGN.md) · [CI](https://github.com/jiguanding/vault-claim-progress/actions/workflows/replay.yml)

## Start with the wallet or router

[12 routing tests](ROUTES.md) use the ordinary vault interface. Give two relayers one shared instruction and only the first succeeds. Schedule two separate instructions and both pay. A receipt also distinguishes which controller paid during a handoff. The experimental vault read below remains an open question for contracts that need to enforce an explicit condition across independent operators in the same execution.

## Two jobs, 15 shares each

One job settles half of a 30-share position. A second approved job can still settle the other half. A rule that stops after any claim will block that second payment even when the controller intended both. A separate timing choice matters when someone claims and replenishes the position between instruction and activation.

[Compare four policies in 80 local runs](WINDOWS.md) · [Controller-selected start](fixtures/WindowJob.sol) · [Join the ERC-7540 discussion](https://ethereum-magicians.org/t/should-an-erc-7540-claim-job-stop-if-another-operator-has-already-claimed/31043)

## Should the second operator stop?

A one-use job already handles a repeat submission by another relayer. It still pays after a *different* authorized claim and refill. If the controller wants to stop in that case, a [claim checkpoint](CHECKPOINT.md) gives the job one value to compare before settlement.

A counter of consumed input alone misses a payment. Start with one input for two output units. Mint or withdraw one twice. The second call delivers the last output unit with no further input debit. [Two implementations and a control](EVIDENCE.md) show the result in both flows, including the cost of recording progress at claim time or deriving it from fulfillment credits.

[Working paper](CHECKPOINT.md) · [Source comparisons and measured costs](EVIDENCE.md) · [Checkpoint traces](results/checkpoints.json) · [Sibling blocks](results/checkpoint-blocks.json) · [Implementer question](https://github.com/jiguanding/vault-claim-progress/issues/1)

## Same state, different payments

The [baseline](fixtures/Study.sol) inherits the OpenZeppelin [admin deposit](https://github.com/OpenZeppelin/openzeppelin-contracts/blob/b7be722c5d5f006966283276e445f049a172973e/contracts/token/ERC20/extensions/ERC7540AdminDeposit.sol) and [admin redemption](https://github.com/OpenZeppelin/openzeppelin-contracts/blob/b7be722c5d5f006966283276e445f049a172973e/contracts/token/ERC20/extensions/ERC7540AdminRedeem.sol) strategies through their test mock. The driver exposes fulfillment. It does not edit the upstream sources. Both strategies use request ID zero, so all requests for a controller in a flow share one position.

Start with 30 input units each for C and D, payable at 20 output units per 30. A common owner F funds both. O can claim for either controller. Each branch contains three transactions in a single local block.

| Step | Left | Right |
| --- | --- | --- |
| O claims to the same receiver R | 30 from C | 30 from D |
| F submits another request | 30 for C | 30 for D |
| The driver fulfills that request | 30 for C, paying 20 on claim | 30 for D, paying 20 on claim |
| Claimable at the end, C and D | 30 and 30 | 30 and 30 |
| Pending at the end, C and D | 0 and 0 | 0 and 0 |
| Increase in R's balance | 20 | 20 |
| May a second operator proceed if C must be untouched? | No | Yes |

On deposit the input is assets and the output is shares. On redemption those units reverse. The baseline allows a fresh 30-unit claim for C in both histories. Each settlement is valid. No signed transaction was replayed.

[The block driver](blocks.mjs) compares sibling blocks with the same parent, timestamp, base fee and gas use. Their transactions and receipt roots differ. Their state roots agree. This is ordinary convergence to the same state. Historical records remain distinct. [An experimental subclass](fixtures/Study.sol#L37-L51) also stores consumed input by controller and flow. With that one change, the two state roots differ. A reader checking C's previous total of zero before an ordinary claim now distinguishes the histories.

## Same epoch, different ordinary limits

A separate [queue experiment](lib/scenarios.mjs#L139) uses the [manual epoch mock](https://github.com/OpenZeppelin/openzeppelin-contracts/blob/b7be722c5d5f006966283276e445f049a172973e/contracts/mocks/token/ERC7540EpochMock.sol). C has 100 pending in A. C and D each have 10 in B. Fulfill B first at one for one.

| Observation | C | D |
| --- | ---: | ---: |
| Claimable at B | 10 | 10 |
| Ordinary input limit | 0 | 10 |
| Ordinary claim for 10 | Reverts | Succeeds |

After D claims, C still has 10 at B. Fulfill A. C's ordinary limit rises to 110. An ordinary claim for 30 leaves 70 at A and 10 at B. The next claim for 75 takes 70 and 5, with one settlement event. This holds for both flows in the pinned fixture.

The [documented queue rule](https://github.com/OpenZeppelin/openzeppelin-contracts/blob/b7be722c5d5f006966283276e445f049a172973e/docs/modules/ROOT/pages/erc7540.adoc#L343-L349) explains the result. A balance for one ID, the current limit on an ordinary call and the right to choose an ID are three different facts. [The separate selection proposal](https://github.com/ethereum/ERCs/pull/2456) addresses only the last one. The queue fixture does not implement that proposal.

## The same limit can come from a different epoch

[DefiAudit0x raised a question about access to B](https://github.com/OpenZeppelin/openzeppelin-contracts/issues/6447#issuecomment-8226238060) if A stays pending. The [follow-up experiment](lib/prefix.mjs) gives C an even earlier fulfilled epoch X. The queues now read X, A, B for C and just B for D. Both X and B pay one for one. A has 100 pending for C.

| Controller | Claimable at B | Ordinary input limit | Ordinary output limit | Ordinary claim for 10 spends | Left at B |
| --- | ---: | ---: | ---: | --- | ---: |
| C | 10 | 10 | 10 | X | 10 |
| D | 10 | 10 | 10 | B | 0 |

Both calls succeed. The claimable amount at B **and both maxima** match before the calls. Those three values still cannot tell an integrator which epoch will pay. Reading the queues shows why.

C now has A ahead of B. Advancing the manual epoch counter leaves C's limit at zero and a one-unit call reverts. Fulfilling A brings the limit to 110, which C then claims. The [deposit scan](https://github.com/OpenZeppelin/openzeppelin-contracts/blob/b7be722c5d5f006966283276e445f049a172973e/contracts/token/ERC20/extensions/ERC7540EpochDeposit.sol#L160-L182) and [redemption scan](https://github.com/OpenZeppelin/openzeppelin-contracts/blob/b7be722c5d5f006966283276e445f049a172973e/contracts/token/ERC20/extensions/ERC7540EpochRedeem.sol#L156-L178) stop at a pending epoch. The stopping rule is specific to this strategy.

The four EthereumJS runs cover deposit, mint, redeem and withdraw, each from a fresh setup. The [traces](results/ethereumjs.json) record the actual numeric IDs and queues in each flow's `sameLimits` entries. The tests use the pinned upstream mock, with no claim-by-ID extension. This example concerns the source of an ordinary debit. It supplies no evidence of demand for an additional progress getter.

## Can the caller use the existing getters?

**Yes, for a fixed pool of input.** If fulfillment only moves input from pending to claimable, the decrease in their sum measures claims. Another request can conceal a claim by restoring that sum. [Ten comparisons](test/balances.test.mjs) exercise a [reader with no stored counter](fixtures/BalanceReader.sol) in deposits and redemptions. The [derivation and limits](DESIGN.md#when-two-existing-reads-suffice) explain when this works.

## Reproduce

Use Git and Node.js 24. Run in a clean checkout of this repository. The compiler reads Solidity sources with `git show` from one pinned commit. It never runs the upstream build. If the commit is already present in a local clone, set `OZ_REPO` to its path and skip the first two commands.

```sh
git init -q oz
git -C oz fetch --depth=1 https://github.com/OpenZeppelin/openzeppelin-contracts.git b7be722c5d5f006966283276e445f049a172973e
npm ci --ignore-scripts --no-audit --no-fund
npm test
node report.mjs > /tmp/claim-progress-vm.json
diff -u results/ethereumjs.json /tmp/claim-progress-vm.json
node checkpoints.mjs > /tmp/claim-checkpoints.json
diff -u results/checkpoints.json /tmp/claim-checkpoints.json
node windows.mjs > /tmp/claim-windows.json
diff -u results/windows.json /tmp/claim-windows.json
```

For the sibling blocks, install Anvil 1.7.1 or point `ANVIL` at the binary. The driver starts a fresh loopback-only node with local development accounts and shuts it down. There is no RPC endpoint to configure.

```sh
node blocks.mjs > /tmp/claim-progress-blocks.json
diff -u results/anvil.json /tmp/claim-progress-blocks.json
node blocks.mjs --checkpoints > /tmp/claim-checkpoint-blocks.json
diff -u results/checkpoint-blocks.json /tmp/claim-checkpoint-blocks.json
```

The runs use solc-js 0.8.39, optimizer 200, Osaka. The pinned dependency produces a warning about the future keyword `at` in `DoubleEndedQueue.sol`. Changes in compiler inputs or node defaults may change hashes. Compare the equalities within each pair. EthereumJS executes messages directly and Anvil mines blocks, so their absolute roots are not comparable.

## Scope

Independent local research by Guanding Ji (Oovix Inc.). This is a reproducible example, with no claim of a defect, deployment, external reproduction or endorsement. Treat the unrestricted fixtures as test code only. No progress extension has been submitted for an ERC number. See [the open design question](DESIGN.md#when-would-this-be-worth-standardizing).

[Apache-2.0](LICENSE) · [Source and dependency notices](NOTICE)
