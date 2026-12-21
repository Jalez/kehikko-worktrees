import { journeys } from '../behaviour/steps.ts'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'

import type { MadeCheckout } from 'kehikot-module-protocol'

import { run, type Runner } from '../worktrees/git.ts'
import { Machine } from '../worktrees/machine.ts'
import { Scanner } from '../worktrees/scan.ts'

const { journey, runJourneys } = journeys('scan.test.ts.feature')

/**
 * The scan and the cleanup against real repositories in a scratch folder: an origin, a project's
 * main checkout, and worktrees in every state. `gh` and `lsof` are answered by the test; git is real.
 */

let scratch = ''
let project = ''
let origin = ''
let prs: Array<{ number: number; state: string; headRefName: string; baseRefName: string }> = []
let cwds: Array<{ pid: number; command: string; cwd: string }> = []
/** What the stand-in host says it made (`checkouts.list`); null: the host does not say. */
let madeList: MadeCheckout[] | null = []

/** The host made this worktree: listed by `checkouts.list` with what the tracker says. */
function kehikot(path: string, branch: string, extra: Partial<MadeCheckout> = {}): void {
  madeList = [...(madeList ?? []), { space: [branch], spaceName: branch, repository: '.', folder: path, branch, main: project, head: null, merged: null, base: null, change: null, madeAt: 1, finished: false, ...extra }]
}

const sh = (cwd: string, ...args: string[]) => {
  const done = spawnSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } })
  if (done.status !== 0) throw new Error(`git ${args.join(' ')}: ${done.stderr}`)
  return done.stdout.trim()
}

const runner: Runner = async (argv, options) => {
  if (argv[0] === 'git' && argv.includes('get-url')) return { ok: true, out: 'git@github.com:x/y.git', why: '' }
  if (argv[0] === 'gh') return { ok: true, out: JSON.stringify(prs), why: '' }
  if (argv[0] === 'lsof') return { ok: true, out: cwds.map((one) => `p${one.pid}\nc${one.command}\nn${one.cwd}`).join('\n'), why: '' }
  return run(argv, options)
}

function worktree(branch: string, merge: boolean, made = true): string {
  const path = join(scratch, 'app-worktrees', branch)
  if (made) kehikot(path, branch)
  sh(project, 'worktree', 'add', '-q', path, '-b', branch, 'origin/main')
  writeFileSync(join(path, `${branch}.txt`), branch)
  sh(path, 'add', '.')
  sh(path, 'commit', '-qm', branch)
  sh(path, 'push', '-q', 'origin', branch)
  if (merge) {
    sh(project, 'fetch', '-q', 'origin')
    sh(project, 'checkout', '-q', 'main')
    sh(project, 'merge', '-q', '--no-ff', '-m', `merge ${branch}`, `origin/${branch}`)
    sh(project, 'push', '-q', 'origin', 'main')
    sh(project, 'fetch', '-q', 'origin')
  }
  return path
}

let scanner: Scanner
let machine: Machine

beforeEach(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'worktrees-')))
  origin = join(scratch, 'origin.git')
  project = join(scratch, 'app')
  sh(scratch, 'init', '-q', '--bare', '-b', 'main', origin)
  sh(scratch, 'clone', '-q', origin, project)
  sh(project, 'checkout', '-q', '-b', 'main')
  writeFileSync(join(project, 'README'), 'hi')
  writeFileSync(join(project, '.gitignore'), 'node_modules\n')
  sh(project, 'add', '.')
  sh(project, 'commit', '-qm', 'first')
  sh(project, 'push', '-q', '-u', 'origin', 'main')
  sh(project, 'remote', 'set-url', 'origin', origin)
  prs = []
  cwds = []
  madeList = []
  machine = new Machine(join(scratch, 'machine'))
  machine.setWaitHours(0)
  scanner = new Scanner({ moduleId: 'kehikot.worktrees', machine, git: runner, fetch: false, queueCli: async () => null, log: () => {}, made: async () => madeList })
})

afterEach(() => {
  scanner.stop()
  rmSync(scratch, { recursive: true, force: true })
})


describe('the scan', () => {
  journey('I scan a project', 'linked worktrees appear without the main checkout', async function* () {
    const merged = worktree('done', true)
    const open = worktree('open', false)
    prs = [
      { number: 1, state: 'MERGED', headRefName: 'done', baseRefName: 'main' },
      { number: 2, state: 'OPEN', headRefName: 'open', baseRefName: 'main' },
    ]
    machine.setAuto(false)
    scanner.know(project)
    await scanner.scan()
    const state = scanner.state()
    yield
    expect(state.rows.map((row) => row.path).sort()).toEqual([merged, open].sort())
    expect(state.rows.find((row) => row.path === merged)?.group).toBe('reclaimable')
    expect(state.rows.find((row) => row.path === open)?.group).toBe('active')
    expect(existsSync(join(project, '.kehikot', 'worktrees', 'seen.json'))).toBe(true)
  })

  test('the automatic cleanup removes a merged worktree and its branch, keeps the rest with reasons', async () => {
    const clean = worktree('clean', true)
    const dirty = worktree('dirty', true)
    const busy = worktree('busy', true)
    const ignored = worktree('ignored', true)
    writeFileSync(join(dirty, 'README'), 'changed')
    mkdirSync(join(ignored, 'node_modules'))
    writeFileSync(join(ignored, 'node_modules', 'x.js'), '1')
    cwds = [{ pid: 42, command: 'claude', cwd: join(busy, 'src') }]
    prs = ['clean', 'dirty', 'busy', 'ignored'].map((b, i) => ({ number: i + 1, state: 'MERGED', headRefName: b, baseRefName: 'main' }))
    scanner.know(project)
    await scanner.scan()
    expect(existsSync(clean)).toBe(false)
    expect(existsSync(ignored)).toBe(false)
    expect(existsSync(dirty)).toBe(true)
    expect(existsSync(busy)).toBe(true)
    expect(sh(project, 'branch', '--list', 'clean')).toBe('')
    const state = scanner.state()
    expect(state.rows.find((row) => row.path === dirty)?.kept).toBe('1 file has uncommitted changes')
    expect(state.rows.find((row) => row.path === busy)?.kept).toBe('an agent session (claude) works in it')
    expect(state.removed.map((one) => one.path).sort()).toEqual([clean, ignored].sort())
    expect(readFileSync(join(machine.dir, 'removed.jsonl'), 'utf8').trim().split('\n')).toHaveLength(2)
    expect(existsSync(project)).toBe(true)
  })

  test('not contained in the merged target, or unpushed, is kept', async () => {
    const after = worktree('after', true)
    writeFileSync(join(after, 'more.txt'), 'more')
    sh(after, 'add', '.')
    sh(after, 'commit', '-qm', 'more')
    prs = [{ number: 1, state: 'MERGED', headRefName: 'after', baseRefName: 'main' }]
    scanner.know(project)
    await scanner.scan()
    expect(existsSync(after)).toBe(true)
    expect(scanner.state().rows[0]?.kept).toBe('its last commit is not in main')
  })

  journey('I turn off automatic cleanup', 'merged worktrees wait for manual cleanup', async function* () {
    const clean = worktree('clean', true)
    prs = [{ number: 1, state: 'MERGED', headRefName: 'clean', baseRefName: 'main' }]
    machine.setAuto(false)
    scanner.know(project)
    await scanner.scan()
    yield
    expect(existsSync(clean)).toBe(true)
    const done = await scanner.cleanMerged('person')
    expect(done.removed).toHaveLength(1)
    expect(existsSync(clean)).toBe(false)
  })

  test('a person’s Remove goes through git, which refuses changes; a main checkout is never removed', async () => {
    const open = worktree('open', false)
    machine.setAuto(false)
    scanner.know(project)
    await scanner.scan()
    writeFileSync(join(open, 'README'), 'changed')
    const refused = await scanner.remove(open, 'person')
    expect(refused.ok).toBe(false)
    expect(existsSync(open)).toBe(true)
    expect((await scanner.remove(project, 'person')).ok).toBe(false)
    sh(open, 'checkout', '-q', '--', 'README')
    const done = await scanner.remove(open, 'person')
    expect(done.ok).toBe(true)
    /* Not merged: the branch stays. */
    expect(sh(project, 'branch', '--list', 'open')).toContain('open')
  })

  test('prune forgets a worktree whose folder is gone', async () => {
    const gone = worktree('gone', false)
    rmSync(gone, { recursive: true, force: true })
    scanner.know(project)
    await scanner.prune()
    expect(sh(project, 'worktree', 'list')).not.toContain('gone')
  })

  test('sizes are measured after the scan and cached', async () => {
    const open = worktree('open', false)
    machine.setAuto(false)
    scanner.know(project)
    await scanner.scan()
    await scanner.measure()
    expect(machine.sizes()[open]?.bytes).toBeGreaterThan(0)
    expect(scanner.state().rows[0]?.bytes).toBeGreaterThan(0)
  })

  /** A scanner over one worktree, with `cli` found; every `du` it ran is in `ran`, and the queue answers `queued`. */
  const measured = async (cli: (() => Promise<string | null>) | undefined, queued: string) => {
    const open = worktree('open', false)
    machine.setAuto(false)
    const ran: string[][] = []
    const watched: Runner = async (argv, options) => {
      if (!argv.includes('du')) return runner(argv, options)
      ran.push([...argv])
      return { ok: true, out: argv[0] === '/q/cli' ? queued : `7\t${open}`, why: '' }
    }
    scanner = new Scanner({ moduleId: 'kehikot.worktrees', machine, git: watched, fetch: false, ...(cli ? { queueCli: cli } : {}), log: () => {}, made: async () => madeList })
    scanner.know(project)
    await scanner.scan()
    await scanner.measure()
    return { open, ran, bytes: machine.sizes()[open]?.bytes }
  }

  journey('I measure worktree sizes with a queue available', 'measurement uses the queue', async function* () {
    const { ran, bytes } = await measured(async () => '/q/cli', `5\t${join(scratch, 'app-worktrees', 'open')}`)
    yield
    expect(ran).toHaveLength(1)
    expect(ran[0]!.slice(0, 2)).toEqual(['/q/cli', 'run'])
    expect(bytes).toBe(5 * 1024)
  })

  test('with no queue found they are measured here', async () => {
    const { ran, bytes } = await measured(async () => null, '')
    expect(ran.map((argv) => argv[0])).toEqual(['nice'])
    expect(bytes).toBe(7 * 1024)
  })

  test('by default the host is asked who provides the work queue; with no host they are measured here', async () => {
    const was = { fetch: globalThis.fetch, origins: process.env.KEHIKOT_ORIGINS }
    const program = join(scratch, 'program')
    writeFileSync(program, '')
    const provider = { module: 'someone.line', name: 'Any', descriptor: { name: 'Any', run: { test: 'x -- {command}' }, cli: program } }
    process.env.KEHIKOT_ORIGINS = 'http://127.0.0.1:1'
    globalThis.fetch = (async () => Response.json({ ok: true, data: { providers: [provider] } })) as unknown as typeof fetch
    try {
      expect((await measured(undefined, '')).ran[0]![0]).toBe(program)
      globalThis.fetch = (async () => {
        throw new Error('away')
      }) as unknown as typeof fetch
      machine.setSizes({})
      const again: string[][] = []
      const here = new Scanner({ moduleId: 'kehikot.worktrees', machine, git: async (argv, options) => (argv.includes('du') ? (again.push([...argv]), { ok: true, out: '', why: '' }) : runner(argv, options)), fetch: false, log: () => {} })
      await here.scan()
      await here.measure()
      expect(again.map((argv) => argv[0])).toEqual(['nice'])
    } finally {
      globalThis.fetch = was.fetch
      if (was.origins === undefined) delete process.env.KEHIKOT_ORIGINS
      else process.env.KEHIKOT_ORIGINS = was.origins
    }
  })

  test('a queue whose answer holds no sizes leaves them to be measured here', async () => {
    const { ran, bytes } = await measured(async () => '/q/cli', 'unknown option')
    expect(ran.map((argv) => argv[0])).toEqual(['/q/cli', 'nice'])
    expect(bytes).toBe(7 * 1024)
  })
})

describe('only what Kehikot made, and only when nothing would be lost', () => {
  const said = (path: string) => scanner.state().rows.find((row) => row.path === path)?.kept

  journey('I scan worktrees created elsewhere', 'cleanup leaves them alone', async function* () {
    const foreign = worktree('foreign', true, false)
    prs = [{ number: 1, state: 'MERGED', headRefName: 'foreign', baseRefName: 'main' }]
    scanner.know(project)
    await scanner.scan()
    yield
    expect(existsSync(foreign)).toBe(true)
    expect(said(foreign)).toBe('Kehikot did not make it, so it is never removed here')
    expect((await scanner.cleanMerged('person')).removed).toHaveLength(0)
    expect((await scanner.remove(foreign, 'person')).ok).toBe(false)
    expect(existsSync(foreign)).toBe(true)
    expect(sh(project, 'branch', '--list', 'foreign')).toContain('foreign')
  })

  test('a host that does not say what it made: nothing is removed by itself', async () => {
    const clean = worktree('clean', true)
    madeList = null
    prs = [{ number: 1, state: 'MERGED', headRefName: 'clean', baseRefName: 'main' }]
    scanner.know(project)
    await scanner.scan()
    expect(existsSync(clean)).toBe(true)
  })

  /** A branch squash-merged into main: its commits are not in main's history. */
  function squashed(branch: string): { path: string; tip: string } {
    const path = worktree(branch, false)
    sh(project, 'fetch', '-q', 'origin')
    sh(project, 'merge', '-q', '--squash', `origin/${branch}`)
    sh(project, 'commit', '-qm', `squash ${branch}`)
    sh(project, 'push', '-q', 'origin', 'main')
    sh(project, 'fetch', '-q', 'origin')
    return { path, tip: sh(path, 'rev-parse', 'HEAD') }
  }

  test('a squash merge counts when the tracker says merged and its recorded head is the local HEAD', async () => {
    const { path, tip } = squashed('squash')
    madeList = madeList!.map((one) => (one.branch === 'squash' ? { ...one, merged: true, head: tip, base: 'main' } : one))
    scanner.know(project)
    await scanner.scan()
    expect(existsSync(path)).toBe(false)
    expect(sh(project, 'branch', '--list', 'squash')).toBe('')
  })

  test('a squash merge whose recorded head is not the local HEAD is kept', async () => {
    const { path } = squashed('later')
    /* A commit after the change merged, pushed so nothing else keeps it. */
    writeFileSync(join(path, 'after.txt'), 'after')
    sh(path, 'add', '.')
    sh(path, 'commit', '-qm', 'after the merge')
    sh(path, 'push', '-q', 'origin', 'later')
    const recorded = sh(path, 'rev-parse', 'HEAD~1')
    madeList = madeList!.map((one) => (one.branch === 'later' ? { ...one, merged: true, head: recorded, base: 'main' } : one))
    scanner.know(project)
    await scanner.scan()
    expect(existsSync(path)).toBe(true)
    expect(said(path)).toBe('its last commit is not in main')
  })

  journey('I configure a quiet period', 'automatic cleanup respects it', async function* () {
    const clean = worktree('clean', true)
    prs = [{ number: 1, state: 'MERGED', headRefName: 'clean', baseRefName: 'main' }]
    machine.setWaitHours(24)
    scanner.know(project)
    await scanner.scan()
    yield
    expect(existsSync(clean)).toBe(true)
    machine.setWaitHours(0)
    await scanner.cleanMerged('auto')
    expect(existsSync(clean)).toBe(false)
  })

  journey('I request removal with unshared work', 'untracked files and local commits survive', async function* () {
    const open = worktree('open', false)
    machine.setAuto(false)
    scanner.know(project)
    await scanner.scan()
    writeFileSync(join(open, 'new.txt'), 'new')
    yield
    expect((await scanner.remove(open, 'person')).ok).toBe(false)
    sh(open, 'add', '.')
    sh(open, 'commit', '-qm', 'not pushed')
    const refused = await scanner.remove(open, 'person')
    expect(refused).toEqual({ ok: false, why: 'kept: 1 commit is not pushed' })
    expect(existsSync(open)).toBe(true)
  })
})

describe('the host’s ask', () => {
  const ask = (path: string, branch: string, why: 'finish' | 'remove' = 'finish') => scanner.removeAsked({ why, folder: path, project, branch, main: project })

  journey('I finish a safe space', 'its folder and local branch are removed', async function* () {
    const one = worktree('one', false)
    const two = worktree('two', false)
    yield
    expect(await ask(one, 'one')).toMatchObject({ outcome: 'removed', branchDeleted: true })
    expect(existsSync(one)).toBe(false)
    expect(sh(project, 'branch', '--list', 'one')).toBe('')
    expect(await ask(two, 'two', 'remove')).toMatchObject({ outcome: 'removed', branchDeleted: false })
    expect(sh(project, 'branch', '--list', 'two')).toContain('two')
    expect(machine.removals().map((r) => r.by)).toEqual(['kehikot', 'kehikot'])
  })

  test('dirty, untracked, unpushed, a program inside and locked are each kept, with why', async () => {
    const dirty = worktree('dirty', false)
    writeFileSync(join(dirty, 'README'), 'changed')
    const untracked = worktree('untracked', false)
    writeFileSync(join(untracked, 'new.txt'), 'x')
    const unpushed = worktree('unpushed', false)
    writeFileSync(join(unpushed, 'more.txt'), 'x')
    sh(unpushed, 'add', '.')
    sh(unpushed, 'commit', '-qm', 'local')
    const busy = worktree('busy', false)
    cwds = [{ pid: 7, command: 'opencode', cwd: busy }]
    const locked = worktree('locked', false)
    sh(project, 'worktree', 'lock', locked)
    expect(await ask(dirty, 'dirty')).toMatchObject({ outcome: 'kept', why: '1 file has uncommitted changes.' })
    expect(await ask(untracked, 'untracked')).toMatchObject({ outcome: 'kept', why: '1 untracked file.' })
    expect(await ask(unpushed, 'unpushed')).toMatchObject({ outcome: 'kept', why: '1 commit is not pushed.' })
    expect(await ask(busy, 'busy')).toMatchObject({ outcome: 'kept', why: 'an agent session (opencode) works in it.' })
    expect(await ask(locked, 'locked')).toMatchObject({ outcome: 'kept', why: 'it is locked.' })
    for (const path of [dirty, untracked, unpushed, busy, locked]) expect(existsSync(path)).toBe(true)
    expect(sh(project, 'branch', '--list', 'unpushed')).toContain('unpushed')
  })

  test('not on the branch named, a main checkout, or not there: never removed', async () => {
    const one = worktree('one', false)
    expect((await ask(one, 'other')).outcome).toBe('kept')
    expect((await scanner.removeAsked({ why: 'finish', folder: project, project, branch: 'main', main: project })).outcome).toBe('kept')
    expect((await ask(join(scratch, 'app-worktrees', 'nothing'), 'nothing')).outcome).toBe('gone')
    expect(existsSync(one)).toBe(true)
    expect(existsSync(project)).toBe(true)
  })
})

describe('a folder Kehikot stopped using', () => {
  let trashed: string[] = []
  const keeper = () => new Scanner({ moduleId: 'kehikot.worktrees', machine, git: runner, fetch: false, queueCli: async () => null, log: () => {}, made: async () => madeList, trash: async (dir) => (trashed.push(dir), { ok: true }) })
  const clone = (name: string): string => {
    const dir = join(scratch, name)
    sh(scratch, 'clone', '-q', origin, dir)
    return dir
  }
  beforeEach(() => {
    trashed = []
  })

  journey('I retire a safe folder', 'it goes to the Trash', async function* () {
    const dir = clone('mod')
    yield
    expect(await keeper().removeAsked({ why: 'unused', folder: dir })).toMatchObject({ outcome: 'removed' })
    expect(trashed).toEqual([dir])
  })

  test('is kept with changes, untracked files, unpushed commits, or a program inside it', async () => {
    const dirty = clone('dirty')
    writeFileSync(join(dirty, 'README'), 'changed')
    const untracked = clone('untracked')
    writeFileSync(join(untracked, 'new.txt'), 'x')
    const unpushed = clone('unpushed')
    writeFileSync(join(unpushed, 'more.txt'), 'x')
    sh(unpushed, 'add', '.')
    sh(unpushed, 'commit', '-qm', 'local')
    const busy = clone('busy')
    cwds = [{ pid: 3, command: 'node', cwd: join(busy, 'src') }]
    /* A commit on a branch that is not checked out, on no remote. */
    const elsewhere = clone('elsewhere')
    sh(elsewhere, 'checkout', '-q', '-b', 'side')
    writeFileSync(join(elsewhere, 'side.txt'), 'x')
    sh(elsewhere, 'add', '.')
    sh(elsewhere, 'commit', '-qm', 'side')
    sh(elsewhere, 'checkout', '-q', 'main')
    const s = keeper()
    for (const dir of [dirty, untracked, unpushed, busy, elsewhere]) expect((await s.removeAsked({ why: 'unused', folder: dir })).outcome).toBe('kept')
    expect(trashed).toEqual([])
  })

  test('a worktrees folder beside it is kept while any worktree in it has something to lose', async () => {
    const one = worktree('one', false, false)
    writeFileSync(join(one, 'new.txt'), 'x')
    const beside = join(scratch, 'app-worktrees')
    expect((await keeper().removeAsked({ why: 'unused', folder: beside })).outcome).toBe('kept')
    rmSync(join(one, 'new.txt'))
    expect((await keeper().removeAsked({ why: 'unused', folder: beside })).outcome).toBe('removed')
  })
})

describe('idle folders’ packages', () => {
  journey('I reclaim ignored dependencies', 'tracked and untracked work survives', async function* () {
    const idle = worktree('idle', false)
    mkdirSync(join(idle, 'node_modules'))
    writeFileSync(join(idle, 'node_modules', 'x.js'), '1')
    writeFileSync(join(idle, 'notes.txt'), 'mine')
    const tracked = worktree('tracked', false)
    mkdirSync(join(tracked, 'node_modules'))
    writeFileSync(join(tracked, 'node_modules', 'kept.js'), '1')
    sh(tracked, 'add', '-f', 'node_modules/kept.js')
    sh(tracked, 'commit', '-qm', 'vendored')
    sh(tracked, 'push', '-q', 'origin', 'tracked')
    const foreign = worktree('foreign', false, false)
    mkdirSync(join(foreign, 'node_modules'))
    /* Packages git does not ignore here are untracked files: never touched. */
    const unignored = worktree('unignored', false)
    writeFileSync(join(unignored, '.gitignore'), '')
    sh(unignored, 'commit', '-qam', 'ignore nothing')
    sh(unignored, 'push', '-q', 'origin', 'unignored')
    mkdirSync(join(unignored, 'node_modules'))
    writeFileSync(join(unignored, 'node_modules', 'mine.js'), '1')
    prs = ['idle', 'tracked', 'foreign', 'unignored'].map((b, i) => ({ number: i + 1, state: 'OPEN', headRefName: b, baseRefName: 'main' }))
    const later = new Scanner({ moduleId: 'kehikot.worktrees', machine, git: runner, fetch: false, queueCli: async () => null, log: () => {}, made: async () => madeList, now: () => Date.now() + 15 * 86_400_000 })
    later.know(project)
    await later.scan()
    yield
    expect(existsSync(join(idle, 'node_modules'))).toBe(false)
    expect(readFileSync(join(idle, 'notes.txt'), 'utf8')).toBe('mine')
    expect(existsSync(join(tracked, 'node_modules', 'kept.js'))).toBe(true)
    expect(existsSync(join(foreign, 'node_modules'))).toBe(true)
    expect(existsSync(join(unignored, 'node_modules', 'mine.js'))).toBe(true)
    expect(existsSync(idle)).toBe(true)
    later.stop()
  })
})

runJourneys()
