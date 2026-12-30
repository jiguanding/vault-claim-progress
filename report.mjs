// SPDX-License-Identifier: Apache-2.0
import { prefix } from './lib/prefix.mjs'
import { upstream } from './lib/build.mjs'
import { json } from './lib/vm.mjs'
import { flows, compare, guarded, queue } from './lib/scenarios.mjs'

const results = { upstream }
for (const f of flows) results[f.label] = {
  aggregate: await compare(f), measured: await guarded(f), queue: await queue(f),
  sameLimits: [await prefix(f, false), await prefix(f, true)],
}
process.stdout.write(json(results))
