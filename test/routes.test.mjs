// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { C, D, O, P, R } from '../lib/vm.mjs'
import { allocate, flows, prepare, settlement, snapshot } from '../lib/scenarios.mjs'

async function connect(w, controller = C) {
  const router = await w.deploy('ClaimRouter', [w.v.at])
  await w.v.send('setOperator', [router.at, true], controller)
  return router
}

async function refused(router, args, code) {
  const tx = await router.call('execute', args, P)
  assert.equal(tx.ok, false)
  assert.equal(tx.result, router.iface.encodeErrorResult(code, []))
  assert.deepEqual(tx.logs, [])
}

// The same router and instruction are already in place before either history.
// The receipt is available to the observer only, never supplied to the router.
async function handoff(f, who) {
  const w = await prepare('Aggregate', f)
  const { v } = w
  for (const controller of [C, D]) await allocate(w, f, controller)
  const router = await connect(w)
  await router.send('schedule', [f.dep, 1, 30], C)
  const start = await w.root()
  const tx = await v.send(f.take, [30, R, who], O)
  const log = settlement(v, tx, f.event)
  const paidFrom = log[f.dep ? 0 : 2]
  assert.equal(paidFrom, who)
  await allocate(w, f, who)
  const tip = await w.root()
  assert.equal(await v.read(f.ready, [0, C]), 30n)
  assert.equal(await v.read(f.limit, [C]), 30n)
  const next = await router.send('execute', [C, f.dep, 1], P)
  assert.equal(next.value, 20n)
  assert.equal(await v.read(f.ready, [0, C]), 0n)
  return { start, tip, paidFrom, after: await w.root() }
}

for (const f of flows) {
  const label = f.label + ' / router / '
  const job = [C, f.dep, 1]

  for (const mode of ['independent', 'fallback', 'separate routers']) {
    test(label + mode, async () => {
      const w = await prepare('Aggregate', f)
      const { v } = w
      await allocate(w, f, C)
      // Both callers are only relayers in these cases.
      for (const caller of [O, P]) await v.send('setOperator', [caller, false], C)
      const first = await connect(w)
      const second = mode === 'separate routers' ? await connect(w) : first
      const id = mode === 'independent' ? 2 : 1
      await first.send('schedule', [f.dep, 1, 15], C)
      if (mode !== 'fallback') await second.send('schedule', [f.dep, id, 15], C)
      const token = f.dep ? v : w.asset
      const balance = () => token.read('balanceOf', [C])
      const before = await balance()
      assert.equal((await first.send('execute', job, O)).value, 10n)
      assert.equal(await balance() - before, 10n)
      assert.equal(await v.read(f.limit, [C]), 15n)
      if (mode === 'fallback') {
        await refused(second, job, 'Completed')
        assert.equal(await balance() - before, 10n)
        assert.equal(await v.read(f.ready, [0, C]), 15n)
      } else {
        assert.equal((await second.send('execute', [C, f.dep, id], P)).value, 10n)
        assert.equal(await balance() - before, 20n)
        assert.equal(await v.read(f.ready, [0, C]), 0n)
      }
    })
  }

  test(label + 'same number for another controller or side is independent', async () => {
    const w = await prepare('Aggregate', f)
    const router = await connect(w)
    await w.v.send('setOperator', [router.at, true], D)
    for (const controller of [C, D]) {
      await allocate(w, f, controller)
      await router.send('schedule', [f.dep, 1, 30], controller)
    }
    await router.send('schedule', [!f.dep, 1, 30], C)
    for (const controller of [C, D]) {
      assert.equal((await router.send('execute', [controller, f.dep, 1], P)).value, 20n)
    }
    await refused(router, [C, !f.dep, 1], 'InsufficientLimit')
    await refused(router, job, 'Completed')
    assert.equal((await router.call('schedule', [f.dep, 1, 15], C)).ok, false)
  })

  test(label + 'failed limit check and failed settlement both permit retry', async () => {
    const w = await prepare('Aggregate', f)
    const router = await connect(w)
    await refused(router, job, 'InvalidInstruction')
    await router.send('schedule', [f.dep, 1, 30], C)
    await refused(router, job, 'InsufficientLimit')
    await allocate(w, f, C)
    await w.v.send('setOperator', [router.at, false], C)
    const before = await snapshot(w)
    const failed = await router.call('execute', job, O)
    assert.equal(failed.ok, false)
    assert.deepEqual(failed.logs, [])
    assert.deepEqual(await snapshot(w), before)
    await w.v.send('setOperator', [router.at, true], C)
    assert.equal((await router.send('execute', job, P)).value, 20n)
    await refused(router, job, 'Completed')
  })

  test(label + 'a receipt distinguishes handoffs with identical router and vault state', async () => {
    const a = await handoff(f, C)
    const b = await handoff(f, D)
    assert.equal(a.start, b.start)
    assert.equal(a.tip, b.tip)
    assert.equal(a.after, b.after)
    assert.equal(a.paidFrom, C)
    assert.equal(b.paidFrom, D)
  })
}
