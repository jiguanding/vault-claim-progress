// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { json } from './lib/vm.mjs'
import { flows } from './lib/scenarios.mjs'
import { variants, selector, controls, relay, composite, rounding, costs } from './lib/checkpoint.mjs'

const report = { selector }
for (const f of flows) {
  const data = report[f.label] = {
    inputOnly: await rounding('Measured', f, true),
    oneUseAfterAnotherPayment: await relay('Aggregate', f, 'self', false),
    gas: { Aggregate: await costs('Aggregate', f) },
  }
  for (const name of variants) {
    data.gas[name] = await costs(name, f)
    const view = data[name] = {
      checkpoints: await controls(name, f),
      exactOutput: await rounding(name, f, true),
      exactInput: await rounding(name, f, false),
      nested: await composite(name, f),
    }
    for (const path of ['self', 'peer', 'fundOnly']) view[path] = await relay(name, f, path, true)
  }
  const { checkpoints: serial, ...a } = data.Serial
  const { checkpoints: inferred, ...b } = data.Inferred
  assert.deepEqual(a, b)
  assert.notDeepEqual(serial, inferred)
}
process.stdout.write(json(report))
