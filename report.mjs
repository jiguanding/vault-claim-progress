// SPDX-License-Identifier: Apache-2.0
import { upstream } from './lib/build.mjs'
import { json } from './lib/vm.mjs'
import { flows, compare, guarded, queue } from './lib/scenarios.mjs'

const results = { upstream }
for (const f of flows) results[f.label] = {
  aggregate: await compare(f), measured: await guarded(f), queue: await queue(f),
}
process.stdout.write(json(results))
