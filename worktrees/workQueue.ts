import { statSync } from 'node:fs'
import { isAbsolute } from 'node:path'

import { WORK_QUEUE, serviceDescriptor, type ServiceProvider } from 'kehikot-module-protocol'
import { askHost } from 'kehikot-module-protocol/serve'

/**
 * The command-line program of the work queue on this computer, as the host names it (`services.find`
 * for `work.queue`, under `services:read`): whichever module provides it, wherever it runs from. This
 * module names no queue and knows no install layout; with none provided it measures by itself.
 *
 * The path is RUN, so it comes only from the host's answer to this server's own question: never from a
 * page, a request or a project's file. It is not kept: each batch of sizes asks again, which is seldom.
 */

/** Asks the host who provides `work.queue`: the providers, or null when no host answered or it would not say. */
export type FindProviders = () => Promise<readonly ServiceProvider[] | null>

/** The host's answer, from this module's server. */
export function askedProviders(module: string): FindProviders {
  return async () => {
    const found = await askHost('services.find', { service: WORK_QUEUE }, { module })
    return found.ok ? found.data.providers : null
  }
}

/** A path that may be run: absolute, and a file that is there. */
export function runnable(path: string | undefined): path is string {
  if (!path || !isAbsolute(path)) return false
  try {
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/** The first provider's program that may be run; null when no provider has one. Never throws. */
export async function findQueueCli(find: FindProviders): Promise<string | null> {
  const providers = await find().catch(() => null)
  for (const provider of providers ?? []) {
    const cli = serviceDescriptor(WORK_QUEUE, provider.descriptor)?.cli
    if (runnable(cli)) return cli
  }
  return null
}
