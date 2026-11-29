import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import type { ServiceProvider } from 'kehikot-module-protocol'

import { askedProviders, findQueueCli, runnable } from '../worktrees/workQueue.ts'

let dir = ''
let cli = ''
let other = ''

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'worktrees-queue-'))
  cli = join(dir, 'somewhere else', 'bin', 'line')
  other = join(dir, 'other')
  mkdirSync(join(dir, 'somewhere else', 'bin'), { recursive: true })
  writeFileSync(cli, '#!/bin/sh\n')
  writeFileSync(other, '#!/bin/sh\n')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const queue = (module: string, descriptor: Record<string, unknown>): ServiceProvider => ({ module, name: 'Any', descriptor: { name: 'Any', run: { test: 'x -- {command}' }, ...descriptor }, placed: null })
const found = (...providers: ServiceProvider[]) => findQueueCli(async () => providers)

describe('the work queue’s program', () => {
  test('whoever provides it, wherever it is', async () => {
    expect(await found(queue('someone.line', { cli }))).toBe(cli)
  })

  test('no host answered, the asking failed, no provider, or no program: none', async () => {
    expect(await findQueueCli(async () => null)).toBeNull()
    expect(await findQueueCli(() => Promise.reject(new Error('away')))).toBeNull()
    expect(await found()).toBeNull()
    expect(await found(queue('someone.line', {}))).toBeNull()
  })

  test('a descriptor that is not a work queue’s is not read', async () => {
    expect(await found({ module: 'someone.line', name: 'Any', descriptor: { cli }, placed: null })).toBeNull()
  })

  test('a path that is not absolute, not there, or a folder is refused', async () => {
    /* A relative path to a file that IS there, and a bare name on the PATH. */
    const near = relative(process.cwd(), cli)
    expect(await found(queue('someone.line', { cli: near }))).toBeNull()
    expect(await found(queue('someone.line', { cli: 'sh' }))).toBeNull()
    expect(await found(queue('someone.line', { cli: join(dir, 'gone') }))).toBeNull()
    expect(await found(queue('someone.line', { cli: dir }))).toBeNull()
    expect(runnable(undefined)).toBe(false)
    expect(runnable(cli)).toBe(true)
  })

  test('the first provider with a program that may be run', async () => {
    expect(await found(queue('a.one', { cli: 'sh' }), queue('b.two', { cli: other }), queue('c.three', { cli }))).toBe(other)
  })

  test('asked of the host, for the service, as this module; a refusal is no answer', async () => {
    const was = { fetch: globalThis.fetch, origins: process.env.KEHIKOT_ORIGINS }
    const asked: Array<Record<string, unknown>> = []
    let reply: unknown = { ok: true, data: { providers: [queue('someone.line', { cli })] } }
    process.env.KEHIKOT_ORIGINS = 'http://127.0.0.1:1'
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      asked.push(JSON.parse(String(init?.body)))
      return Response.json(reply)
    }) as unknown as typeof fetch
    try {
      expect(await findQueueCli(askedProviders('kehikot.worktrees'))).toBe(cli)
      expect(asked[0]).toMatchObject({ module: 'kehikot.worktrees', method: 'services.find', params: { service: 'work.queue' } })
      reply = { ok: false, reason: 'failed', error: 'no', refused: 'grant' }
      expect(await findQueueCli(askedProviders('kehikot.worktrees'))).toBeNull()
    } finally {
      globalThis.fetch = was.fetch
      if (was.origins === undefined) delete process.env.KEHIKOT_ORIGINS
      else process.env.KEHIKOT_ORIGINS = was.origins
    }
  })

  test('the server’s code names no queue module and no install folder of one', () => {
    const root = join(import.meta.dir, '..')
    for (const file of ['doors.ts', ...readdirSync(join(root, 'worktrees')).map((name) => join('worktrees', name))]) {
      expect(readFileSync(join(root, file), 'utf8')).not.toMatch(/kehikot[.-]queue|'installed'/)
    }
  })
})
