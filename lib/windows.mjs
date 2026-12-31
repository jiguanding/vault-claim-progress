// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { C, O, P } from './vm.mjs'
import { prepare, allocate } from './scenarios.mjs'

export const policies = ['once', 'deployment', 'earlier', 'activation']
// Expected outputs in policy order. null means Changed, not a zero payment.
export const cases = {
  split: [10, null, null, null],
  refill: [20, null, null, null],
  beforeApproval: [20, null, null, 20],
  beforeDeployment: [20, 20, null, 20],
  fundOnly: [20, 20, 20, 20],
}

export async function checkWindow(strategy, f, scenario, policy) {
  const w = await prepare(strategy, f)
  const { v } = w
  await allocate(w, f, C)
  const get = () => v.read('claimCheckpoint', [C, f.dep])
  const initial = await get()
  const units = scenario === 'split' ? 15 : 30
  const args = [v.at, C, f.dep, units]
  async function payAndRefill() {
    const pay = await v.send(f.inverse, [20, C, C], O)
    assert.equal(pay.value, 30n)
    await allocate(w, f, C)
    assert.notEqual(await get(), initial)
  }
  if (scenario === 'beforeDeployment') await payAndRefill()
  const job = ['deployment', 'once'].includes(policy)
    ? await w.deploy('Job', [...args, policy === 'deployment' ? 1 : 0])
    : await w.deploy('WindowJob', args)
  if (scenario === 'beforeApproval') await payAndRefill()
  await v.send('setOperator', [job.at, true], C)
  const activation = await get()
  if (policy === 'earlier') await job.send('armFrom', [initial], C)
  if (policy === 'activation') await job.send('armNow', [], C)
  if (policy === 'earlier' || policy === 'activation') {
    assert.equal(await job.read('saved'), policy === 'earlier' ? initial : activation)
  }
  if (scenario === 'split') {
    const other = await w.deploy('Job', [...args, 0])
    assert.notEqual(other.at, job.at)
    await v.send('setOperator', [other.at, true], C)
    assert.equal((await other.send('execute', [], O)).value, 10n)
  } else if (scenario === 'refill') await payAndRefill()
  else if (scenario === 'fundOnly') await allocate(w, f, C)

  const ready = () => v.read(f.ready, [0, C])
  const amount = await ready()
  assert.equal(amount, scenario === 'split' ? 15n : scenario === 'fundOnly' ? 60n : 30n)
  const now = await get()
  const balance = () => (f.dep ? v : w.asset).read('balanceOf', [C])
  const before = await balance()
  const result = await job.call('execute', [], P)
  const expected = cases[scenario][policies.indexOf(policy)]
  const stop = expected === null
  assert.equal(result.ok, !stop)
  if (stop) {
    assert.equal(result.result, job.iface.encodeErrorResult('Changed', []))
    assert.equal(await get(), now)
    assert.deepEqual(result.logs, [])
  } else {
    assert.equal(result.value, BigInt(expected))
    assert.notEqual(await get(), now)
  }
  assert.equal(await job.read('done'), !stop)
  assert.equal(await balance() - before, BigInt(expected ?? 0))
  assert.equal(await ready(), amount - BigInt(stop ? 0 : units))
  return { units, available: Number(amount), changedSinceFirstRead: now !== initial,
    changedSinceActivation: now !== activation, action: stop ? 'stop' : 'pay', output: expected }
}
