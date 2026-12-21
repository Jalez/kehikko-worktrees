import { journeys } from '../behaviour/steps.ts'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { KEEPER_REMOVE, KEEPER_SIZES, MANIFEST, SERVER, TICKET, VOUCH, answer, keeperDoor, tools, worktreesSaid } from '../doors.ts'
import { Machine } from '../worktrees/machine.ts'
import { Scanner } from '../worktrees/scan.ts'
import type { State } from '../worktrees/rule.ts'

const { journey, runJourneys } = journeys('doors.test.ts.feature')

let scratch = ''
const opened: string[] = []
beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), 'worktrees-doors-'))
  SERVER.scanner = new Scanner({ moduleId: 'kehikot.worktrees', machine: new Machine(scratch), fetch: false, queueCli: async () => null, log: () => {} })
  SERVER.open = (path) => opened.push(path)
})
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

const q = new URLSearchParams()

describe('the doors', () => {
  test('healthz and the state are read without a ticket', async () => {
    expect((await answer('GET', '/healthz', q, null, null))?.status).toBe(200)
    const state = await answer('GET', '/api/state', q, null, null)
    expect((state?.body as State).auto).toBe(true)
  })

  test('every write needs the page’s ticket', async () => {
    for (const path of ['/api/scan', '/api/clean', '/api/remove', '/api/prune', '/api/open', '/api/auto', '/api/here']) {
      const refused = await answer('POST', path, q, {}, null)
      expect(refused?.status).toBeGreaterThanOrEqual(400)
    }
  })

  journey('I toggle automatic cleanup', 'this machine remembers my choice', async function* () {
    const observed = (await answer('POST', '/api/auto', q, { on: false }, TICKET))?.status
    yield
    expect(observed).toBe(200)
    expect(((await answer('GET', '/api/state', q, null, null))?.body as State).auto).toBe(false)
    expect((await answer('POST', '/api/auto', q, { on: 'yes' }, TICKET))?.status).toBe(400)
  })

  journey('I open a worktree', 'only a scanned worktree can open', async function* () {
    const observed = (await answer('POST', '/api/open', q, { path: '/etc' }, TICKET))?.status
    yield
    expect(observed).toBe(400)
    expect(opened).toEqual([])
  })

  test('the MCP door has one read-only tool', async () => {
    expect(tools().map((t) => t.name)).toEqual(['worktrees'])
    expect(tools()[0]?.annotations.readOnlyHint).toBe(true)
    const listed = await answer('POST', '/mcp', q, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, null)
    expect(JSON.stringify(listed?.body)).toContain('worktrees')
    const remove = await answer('POST', '/mcp', q, { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'remove', arguments: {} } }, null)
    expect(JSON.stringify(remove?.body)).toContain('isError')
  })

  journey('an agent lists worktrees', 'the report includes group information', function* () {
    const state: State = {
      at: Date.now(),
      scanning: false,
      measuring: false,
      auto: true,
      waitHours: 1,
      projects: ['/p'],
      notes: [],
      removed: [],
      rows: [{ path: '/p-w/x', repo: '/p', project: '/p', branch: 'x', changedAt: Date.now(), bytes: 2048, measuredAt: 1, change: { sign: '#', number: 3, state: 'merged', base: 'main' }, dirty: 1, untracked: 0, unpushed: 0, busy: null, group: 'kept', kept: '1 file has uncommitted changes', space: 'Auth' }],
    }
    const said = worktreesSaid(state, {}, Date.now())
    yield
    expect(said).toContain('1 worktree · 2 KB · 0 B reclaimable')
    expect(said).toContain('- x — /p-w/x — 2 KB — PR #3 merged — 1 changed — kept: 1 file has uncommitted changes')
    expect(worktreesSaid(state, { group: 'active' }, Date.now())).not.toContain('/p-w/x')
  })
})

describe('checkouts.keeper', () => {
  const post = (path: string, body: unknown) => keeperDoor(new Request(`http://127.0.0.1:1${path}`, { method: 'POST', body: JSON.stringify(body) }), { asker: 'program', url: new URL(`http://127.0.0.1:1${path}`), ticket: null, secret: true, session: true })
  const was = { ...VOUCH }
  afterAll(() => Object.assign(VOUCH, was))

  test('the manifest says it provides the service and asks for checkouts:read', () => {
    expect(MANIFEST.services?.['checkouts.keeper']).toEqual({ name: 'Worktrees', remove: KEEPER_REMOVE, sizes: KEEPER_SIZES })
    expect(MANIFEST.declares?.uses).toContain('checkouts:read')
  })

  test('a removal is answered only for the host; a page, an agent or another module is refused', async () => {
    VOUCH.host = async () => ({ ok: false, why: 'Only Kehikot itself may ask this.' })
    const refused = await post(KEEPER_REMOVE, { why: 'unused', folder: join(scratch, 'nothing') })
    expect(refused!.status).toBe(403)
    VOUCH.host = async () => ({ ok: true })
    const gone = await post(KEEPER_REMOVE, { why: 'unused', folder: join(scratch, 'nothing') })
    expect(await gone!.json()).toMatchObject({ outcome: 'gone' })
    expect((await post(KEEPER_REMOVE, { why: 'finish', folder: '/w/a' }))!.status).toBe(400)
  })

  test('sizes are read only by another module’s server', async () => {
    VOUCH.caller = async () => ({ ok: false, why: 'no pass' })
    expect((await post(KEEPER_SIZES, { project: '/p' }))!.status).toBe(403)
    VOUCH.caller = async () => ({ ok: true, module: 'kehikot.monitor' })
    expect(await (await post(KEEPER_SIZES, { project: '/p' }))!.json()).toEqual({ checkouts: [] })
  })

  test('other paths are left to the doors, and no agent tool removes', async () => {
    expect(await post('/api/state', {})).toBeUndefined()
    expect(tools().map((one) => one.name)).toEqual(['worktrees'])
  })
})

runJourneys()
