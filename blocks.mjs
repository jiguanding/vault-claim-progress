// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { getAddress, toQuantity } from 'ethers'
import { contracts, upstream } from './lib/build.mjs'
import { flows, deposit } from './lib/scenarios.mjs'
import { json } from './lib/vm.mjs'

// Start a disposable local node, use only its unlocked development accounts, and discard startup output.
// There is no option for a remote endpoint or a fork.
const proc = spawn(
  process.env.ANVIL || 'anvil',
  [
    '--host',
    '127.0.0.1',
    '--port',
    '0',
    '--accounts',
    '9',
    '--chain-id',
    '31337',
    '--hardfork',
    'osaka',
    '--timestamp',
    '1798502400',
    '--order',
    'fifo',
    '--color',
    'never',
  ],
  {
    stdio: ['ignore', 'pipe', 'ignore'],
    env: { PATH: process.env.PATH, HOME: process.env.HOME },
  },
)
const stop = () => {
  if (proc.exitCode == null && !proc.killed) proc.kill()
}
process.on('exit', stop)
try {
  let startup = ''
  const endpoint = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('local node startup timeout')), 15000)
    const finish = (err) => {
      clearTimeout(timer)
      reject(err)
    }
    proc.once('error', finish)
    proc.once('exit', (code) => finish(Error('local node exited ' + code)))
    proc.stdout.on('data', (b) => {
      if (startup == null) return
      startup = (startup + b.toString()).slice(-512)
      const match = startup.match(/Listening on 127\.0\.0\.1:(\d+)/)
      if (match) {
        clearTimeout(timer)
        startup = null
        resolve('http://127.0.0.1:' + match[1])
      }
    })
  })
  let serial = 0
  async function rpc(method, params = []) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++serial, method, params }),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    })
    if (!res.ok) throw Error('local HTTP ' + res.status)
    const body = await res.json()
    if (body.error) throw Error(method + ' ' + body.error.message)
    return body.result
  }
  assert.equal(await rpc('eth_chainId'), '0x7a69')
  // Give each controller a 20-byte nonzero calldata representation. This keeps
  // intrinsic gas the same in both branches. These local accounts hold no real funds.
  const [C, D, O, F, R] = (await rpc('eth_accounts'))
    .map(getAddress).filter((a) => !a.slice(2).match(/../g).includes('00'))
  assert.ok(R)
  const block = () => rpc('eth_getBlockByNumber', ['latest', false])
  const send = (from, to, data, nonce) => rpc('eth_sendTransaction', [{
    from, to, data, gas: '0x650000', gasPrice: '0x77359400', nonce,
  }])
  const receipt = async (hash) => {
    for (let i = 0; i < 100; ++i) {
      const r = await rpc('eth_getTransactionReceipt', [hash])
      if (r) {
        assert.equal(r.status, '0x1')
        assert.equal(r.transactionHash, hash)
        return r
      }
      await new Promise((resolve) => setTimeout(resolve, 15))
    }
    throw Error('No local receipt for ' + hash)
  }
  let clock = 1798502400
  const tick = (n) => rpc('evm_setNextBlockTimestamp', [n])
  const one = async (to, data, from = F) => {
    await tick(++clock)
    return receipt(await send(from, to, data))
  }
  async function deploy(type, args = []) {
    const { code, iface } = contracts[type]
    const { contractAddress } = await one(undefined, code + iface.encodeDeploy(args).slice(2))
    const encode = (fn, args) => iface.encodeFunctionData(fn, args)
    return {
      at: contractAddress, iface,
      queue: (fn, args, from, nonce) => send(from, contractAddress, encode(fn, args), nonce),
      tx: (fn, args, from) => one(contractAddress, encode(fn, args), from),
      read: async (fn, args) => {
        const data = encode(fn, args)
        const out = await rpc('eth_call', [{ from: F, to: contractAddress, data }, 'latest'])
        return iface.decodeFunctionResult(fn, out)[0]
      },
    }
  }
  const extra = process.argv.includes('--checkpoints')
  async function experiment(f, kind) {
    const asset = await deploy('Asset')
    const v = await deploy(kind, [asset.at])
    await asset.tx('issue', [360])
    await asset.tx('approve', [v.at, 360])
    if (!f.dep) {
      await v.tx('requestDeposit', [180, F, F])
      await v.tx('release', [true, F, 180, 180])
      await v.tx(deposit, [180, F, F])
    }
    for (const who of [C, D]) {
      await v.tx('setOperator', [O, true], who)
      await v.tx(f.open, [30, who, F])
      await v.tx('release', [f.dep, who, 30, 20])
    }
    const checkpoints = async () => [
      await v.read('claimCheckpoint', [C, f.dep]), await v.read('claimCheckpoint', [D, f.dep]),
    ]
    const initial = extra ? await checkpoints() : null
    // Keep different transactions inside a single block on each branch. In
    // particular, the parent hash stored under EIP-2935 is then the same.
    await rpc('evm_setAutomine', [false])
    const parent = await block()
    // Snapshot restore can leave the node's next fee estimate advanced.
    // Fix the same predicted base fee on both branches before comparing roots.
    const fees = await rpc('eth_feeHistory', ['0x1', 'latest', []])
    const nextFee = fees.baseFeePerGas.at(-1)
    const snap = await rpc('evm_snapshot')
    const timestamp = ++clock
    async function mine(who) {
      assert.equal((await block()).hash, parent.hash)
      await rpc('anvil_setNextBlockBaseFeePerGas', [nextFee])
      await tick(timestamp)
      const first = BigInt(await rpc('eth_getTransactionCount', [F, 'latest']))
      const hashes = [
        await v.queue(f.take, [30, R, who], O),
        await v.queue(f.open, [30, who, F], F, toQuantity(first)),
        await v.queue('release', [f.dep, who, 30, 20], F, toQuantity(first + 1n)),
      ]
      await rpc('evm_mine')
      const receipts = []
      for (const hash of hashes) receipts.push(await receipt(hash))
      const h = await block()
      assert.equal(h.parentHash, parent.hash)
      assert.equal(h.baseFeePerGas, nextFee)
      assert.deepEqual(h.transactions, hashes)
      assert.equal(Number(h.timestamp), timestamp)
      assert.ok(receipts.every((x) => x.blockHash === h.hash))
      const logs = receipts[0].logs.filter((l) => l.address.toLowerCase() === v.at.toLowerCase())
        .map((l) => v.iface.parseLog(l)).filter((l) => l?.name === f.event)
      assert.equal(logs.length, 1)
      assert.deepEqual([...logs[0].args], f.dep ? [who, R, 30n, 20n] : [O, R, who, 20n, 30n])
      for (const c of [C, D]) {
        assert.equal(await v.read(f.ready, [0, c]), 30n)
        assert.equal(await v.read(f.wait, [0, c]), 0n)
        if (kind === 'Measured') assert.equal(await v.read('consumed', [f.dep, c]), c === who ? 30n : 0n)
      }
      const observed = extra ? await checkpoints() : null
      if (extra) assert.deepEqual(observed.map((x, i) => x !== initial[i]), [who === C, who === D])
      return {
        ...(extra ? { initial, observed } : {}),
        hash: h.hash, stateRoot: h.stateRoot, receiptsRoot: h.receiptsRoot,
        transactionsRoot: h.transactionsRoot, gas: receipts.map((x) => Number(x.gasUsed)),
        settlement: [...logs[0].args],
      }
    }
    const left = await mine(C)
    assert.equal(await rpc('evm_revert', [snap]), true)
    const right = await mine(D)
    await rpc('evm_setAutomine', [true])
    assert.deepEqual(left.gas, right.gas)
    assert.notEqual(left.hash, right.hash)
    assert.notEqual(left.transactionsRoot, right.transactionsRoot)
    assert.notEqual(left.receiptsRoot, right.receiptsRoot)
    assert.notEqual(left.stateRoot, parent.stateRoot)
    assert.equal(left.stateRoot === right.stateRoot, kind === 'Aggregate')
    const followUp = await v.tx(f.take, [30, R, D], O)
    assert.equal(await v.read(f.ready, [0, D]), 0n)
    if (kind === 'Measured') assert.equal(await v.read('consumed', [f.dep, D]), 60n)
    if (extra) {
      const next = await checkpoints()
      assert.equal(next[0], initial[0])
      assert.equal(new Set([initial[1], right.observed[1], next[1]]).size, 3)
    }
    return { subsequentGas: Number(followUp.gasUsed), nextFee, parentHash: parent.hash, parentStateRoot: parent.stateRoot, left, right }
  }
  const evidence = { upstream, client: await rpc('web3_clientVersion') }
  for (const f of flows) {
    evidence[f.label] = {}
    for (const kind of (extra ? ['Serial', 'Inferred'] : ['Aggregate', 'Measured'])) evidence[f.label][kind] = await experiment(f, kind)
  }
  process.stdout.write(json(evidence))
} finally {
  if (proc.pid && proc.exitCode == null && proc.signalCode == null) {
    const ended = once(proc, 'exit')
    stop()
    await ended
  }
}
