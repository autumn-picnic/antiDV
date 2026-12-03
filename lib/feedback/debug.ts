import { isDeepStrictEqual } from 'node:util'

function record(value: unknown): Record<string, unknown> | undefined {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    return { ...value }
  }
}

export function consolidateFeedbackDebug(value: unknown) {
  const debug = record(value)
  if (!debug) { return value }

  const memory = record(debug.memory)
  const legacyBoundary = record(memory?.turn_boundary)
  if (memory && legacyBoundary) {
    debug.resource_boundaries ??= memory.turn_boundary
    if (isDeepStrictEqual(debug.resource_boundaries, memory.turn_boundary)) {
      delete memory.turn_boundary
      debug.memory = memory
    }
  }

  const boundaries = record(debug.resource_boundaries)
  if (boundaries && typeof boundaries.status === 'string') {
    boundaries.boundaries_status ??= boundaries.status
    if (boundaries.boundaries_status === boundaries.status) { delete boundaries.status }
    debug.resource_boundaries = boundaries
  }

  const guard = record(debug.output_guard)
  if (guard) {
    if (typeof guard.passed === 'boolean') {
      const status = guard.passed ? 'allow' : 'block'
      guard.status ??= status
      if (guard.status === status) { delete guard.passed }
    }
    if (Array.isArray(guard.attempts)) {
      guard.attempts = guard.attempts.map((value) => {
        const attempt = record(value)
        if (!attempt || typeof attempt.action !== 'string') { return value }
        const verdict = attempt.action.toLowerCase()
        attempt.verdict ??= verdict
        if (attempt.verdict === verdict) { delete attempt.action }
        return attempt
      })
    }
    debug.output_guard = guard
  }

  const providers = record(debug.experimental_decision_providers)
  if (providers && typeof providers.router === 'string') {
    const route = record(debug.route) ?? (debug.route == null ? {} : undefined)
    if (route) {
      route.method ??= providers.router
      if (route.method === providers.router) {
        delete providers.router
        debug.experimental_decision_providers = providers
        debug.route = route
      }
    }
  }
  return debug
}
