// SPDX-License-Identifier: Apache-2.0
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import solc from 'solc'
import { Interface } from 'ethers'

export const upstream = 'b7be722c5d5f006966283276e445f049a172973e'
const repo = process.env.OZ_REPO || fileURLToPath(new URL('../oz', import.meta.url))
const files = ['Study.sol', 'BalanceReader.sol', 'Checkpoint.sol', 'SameBlock.sol', 'WindowJob.sol', 'ClaimRouter.sol']
const settings = {
  optimizer: { enabled: true, runs: 200 },
  evmVersion: 'osaka',
  outputSelection: Object.fromEntries(files.map((file) => [file, { '*': ['abi', 'evm.bytecode.object'] }])),
}
const input = {
  language: 'Solidity',
  sources: Object.fromEntries(files.map((file) => [
    file, { content: readFileSync(new URL('../fixtures/' + file, import.meta.url), 'utf8') },
  ])),
  settings,
}
const output = JSON.parse(solc.compile(JSON.stringify(input), {
  import(name) {
    if (!/^contracts\/[A-Za-z0-9_/-]+\.sol$/.test(name)) return { error: 'Unexpected source ' + name }
    const contents = execFileSync('git', ['-C', repo, 'show', upstream + ':' + name], { encoding: 'utf8' })
    return { contents }
  },
}))
for (const entry of output.errors ?? []) {
  if (entry.severity === 'error' || files.includes(entry.sourceLocation?.file)) throw Error(entry.formattedMessage)
  console.warn(entry.formattedMessage)
}
export const contracts = Object.fromEntries(files.flatMap((file) =>
  Object.entries(output.contracts[file]).map(([name, c]) => [
    name, { iface: new Interface(c.abi), code: '0x' + c.evm.bytecode.object },
  ]),
))
