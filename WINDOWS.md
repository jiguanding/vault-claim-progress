# When should a claim instruction start?

**Two jobs for 15 each.** A controller has 30 shares ready to redeem for 20 assets. Two separately authorized jobs can each redeem 15. The first pays 10 assets, leaving 15 shares ready to redeem for the other 10. Should the second job proceed?

If both payments were intended, yes. If the instruction was conditional on *no other claim on this position*, the second job should pause. A vault can report the payment. Only the controller knows which condition to apply. If the jobs are interchangeable attempts at one task, a common completion record can already suffice.

[Discuss on Ethereum Magicians](https://ethereum-magicians.org/t/should-an-erc-7540-claim-job-stop-if-another-operator-has-already-claimed/31043) · [Compare the consumer implementations](fixtures/WindowJob.sol) · [Machine-readable results](results/windows.json)

## What the experiment changes

Every run uses a fresh aggregate position with request ID zero. The controller is the payee. An ordinary vault operator grant allows a job to claim. For the two explicit policies the controller also arms the job exactly once. The claim remains subject to ordinary authorization at execution.

| Activity before execution | Once per job | Check from deployment | Check from earlier read | Check from activation |
| --- | --- | --- | --- | --- |
| Another job claims 15 of 30 after activation | Pay 10 | Stop | Stop | Stop |
| Claim all and refill after activation | Pay 20 | Stop | Stop | Stop |
| Claim all and refill after deployment but before operator approval | Pay 20 | Stop | Stop | Pay 20 |
| Claim all and refill after the first read but before deployment | Pay 20 | Pay 20 | Stop | Pay 20 |
| Add another 30 after activation, without a claim | Pay 20 | Pay 20 | Pay 20 | Pay 20 |

The split row asks for 15. The other rows ask for 30. A stop means the job reverted with `Changed()`, paid nothing, left its completion flag unset and preserved the available amount. A successful job pays in shares on deposit and in assets on redemption. Inputs and outputs are raw fixture units.

- **Once per job.** The original [Job](fixtures/Checkpoint.sol) checks only its own completion flag.
- **Deployment.** The same contract in conditional mode reads the vault in its constructor.
- **Earlier read.** The controller passes the previously observed value to [WindowJob.armFrom](fixtures/WindowJob.sol). No new observation replaces it. Zero is valid. The test driver takes the first reading before deploying the job.
- **Activation.** The controller explicitly selects a new interval with `armNow()` after granting operator permission. The grant itself does not set the start. Activity before this call is outside the interval.

Every conditional job also has a one-use flag. A stopped job cannot silently move its starting point. Starting again requires a new instruction. A checkpoint match alone does not specify the amount available, the price, or which route will execute.

## Reproduce

Follow the [pinned setup](README.md#reproduce), then run from the repository root.

```sh
node --test test/windows.test.mjs
node windows.mjs > /tmp/claim-windows.json
diff -u results/windows.json /tmp/claim-windows.json
```

The [matrix](lib/windows.mjs) has five scenarios, four policies, two flows and two local implementations (80 runs). The [tests](test/windows.test.mjs) also check unsupported reads and the separation of operator approval, controller activation, revocation and execution in six additional cases. The reporter checks agreement between both implementations for each flow. The earlier Anvil histories cover the position accounting. This new matrix runs in EthereumJS.

These fixtures model the timing of an instruction. They do not sign messages, verify a user's off-chain intent, or represent independent deployments. The controller is responsible for binding the earlier value to the correct chain, vault, controller, flow and terms. The equality check cannot tell where a value came from. These jobs are test scaffolding with no fee, deadline or minimum-output policy.

## Questions for integrators

1. In the two-job example, are the payments independent or does the first invalidate the second? Would an existing gateway already know?
2. If a claim and refill happen while an instruction awaits activation, which observation should govern execution? How does your application convey this choice?
3. Can a second route settle the same position outside the job's records? An example where a receipt or a shared completion record is sufficient is as useful as one requiring a vault read.

The interface remains a working proposal. The examples show that the policies differ. They do not establish demand for a new standard.
