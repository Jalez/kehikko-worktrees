import { spawn } from 'node:child_process'
import { existsSync, readdirSync, renameSync, rmSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'

import { busyIn, statusCounts, type Runner } from './git.ts'

/**
 * The two removals that are not `git worktree remove`, each held to the same SAFETY as every other:
 *
 * - `trashFolder`: a folder Kehikot stopped using (a module's own checkout after it moved to its release, and the
 *   worktrees beside it), asked by the host on the person's press (`checkouts.keeper` `remove`, `why: 'unused'`).
 *   Kept when a program works in it, or any repository in it has changes, untracked files or commits on no remote.
 *   Moved to the Trash — Finder first, so Put Back works — never deleted.
 * - `pruneIdlePackages`: an idle worktree's own `node_modules`, only when git says it is ignored and it holds no
 *   tracked file. Reinstalled with one install; never a tracked or untracked file.
 */

export type Trash = (dir: string) => Promise<{ ok: true } | { ok: false; why: string }>

type Cwds = ReadonlyArray<{ pid: number; command: string; cwd: string }>

const isFolder = (path: string): boolean => {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** Why one repository folder (a checkout or a worktree) must stay, or null. */
async function repositoryKept(dir: string, git: Runner): Promise<string | null> {
  const status = await git(['git', '-C', dir, 'status', '--porcelain=v1', '-unormal'], { timeoutMs: 60_000 })
  if (!status.ok) return `git could not check ${basename(dir)} for changes`
  const { dirty, untracked } = statusCounts(status.out)
  if (dirty) return `${basename(dir)} has uncommitted changes`
  if (untracked) return `${basename(dir)} has untracked files`
  const unpushed = await git(['git', '-C', dir, 'log', '--branches', '--not', '--remotes', '--oneline'])
  if (!unpushed.ok) return `git could not check ${basename(dir)} for unpushed commits`
  if (unpushed.out.trim()) return `${basename(dir)} has commits that are not pushed`
  const head = await git(['git', '-C', dir, 'rev-list', '--count', 'HEAD', '--not', '--remotes'])
  if (!head.ok || Number(head.out) > 0) return `${basename(dir)} has commits that are not pushed`
  return null
}

/** Why a folder Kehikot stopped using must stay, or null: a program in it, or a repository in it (itself, or each worktree in a `-worktrees` folder) with something to lose. */
export async function unusedKept(dir: string, git: Runner, cwds: Cwds): Promise<string | null> {
  const busy = busyIn(dir, cwds)
  if (busy) return busy.agent ? `an agent session (${busy.command}) works in it` : `${busy.command} (pid ${busy.pid}) works in it`
  if (existsSync(join(dir, '.git'))) return repositoryKept(dir, git)
  for (const name of readdirSync(dir)) {
    const child = join(dir, name)
    if (!isFolder(child) || !existsSync(join(child, '.git'))) continue
    const why = await repositoryKept(child, git)
    if (why) return why
  }
  return null
}

/** To the Trash through Finder (so Put Back works), else into the Trash folder; never a delete. */
export const moveToTrash: Trash = async (dir) => {
  if (process.platform === 'darwin') {
    await new Promise<void>((done) => {
      const child = spawn('osascript', ['-e', 'on run argv', '-e', 'tell application "Finder" to delete (POSIX file (item 1 of argv))', '-e', 'end run', dir], { stdio: 'ignore' })
      child.on('error', () => done())
      child.on('close', () => done())
    })
    if (!existsSync(dir)) return { ok: true }
  }
  const trash = join(homedir(), '.Trash') // kehikot-storage: allow the person's own Trash is where a folder they asked to clear goes
  if (!existsSync(trash)) return { ok: false, why: 'there is no Trash folder here to move it to' }
  let target = join(trash, basename(dir))
  for (let n = 2; existsSync(target); n += 1) target = join(trash, `${basename(dir)} ${n}`)
  try {
    renameSync(dir, target)
    return { ok: true }
  } catch (error) {
    return { ok: false, why: `it could not be moved to the Trash: ${error instanceof Error ? error.message : String(error)}` }
  }
}

/** A folder Kehikot stopped using, to the Trash when nothing in it would be lost. */
export async function trashFolder(dir: string, deps: { git: Runner; cwds: Cwds; trash?: Trash }): Promise<{ outcome: 'removed' | 'kept' | 'gone'; why: string }> {
  if (!isFolder(dir)) return { outcome: 'gone', why: '' }
  const why = await unusedKept(dir, deps.git, deps.cwds)
  if (why) return { outcome: 'kept', why }
  const moved = await (deps.trash ?? moveToTrash)(dir)
  return moved.ok ? { outcome: 'removed', why: '' } : { outcome: 'kept', why: moved.why }
}

/** The packages an idle worktree may lose: its own `node_modules`, ignored and with nothing tracked in it. What went, or null. */
export async function pruneIdlePackages(worktree: string, git: Runner): Promise<string | null> {
  const packages = join(worktree, 'node_modules')
  if (!isFolder(packages)) return null
  const ignored = await git(['git', '-C', worktree, 'check-ignore', '-q', 'node_modules'])
  if (!ignored.ok) return null
  const tracked = await git(['git', '-C', worktree, 'ls-files', '--', 'node_modules'])
  if (!tracked.ok || tracked.out.trim()) return null
  rmSync(packages, { recursive: true, force: true })
  return 'node_modules'
}
