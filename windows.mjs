// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict'
import { flows } from './lib/scenarios.mjs'
import { variants } from './lib/checkpoint.mjs'
import { cases, policies, checkWindow } from './lib/windows.mjs'
import { json } from './lib/vm.mjs'

const report = {}
for (const f of flows) {
  const rows = report[f.label] = {}
  for (const name of variants) {
    const data = rows[name] = {}
    for (const key of Object.keys(cases)) {
      data[key] = {}
      for (const policy of policies) data[key][policy] = await checkWindow(name, f, key, policy)
    }
  }
  assert.deepEqual(rows.Serial, rows.Inferred)
}
process.stdout.write(json(report))
