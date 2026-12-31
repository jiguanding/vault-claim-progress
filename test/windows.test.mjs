// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { C, O, P } from '../lib/vm.mjs'
import { allocate, flows, prepare } from '../lib/scenarios.mjs'
import { variants } from '../lib/checkpoint.mjs'
import { cases, policies, checkWindow } from '../lib/windows.mjs'

async function expectError(job, fn, args, from, code) {
  const r = await job.call(fn, args, from)
  assert.equal(r.ok, false)
  assert.equal(r.result, job.iface.encodeErrorResult(code, []))
  assert.deepEqual(r.logs, [])
}

for (const f of flows) {
  test(f.label + ' / unsupported read stops the conditional job', async () => {
    const w = await prepare('Aggregate', f)
    await allocate(w, f, C)
    const job = await w.deploy('WindowJob', [w.v.at, C, f.dep, 30])
    await w.v.send('setOperator', [job.at, true], C)
    await expectError(job, 'armNow', [], C, 'Unsupported')
    await job.send('armFrom', ['0x' + '00'.repeat(32)], C)
    await expectError(job, 'execute', [], P, 'Unsupported')
    assert.equal(await job.read('done'), false)
    assert.equal(await w.v.read(f.ready, [0, C]), 30n)
  })

  for (const name of variants) {
    const label = f.label + ' / ' + name + ' / '
    for (const scenario of Object.keys(cases)) {
      for (const policy of policies) {
        test(label + scenario + ' / ' + policy, async () => {
          await checkWindow(name, f, scenario, policy)
        })
      }
    }
    test(label + 'one explicit start, separate operator grant and single settlement', async () => {
      const w = await prepare(name, f)
      await allocate(w, f, C)
      const job = await w.deploy('WindowJob', [w.v.at, C, f.dep, 30])
      await expectError(job, 'armNow', [], C, 'NotOperator')
      await w.v.send('setOperator', [job.at, true], C)
      await expectError(job, 'execute', [], O, 'Inactive')
      await expectError(job, 'armNow', [], O, 'NotController')
      await job.send('armNow', [], C)
      const saved = await job.read('saved')
      assert.equal(saved, '0x' + '00'.repeat(32))
      await expectError(job, 'armFrom', [saved], C, 'AlreadyArmed')
      await w.v.send('setOperator', [job.at, false], C)
      const refused = await job.call('execute', [], O)
      assert.equal(refused.ok, false)
      assert.deepEqual(refused.logs, [])
      assert.equal(await job.read('done'), false)
      assert.equal(await w.v.read('claimCheckpoint', [C, f.dep]), saved)
      await w.v.send('setOperator', [job.at, true], C)
      assert.equal((await job.send('execute', [], P)).value, 20n)
      await expectError(job, 'armNow', [], C, 'AlreadyArmed')
      await expectError(job, 'execute', [], O, 'Inactive')
    })
  }
}
