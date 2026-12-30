// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { world, C, R, O, D, F, P } from './vm.mjs'

export const deposit = 'deposit(uint256,address,address)'
export const mint = 'mint(uint256,address,address)'
export const flows = [
  { label: 'deposit', dep: true, take: deposit, inverse: mint, open: 'requestDeposit',
    ready: 'claimableDepositRequest', wait: 'pendingDepositRequest', limit: 'maxDeposit', event: 'Deposit' },
  { label: 'redeem', dep: false, take: 'redeem', inverse: 'withdraw', open: 'requestRedeem',
    ready: 'claimableRedeemRequest', wait: 'pendingRedeemRequest', limit: 'maxRedeem', event: 'Withdraw' },
]

export async function prepare(name, flow) {
  const w = await world(name)
  const { v, asset, reader } = w
  await asset.send('issue', [360], F)
  await asset.send('approve', [v.at, 360], F)
  if (!flow.dep) {
    // Make shares for the common funder before opening either controller's requests.
    const { value: id } = await v.send('requestDeposit', [180, F, F], F)
    if (name === 'Queue') {
      await v.send('bumpEpoch', [], F)
      await v.send('release', [true, id, 180], F)
    } else {
      await v.send('release', [true, F, 180, 180], F)
    }
    assert.equal((await v.send(deposit, [180, F, F], F)).value, 180n)
  }
  for (const who of [C, D]) {
    for (const operator of [O, P, reader.at, F]) await v.send('setOperator', [operator, true], who)
  }
  return w
}

export async function allocate(w, flow, who, n = 30, out = 20) {
  const { value: id } = await w.v.send(flow.open, [n, who, F], F)
  assert.equal(id, 0n)
  await w.v.send('release', [flow.dep, who, n, out], F)
}

export async function snapshot({ v, asset }) {
  const row = async (a) => [
    await v.read('pendingDepositRequest', [0, a]), await v.read('claimableDepositRequest', [0, a]),
    await v.read('pendingRedeemRequest', [0, a]), await v.read('claimableRedeemRequest', [0, a]),
    await v.read('maxDeposit', [a]), await v.read('maxMint', [a]),
    await v.read('maxRedeem', [a]), await v.read('maxWithdraw', [a]),
  ]
  // Each VM instance executes one message at a time, including static reads.
  const balances = async (token) => {
    const values = []
    for (const a of [F, C, D, R, v.at]) values.push(await token.read('balanceOf', [a]))
    return values
  }
  return {
    C: await row(C), D: await row(D),
    totalAssets: await v.read('totalAssets'), totalSupply: await v.read('totalSupply'),
    assetBalances: await balances(asset), shareBalances: await balances(v),
  }
}

export function settlement(v, tx, event) {
  const logs = tx.logs.filter((l) => l.address.toLowerCase() === v.at.toLowerCase())
    .map((l) => v.iface.parseLog(l)).filter((l) => l?.name === event)
  assert.equal(logs.length, 1)
  return [...logs[0].args]
}

export async function history(name, flow, who) {
  const w = await prepare(name, flow)
  const { v, root } = w
  for (const c of [C, D]) await allocate(w, flow, c)
  const start = await root()
  // The sender O and receiver R are the same in both histories.
  const tx = await v.send(flow.take, [30, R, who], O)
  assert.equal(tx.value, 20n)
  const log = settlement(v, tx, flow.event)
  assert.deepEqual(log, flow.dep ? [who, R, 30n, 20n] : [O, R, who, 20n, 30n])
  assert.equal(await v.read(flow.ready, [0, who]), 0n)
  await allocate(w, flow, who)
  const end = await root()
  const view = await snapshot(w)
  for (const c of [C, D]) {
    assert.equal(await v.read(flow.ready, [0, c]), 30n)
    assert.equal(await v.read(flow.wait, [0, c]), 0n)
  }
  return { w, start, end, log, view, gas: tx.gas }
}

export async function compare(flow) {
  const a = await history('Aggregate', flow, C)
  const b = await history('Aggregate', flow, D)
  assert.equal(a.start, b.start)
  assert.notEqual(a.start, a.end)
  assert.equal(a.end, b.end)
  assert.deepEqual(a.view, b.view)
  assert.notDeepEqual(a.log, b.log)
  const later = []
  for (const path of [a, b]) {
    const tx = await path.w.v.send(flow.take, [30, R, C], P)
    assert.equal(tx.value, 20n)
    later.push(tx)
  }
  assert.equal(later[0].data, later[1].data)
  assert.equal(await a.w.root(), await b.w.root())
  return {
    commonStart: a.start, afterC: a.end, afterD: b.end,
    receiptC: a.log, receiptD: b.log, commonView: a.view,
    nextOutput: later.map((x) => x.value),
  }
}

export async function guarded(flow) {
  const a = await history('Measured', flow, C)
  const b = await history('Measured', flow, D)
  assert.equal(a.start, b.start)
  assert.notEqual(a.end, b.end)
  assert.deepEqual(a.view, b.view)
  const results = []
  for (const [h, expected] of [[a, 30n], [b, 0n]]) {
    const { v, reader } = h.w
    const progress = () => v.read('consumed', [flow.dep, C])
    assert.equal(await progress(), expected)
    const attempt = await reader.call('take', [v.at, flow.dep, 0, R, 30], C)
    assert.equal(attempt.ok, expected === 0n)
    if (!attempt.ok) {
      assert.equal(attempt.result, reader.iface.encodeErrorResult('Changed', [0, 30]))
      assert.deepEqual(attempt.logs, [])
      assert.deepEqual(await snapshot(h.w), h.view)
    } else {
      assert.equal(attempt.value, 20n)
    }
    assert.equal(await progress(), 30n)
    results.push({ priorInput: expected, outcome: attempt.ok ? 'settled' : 'changed' })
  }
  return results
}

export async function queue(flow) {
  const { v } = await prepare('Queue', flow)
  const newEpoch = async (n, holders) => {
    const [c, ...others] = holders
    const { value: id } = await v.send(flow.open, [n, c, F], F)
    for (const who of others) assert.equal((await v.send(flow.open, [n, who, F], F)).value, id)
    await v.send('bumpEpoch', [], F)
    return id
  }
  const first = await newEpoch(100, [C])
  const later = await newEpoch(10, [C, D])
  assert.ok(first > 0n && later !== first)
  const view = async () => [
    await v.read(flow.ready, [first, C]), await v.read(flow.ready, [later, C]),
    await v.read(flow.limit, [C]),
  ]
  await v.send('release', [flow.dep, later, 20], F)
  const peerView = async () => [await v.read(flow.ready, [later, D]), await v.read(flow.limit, [D])]
  const peer = await peerView()
  assert.deepEqual(peer, [10n, 10n])
  const blocked = await view()
  assert.deepEqual(blocked, [0n, 10n, 0n])
  const attempt = await v.call(flow.take, [10, R, C], O)
  assert.equal(attempt.ok, false)
  assert.deepEqual(attempt.logs, [])
  assert.deepEqual(await view(), blocked)
  assert.equal((await v.send(flow.take, [10, R, D], O)).value, 10n)
  assert.deepEqual(await peerView(), [0n, 0n])
  assert.deepEqual(await view(), blocked)
  await v.send('release', [flow.dep, first, 100], F)
  const open = await view()
  assert.deepEqual(open, [100n, 10n, 110n])
  assert.equal((await v.send(flow.take, [30, R, C], O)).value, 30n)
  const after30 = await view()
  assert.deepEqual(after30, [70n, 10n, 80n])
  const spanning = await v.send(flow.take, [75, R, C], P)
  assert.equal(spanning.value, 75n)
  const after75 = await view()
  assert.deepEqual(after75, [0n, 5n, 5n])
  const log = settlement(v, spanning, flow.event)
  assert.deepEqual(log, flow.dep ? [C, R, 75n, 75n] : [P, R, C, 75n, 75n])
  return { first, later, blocked, peer, open, after30, after75, singleSettlement: log }
}
