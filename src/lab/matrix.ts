import { randomUUID } from 'node:crypto'
import type { ActiveMix, Axis, Run, Sweep } from '../domain/models.js'
import { Problem, type Config, type Mix } from '../domain/schema.js'

export function planMatrix(config: Config, base: ActiveMix, axes: Axis[]) {
  if (!axes.length || axes.length > 4) throw new Problem('Choose between 1 and 4 services.')
  let routes: Mix['routes'][] = [{ ...base.routes }]
  const used = new Set<string>()
  for (const axis of axes) {
    const service = config.services.find((s) => s.id === axis.service)
    if (!service || used.has(axis.service)) throw new Problem('Choose distinct services.')
    used.add(axis.service)
    if (new Set(axis.variants).size !== axis.variants.length || axis.variants.length < 2) {
      throw new Problem('Each axis needs at least two distinct variants.')
    }
    if (!axis.variants.includes(base.routes[axis.service]))
      throw new Problem(`Include the baseline variant for ${axis.service}`)
    if (axis.variants.some((id) => !service.variants.some((v) => v.id === id)))
      throw new Problem(`Unknown variant of ${axis.service}`)
    if (routes.length * axis.variants.length > 24)
      throw new Problem('Matrix exceeds 24 combinations. Narrow the selection.')
    routes = routes.flatMap((previous) => axis.variants.map((id) => ({ ...previous, [axis.service]: id })))
  }
  return routes
}

export function changes(baseline: Mix['routes'], routes: Mix['routes']) {
  return Object.entries(routes)
    .filter(([key, value]) => baseline[key] !== value)
    .map(([key, value]) => key + '=' + value)
}

/** Minimal by inclusion, not number of changes. A baseline failure explains no branch interaction. */
export function frontier(base: Mix['routes'], runs: Pick<Run, 'routes' | 'passed'>[]) {
  const failing = runs.filter((run) => !run.passed).map((run) => changes(base, run.routes))
  return failing.filter(
    (set) => !failing.some((other) => other.length < set.length && other.every((c) => set.includes(c)))
  )
}

export async function sweepMatrix(
  config: Config,
  base: ActiveMix,
  scenario: string,
  axes: Axis[],
  run: (mix: ActiveMix, group: string) => Promise<Run>,
  signal: AbortSignal
) {
  const grid = planMatrix(config, base, axes)
  const sweep: Sweep = {
    id: randomUUID(),
    at: Date.now(),
    scenario,
    axes,
    base: base.id,
    routes: base.routes,
    runs: [],
    minimalFailures: [],
    complete: false
  }
  for (const routes of grid) {
    if (signal.aborted) return sweep
    sweep.runs.push(await run({ ...base, routes }, sweep.id))
  }
  sweep.complete = !signal.aborted
  if (sweep.complete && !sweep.runs.some((r) => r.unverified))
    sweep.minimalFailures = frontier(base.routes, sweep.runs)
  return sweep
}
