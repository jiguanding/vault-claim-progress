// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { C, D, O, P, F, R } from './vm.mjs'
import { allocate, prepare, snapshot, settlement } from './scenarios.mjs'

export const variants = ['Serial', 'Inferred']
export const selector = '0x7092051e'
const token = (v, f, c = C) => v.read('claimCheckpoint', [c, f.dep])
const maxOut = f => f.dep ? 'maxMint' : 'maxWithdraw'
const payout = (w, f) => (f.dep ? w.v : w.asset).read('balanceOf', [C])

async function approveJob(w, f, guarded) {
  const job = await w.deploy('Job', [w.v.at, C, f.dep, 30, guarded ? 1 : 0])
  await w.v.send('setOperator', [job.at, true], C)
  return job
}

async function reject(w, job, error) {
  const before = await snapshot(w)
  const t = await job.call('execute', [], P)
  assert.equal(t.ok, false)
  assert.equal(t.result, job.iface.encodeErrorResult(error, []))
  assert.deepEqual(t.logs, [])
  assert.deepEqual(await snapshot(w), before)
  assert.equal(await job.read('done'), error === 'AlreadyDone')
}

// An unrelated payment to the same controller, a payment to a peer, or a
// fresh credit only. Try the very same job from two distinct relayers.
export async function relay(name, f, path, guarded) {
  const w = await prepare(name, f)
  const { v } = w
  for (const c of [C, D]) await allocate(w, f, c)
  const job = await approveJob(w, f, guarded)
  const before = guarded && await token(v, f)
  if (path !== 'fundOnly') {
    const c = path === 'self' ? C : D
    const max = await v.read(maxOut(f), [c])
    assert.equal(max, 20n)
    assert.equal((await v.send(f.inverse, [max, c, c], O)).value, 30n)
    await allocate(w, f, c)
  } else {
    await allocate(w, f, C)
  }
  const left = await v.read(f.ready, [0, C])
  assert.equal(left, path === 'fundOnly' ? 60n : 30n)
  if (guarded) assert.equal(before !== await token(v, f), path === 'self')
  if (guarded && path === 'self') {
    await reject(w, job, 'Changed')
    return { left, first: 'Changed', done: false }
  }
  const balance = await payout(w, f)
  const paid = await job.send('execute', [], P)
  assert.equal(paid.value, 20n)
  assert.equal(await payout(w, f), balance + 20n)
  // Even after replacing the credit, a different relayer cannot repeat this job.
  await allocate(w, f, C)
  const second = await job.call('execute', [], O)
  assert.deepEqual(second.logs, [])
  assert.equal(second.ok, false)
  assert.equal(second.result, job.iface.encodeErrorResult('AlreadyDone', []))
  assert.equal(await job.read('done'), true)
  assert.equal(await payout(w, f), balance + 20n)
  return { left, first: 'paid', second: 'AlreadyDone', done: true }
}

export async function composite(name, f) {
  const w = await prepare(name, f)
  const { v, asset } = w
  await allocate(w, f, C)
  if (f.dep) {
    await asset.send('issue', [30], C)
    await asset.send('approve', [v.at, 31], C)
  } else {
    await v.send('transfer', [C, 30], F)
  }
  const job = await approveJob(w, f, true)
  const initial = await token(v, f)
  const old = await snapshot(w)
  const bad = await v.call('collectAndRequest', [f.dep, 31], C)
  assert.equal(bad.ok, false)
  assert.deepEqual(bad.logs, [])
  assert.deepEqual(await snapshot(w), old)
  assert.equal(await token(v, f), initial)
  const receipt = await v.send('collectAndRequest', [f.dep, 30], C)
  const log = settlement(v, receipt, f.event)
  assert.deepEqual(log, f.dep ? [C, C, 30n, 20n] : [C, C, C, 20n, 30n])
  assert.equal(await v.read(f.wait, [0, C]), 30n)
  const changed = await token(v, f)
  assert.notEqual(changed, initial)
  await v.send('release', [f.dep, C, 30, 20], F)
  assert.equal(await token(v, f), changed)
  assert.equal(await v.read(f.ready, [0, C]), 30n)
  await reject(w, job, 'Changed')
  return { revertedPair: 'unchanged', paidAndReopened: 'changed', afterRefill: 'Changed' }
}

// Check each side of the rounding boundary against actual balance changes.
export async function rounding(name, f, inverse) {
  const w = await prepare(name, f)
  const { v } = w
  const read = name === 'Measured' ? () => v.read('consumed', [f.dep, C]) : () => token(v, f)
  const values = [await read()]
  await allocate(w, f, C, inverse ? 1 : 2, inverse ? 2 : 1)
  assert.equal(await read(), values[0])
  const rows = []
  for (let i = 0; i < 2; i++) {
    const left = await v.read(f.ready, [0, C])
    const balance = await payout(w, f)
    const t = await v.send(inverse ? f.inverse : f.take, [1, C, C], O)
    const input = left - await v.read(f.ready, [0, C])
    const output = await payout(w, f) - balance
    assert.deepEqual([input, output], inverse ? [1n - BigInt(i), 1n] : [1n, BigInt(i)])
    assert.equal(t.value, inverse ? input : output)
    values.push(await read())
    const changed = values.at(-1) !== values.at(-2)
    assert.equal(changed, name !== 'Measured' || input !== 0n)
    rows.push({ input, output, changed })
  }
  if (name !== 'Measured') assert.equal(new Set(values).size, 3)
  return rows
}

export async function costs(name, f) {
  const w = await prepare(name, f)
  const { v } = w
  const rows = []
  for (let i = 0; i < 2; i++) {
    const req = await v.send(f.open, [30, C, F], F)
    const ready = await v.send('release', [f.dep, C, 30, 20], F)
    const lookup = name === 'Aggregate' ? null : (await v.send('claimCheckpoint', [C, f.dep])).gas
    const claim = await v.send(f.take, [30, R, C], O)
    assert.equal(claim.value, 20n)
    rows.push({ request: req.gas, fulfill: ready.gas, read: lookup, claim: claim.gas })
  }
  return rows
}

export async function controls(name, f) {
  const { v } = await prepare(name, f)
  assert.equal(v.iface.getFunction('claimCheckpoint').selector, selector)
  assert.equal(await v.read('supportsInterface', [selector]), true)
  assert.equal(await v.read('supportsInterface', ['0xffffffff']), false)
  const opposite = { dep: !f.dep }
  const set = async () => [await token(v, f), await token(v, opposite), await token(v, f, D)]
  const start = await set()
  await v.send(f.open, [30, C, F], F)
  await v.send('release', [f.dep, C, 30, 20], F)
  await v.send('setOperator', [P, false], C)
  for (const [n, who] of [[31, O], [1, P]]) {
    const fail = await v.call(f.take, [n, R, C], who)
    assert.equal(fail.ok, false)
    assert.deepEqual(fail.logs, [])
  }
  await v.send(f.take, [0, R, C], O)
  assert.deepEqual(await set(), start)
  assert.equal((await v.send(f.inverse, [3, R, C], O)).value, 5n)
  const next = await set()
  assert.notEqual(next[0], start[0])
  assert.deepEqual(next.slice(1), start.slice(1))
  assert.equal((await v.send(f.take, [25, R, C], C)).value, 17n)
  const last = await set()
  assert.equal(new Set([start[0], next[0], last[0]]).size, 3)
  assert.deepEqual(last.slice(1), start.slice(1))
  return [start[0], next[0], last[0]]
}
