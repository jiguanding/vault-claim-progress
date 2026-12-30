// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import { allocate, flows, prepare } from '../lib/scenarios.mjs'
import { variants, selector, controls, relay, composite, rounding } from '../lib/checkpoint.mjs'
import assert from 'node:assert/strict'
import { C, F, P, O } from '../lib/vm.mjs'

for (const f of flows) {
  const run = (title, fn) => test(f.label + ' / ' + title, async () => { await fn() })
  run('baseline one-use job tolerates separate payments and rejects a second relay',
    () => relay('Aggregate', f, 'self', false))
  run('input total misses the last output unit', () => rounding('Measured', f, true))
  for (const name of variants) {
    run(name + ' / discovery, scopes, zero, partial, full and refused claims', () => controls(name, f))
    run(name + ' / payment and request in one call, rollback then commit', () => composite(name, f))
    run(name + ' / a claim with zero input and positive output', () => rounding(name, f, true))
    run(name + ' / a claim with positive input and zero output', () => rounding(name, f, false))
    for (const path of ['self', 'peer', 'fundOnly']) {
      run(name + ' / guarded relay / ' + path, () => relay(name, f, path, true))
    }
  }
}

for (const f of flows) {
  test(f.label + ' / unextended vault does not advertise the checkpoint', async () => {
    const w = await prepare('Aggregate', f)
    assert.equal(await w.v.read('supportsInterface', [selector]), false)
    await assert.rejects(w.deploy('Job', [w.v.at, C, f.dep, 30, 1]), /deployment failed/)
  })
  for (const name of variants) {
    test(f.label + ' / ' + name + ' / failed ordinary claim leaves the same job usable after fulfillment', async () => {
      const w = await prepare(name, f)
      const v = w.v
      await v.send(f.open, [30, C, F], F)
      const job = await w.deploy('Job', [v.at, C, f.dep, 30, 1])
      await v.send('setOperator', [job.at, true], C)
      const before = await job.read('saved')
      const fail = await job.call('execute', [], O)
      assert.equal(fail.ok, false)
      assert.equal(v.iface.parseError(fail.result).name,
        f.dep ? 'ERC4626ExceededMaxDeposit' : 'ERC4626ExceededMaxRedeem')
      assert.deepEqual(fail.logs, [])
      assert.equal(await job.read('done'), false)
      await v.send('release', [f.dep, C, 30, 20], F)
      assert.equal(await v.read('claimCheckpoint', [C, f.dep]), before)
      assert.equal((await job.send('execute', [], P)).value, 20n)
      assert.equal(await job.read('done'), true)
      assert.notEqual(await v.read('claimCheckpoint', [C, f.dep]), before)
    })
  }
}

for (const f of flows) {
  for (const name of variants) {
    test(f.label + ' / ' + name + ' / two claims within one transaction have distinct checkpoints', async () => {
      const w = await prepare(name, f)
      const probe = await w.deploy('SameBlock')
      await w.v.send('setOperator', [probe.at, true], C)
      await allocate(w, f, C)
      const before = await w.v.read('claimCheckpoint', [C, f.dep])
      const { value } = await probe.send('split', [w.v.at, f.dep], C)
      assert.equal(value[0], before)
      assert.equal(value[2], await w.v.read('claimCheckpoint', [C, f.dep]))
      assert.equal(new Set(value).size, 3)
      assert.equal(await w.v.read(f.ready, [0, C]), 0n)
    })
  }
}
