// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { C, D, F, O, R } from './vm.mjs'
import { prepare, settlement } from './scenarios.mjs'

// Both controllers have 10 in B and can claim 10 now. Which epoch pays?
export async function prefix(f, exactOutput) {
  const { v } = await prepare('Queue', f)
  const method = exactOutput ? f.inverse : f.take
  const ids = (c) => v.read(f.dep ? 'depositEpochs' : 'redeemEpochs', [c, 0, (1n << 64n) - 1n])
  async function close(n, controllers) {
    const { value: id } = await v.send(f.open, [n, controllers[0], F], F)
    for (const c of controllers.slice(1)) assert.equal((await v.send(f.open, [n, c, F], F)).value, id)
    await v.send('bumpEpoch', [], F)
    return id
  }
  const x = await close(10, [C])
  const a = await close(100, [C])
  const b = await close(10, [C, D])
  const view = async (c) => ({
    queue: [...await ids(c)],
    x: await v.read(f.ready, [x, c]),
    aPending: await v.read(f.wait, [a, c]),
    aReady: await v.read(f.ready, [a, c]),
    b: await v.read(f.ready, [b, c]),
    maxInput: await v.read(f.limit, [c]),
    maxOutput: await v.read(f.dep ? 'maxMint' : 'maxWithdraw', [c]),
  })
  await v.send('release', [f.dep, x, 10], F)
  await v.send('release', [f.dep, b, 20], F)
  const before = { C: await view(C), D: await view(D) }
  assert.deepEqual(before.C.queue, [x, a, b])
  assert.deepEqual(before.D.queue, [b])
  for (const row of [before.C, before.D]) {
    assert.deepEqual([row.b, row.maxInput, row.maxOutput], [10n, 10n, 10n])
  }

  const records = []
  for (const c of [C, D]) {
    const tx = await v.send(method, [10, R, c], O)
    assert.equal(tx.value, 10n)
    const log = settlement(v, tx, f.event)
    assert.deepEqual(log, f.dep ? [c, R, 10n, 10n] : [O, R, c, 10n, 10n])
    records.push(log)
    if (c === C) assert.deepEqual(await view(D), before.D)
  }
  const after = { C: await view(C), D: await view(D) }
  assert.deepEqual(after.C, {
    queue: [a, b], x: 0n, aPending: 100n, aReady: 0n, b: 10n, maxInput: 0n, maxOutput: 0n,
  })
  assert.deepEqual(after.D, {
    queue: [], x: 0n, aPending: 0n, aReady: 0n, b: 0n, maxInput: 0n, maxOutput: 0n,
  })

  // A new epoch number does not fulfill A. Use a positive one-unit call as a control.
  await v.send('bumpEpoch', [], F)
  assert.deepEqual(await view(C), after.C)
  const attempt = await v.call(method, [1, R, C], O)
  assert.equal(attempt.ok, false)
  assert.deepEqual(attempt.logs, [])
  assert.deepEqual(await view(C), after.C)
  await v.send('release', [f.dep, a, 100], F)
  const released = await view(C)
  assert.deepEqual(released, {
    queue: [a, b], x: 0n, aPending: 0n, aReady: 100n, b: 10n, maxInput: 110n, maxOutput: 110n,
  })
  assert.equal((await v.send(method, [110, R, C], O)).value, 110n)
  assert.deepEqual(await view(C), after.D)
  return { method, ids: { x, a, b }, before, records, after, afterReleasingA: released }
}
