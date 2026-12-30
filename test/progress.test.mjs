// SPDX-License-Identifier: Apache-2.0
import test from 'node:test'
import assert from 'node:assert/strict'
import { C, D, F, O, P, R } from '../lib/vm.mjs'
import { prefix } from '../lib/prefix.mjs'
import { allocate, compare, flows, guarded, history, prepare, queue, snapshot } from '../lib/scenarios.mjs'

for (const f of flows) {
  const name = (s) => f.label + ' / ' + s

  test(name('two controllers, equal end state, distinct settlement logs'), async () => {
    const out = await compare(f)
    assert.deepEqual(out.nextOutput, [20n, 20n])
  })

  test(name('a reader admits only the unchanged controller'), async () => {
    assert.deepEqual(await guarded(f), [
      { priorInput: 30n, outcome: 'changed' }, { priorInput: 0n, outcome: 'settled' },
    ])
  })

  test(name('per-epoch balance and ordinary limit move independently'), async () => {
    const trace = await queue(f)
    assert.equal(trace.blocked[1], trace.peer[0])
    assert.notEqual(trace.blocked[2], trace.peer[1])
    assert.equal(trace.after30[1], 10n)
    assert.equal(trace.after75[1], 5n)
  })

  for (const exactOutput of [false, true]) {
    const method = exactOutput ? f.inverse : f.take
    test(name(method + ' / equal limits and equal claims can debit different epochs'), async () => {
      const { before, after } = await prefix(f, exactOutput)
      assert.equal(before.C.b, before.D.b)
      assert.equal(before.C.maxInput, before.D.maxInput)
      assert.equal(before.C.maxOutput, before.D.maxOutput)
      assert.deepEqual([after.C.b, after.D.b], [10n, 0n])
    })
  }

  test(name('claim and refill alone differ from an untouched position'), async () => {
    const { w, start, end } = await history('Aggregate', f, C)
    assert.notEqual(start, end)
    assert.equal(await (f.dep ? w.v : w.asset).read('balanceOf', [R]), 20n)
  })

  test(name('a second allocation alone does not consume an input'), async () => {
    const w = await prepare('Measured', f)
    const { v, reader } = w
    await allocate(w, f, C)
    await allocate(w, f, C, 30, 40)
    assert.equal(await v.read(f.ready, [0, C]), 60n)
    assert.equal(await v.read('consumed', [f.dep, C]), 0n)
    // The payout rate has changed even though no consumption has occurred.
    const t = await reader.send('take', [v.at, f.dep, 0, R, 30], C)
    assert.equal(t.value, 30n)
    assert.equal(await v.read('consumed', [f.dep, C]), 30n)
    assert.equal(await v.read(f.ready, [0, C]), 30n)
  })

  test(name('mint or withdraw counts rounded input, not the requested output'), async () => {
    const w = await prepare('Measured', f)
    const { v, reader } = w
    await allocate(w, f, C)
    const t = await v.send(f.inverse, [3, R, C], O)
    assert.equal(t.value, 5n) // ceil(3 * 30 / 20)
    assert.equal(await v.read('consumed', [f.dep, C]), 5n)
    assert.equal(await v.read('consumed', [f.dep, D]), 0n)
    assert.equal(await v.read('consumed', [!f.dep, C]), 0n)
    const old = await reader.call('take', [v.at, f.dep, 0, R, 25], C)
    assert.equal(old.result, reader.iface.encodeErrorResult('Changed', [0, 5]))
    const rest = await reader.send('take', [v.at, f.dep, 5, R, 25], C)
    assert.equal(rest.value, 17n)
    assert.equal(await v.read('consumed', [f.dep, C]), 30n)
  })

  test(name('zero input and rejected attempts do not advance the observation'), async () => {
    const w = await prepare('Measured', f)
    const { v } = w
    await allocate(w, f, C)
    const before = await snapshot(w)
    assert.equal((await v.send(f.take, [0, R, C], O)).value, 0n)
    assert.equal((await v.call(f.take, [31, R, C], P)).ok, false)
    assert.equal((await v.call(f.take, [30, R, C], D)).ok, false)
    assert.equal(await v.read('consumed', [f.dep, C]), 0n)
    assert.deepEqual(before, await snapshot(w))
  })

  test(name('enclosing rollback restores progress, proceeds and availability'), async () => {
    const w = await prepare('Measured', f)
    const { v, reader } = w
    await allocate(w, f, C)
    const before = await snapshot(w)
    const args = [v.at, f.dep, 0, R, 30]
    const undo = await reader.call('takeThenRevert', args, C)
    assert.equal(undo.result, reader.iface.encodeErrorResult('Undo', []))
    assert.deepEqual(undo.logs, [])
    assert.equal(await v.read('consumed', [f.dep, C]), 0n)
    assert.deepEqual(await snapshot(w), before)
    assert.equal((await reader.send('take', args, C)).value, 20n)
  })

  test(name('operator changes alone cannot substitute for consumption'), async () => {
    const w = await prepare('Measured', f)
    await allocate(w, f, C)
    await w.v.send('setOperator', [O, false], C)
    assert.equal((await w.v.call(f.take, [30, R, C], O)).ok, false)
    assert.equal(await w.v.read('consumed', [f.dep, C]), 0n)
    assert.equal((await w.v.send(f.take, [30, R, C], P)).value, 20n)
    assert.equal(await w.v.read('consumed', [f.dep, C]), 30n)
  })

  test(name('two legitimate claims and one full claim produce the same consumed amount'), async () => {
    const w = await prepare('Measured', f)
    for (const who of [C, D]) await allocate(w, f, who)
    for (const operator of [O, P]) await w.v.send(f.take, [15, R, C], operator)
    await w.v.send(f.take, [30, R, D], F)
    for (const who of [C, D]) {
      assert.equal(await w.v.read('consumed', [f.dep, who]), 30n)
      assert.equal(await w.v.read(f.ready, [0, who]), 0n)
    }
  })
}
