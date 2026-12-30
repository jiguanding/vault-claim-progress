// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { C, D, F, O, R } from '../lib/vm.mjs'
import { allocate, flows, history, prepare, snapshot } from '../lib/scenarios.mjs'

async function observe(w, f) {
  const { v } = w
  const reader = await w.deploy('BalanceReader')
  await v.send('setOperator', [reader.at, true], C)
  const left = (id) => reader.read('remaining', [v.at, f.dep, id, C])
  const take = (id, expected, n) => reader.send('take', [v.at, f.dep, id, expected, R, n], C)
  async function reject(id, expected, n, error, values) {
    const before = await snapshot(w)
    const failed = await reader.call('take', [v.at, f.dep, id, expected, R, n], C)
    assert.equal(failed.ok, false)
    assert.equal(failed.result, reader.iface.encodeErrorResult(error, values))
    assert.deepEqual(failed.logs, [])
    assert.deepEqual(await snapshot(w), before)
  }
  return { left, take, reject }
}

for (const f of flows) {
  const name = (s) => f.label + ' / remaining / ' + s

  test(name('the same claimable amount returns after partial fulfillment, but the sum falls'), async () => {
    const w = await prepare('Aggregate', f)
    const { left, take, reject } = await observe(w, f)
    const { v } = w
    const row = async () => [await v.read(f.wait, [0, C]), await v.read(f.ready, [0, C]), await left(0)]
    await v.send(f.open, [60, C, F], F)
    assert.deepEqual(await row(), [60n, 0n, 60n])
    await v.send('release', [f.dep, C, 30, 20], F)
    assert.deepEqual(await row(), [30n, 30n, 60n])
    assert.equal((await take(0, 60, 30)).value, 20n)
    assert.deepEqual(await row(), [30n, 0n, 30n])
    await v.send('release', [f.dep, C, 30, 20], F)
    assert.deepEqual(await row(), [0n, 30n, 30n])
    await reject(0, 60, 30, 'Changed', [60, 30])
    assert.equal((await take(0, 30, 30)).value, 20n)
    assert.equal(await left(0), 0n)
  })

  test(name('a new pending request changes the sum without any claim'), async () => {
    const w = await prepare('Measured', f)
    const { left, reject } = await observe(w, f)
    await allocate(w, f, C)
    assert.equal(await left(0), 30n)
    await w.v.send(f.open, [30, C, F], F)
    assert.equal(await w.v.read(f.ready, [0, C]), 30n)
    assert.equal(await w.v.read('consumed', [f.dep, C]), 0n)
    await reject(0, 30, 30, 'Changed', [30, 60])
    assert.equal(await left(0), 60n)
  })

  test(name('the same reader admits both histories after a refill'), async () => {
    const results = []
    for (const who of [C, D]) {
      const { w, log } = await history('Aggregate', f, who)
      assert.equal(log[f.dep ? 0 : 2], who)
      const { left, take } = await observe(w, f)
      assert.equal(await left(0), 30n)
      results.push((await take(0, 30, 30)).value)
      assert.equal(await left(0), 0n)
    }
    assert.deepEqual(results, [20n, 20n])
  })

  test(name('a closed epoch can reject the wrong debit but cannot jump the queue'), async () => {
    const w = await prepare('Queue', f)
    const { left, take, reject } = await observe(w, f)
    const { v } = w
    async function close(n) {
      const { value: id } = await v.send(f.open, [n, C, F], F)
      await v.send('bumpEpoch', [], F)
      return id
    }
    const a = await close(100)
    const b = await close(10)
    assert.ok(a > 0n && b !== a)
    const balances = async () => [await left(a), await left(b)]
    assert.deepEqual(await balances(), [100n, 10n])
    await v.send('release', [f.dep, b, 10], F)
    assert.deepEqual(await balances(), [100n, 10n])
    await v.send('release', [f.dep, a, 100], F)
    assert.deepEqual(await balances(), [100n, 10n])
    await v.send(f.take, [30, R, C], O)
    assert.deepEqual(await balances(), [70n, 10n])
    await reject(b, 10, 10, 'UnexpectedRemainder', [0, 10])
    assert.deepEqual(await balances(), [70n, 10n])
    await v.send(f.take, [75, R, C], O)
    assert.deepEqual(await balances(), [0n, 5n])
    await reject(b, 10, 5, 'Changed', [10, 5])
    assert.equal((await take(b, 5, 5)).value, 5n)
    assert.deepEqual(await balances(), [0n, 0n])
  })

  test(name('the closed-interval decrease includes input rounding on exact output'), async () => {
    const w = await prepare('Measured', f)
    const { left } = await observe(w, f)
    await allocate(w, f, C)
    const before = await left(0)
    const t = await w.v.send(f.inverse, [3, R, C], O)
    assert.equal(t.value, 5n)
    assert.equal(before - await left(0), 5n)
    assert.equal(await w.v.read('consumed', [f.dep, C]), 5n)
  })
}
