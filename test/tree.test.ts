import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { ID } from '../manifest.ts'
import { markProject } from '../worktrees/machine.ts'

/**
 * The one thing this module keeps in a project, its `seen.json` mark, is the whole project's: on the tree of spaces
 * it is Root's, `.kehikot/modules/worktrees/`. The flat `.kehikot/worktrees/` moves there once and is kept.
 */

const home = mkdtempSync(join(tmpdir(), 'kehikko-worktrees-tree-'))
afterAll(() => rmSync(home, { recursive: true, force: true }))
let n = 0
const project = () => {
  const dir = join(home, `p${n++}`)
  mkdirSync(dir, { recursive: true })
  return dir
}
/** What the host's own move leaves: Root's switch, `modules/host/space.json`. */
const moveToTree = (dir: string) => {
  mkdirSync(join(dir, '.kehikot', 'modules', 'host'), { recursive: true })
  writeFileSync(join(dir, '.kehikot', 'modules', 'host', 'space.json'), '{}')
}
const seenAt = (file: string) => (JSON.parse(readFileSync(file, 'utf8')) as { seenAt: number }).seenAt

describe('on the tree of spaces', () => {
  test('the flat mark moves to Root once, the next mark is Root’s, and the old folder is kept as it was', () => {
    const dir = project()
    markProject(dir, 1, ID)
    const flat = join(dir, '.kehikot', 'worktrees', 'seen.json')
    expect(seenAt(flat)).toBe(1)
    moveToTree(dir)

    markProject(dir, 2, ID)
    const root = join(dir, '.kehikot', 'modules', 'worktrees')
    expect(seenAt(join(root, 'seen.json'))).toBe(2)
    expect(existsSync(join(root, 'moved.json'))).toBe(true)
    expect(seenAt(flat)).toBe(1)
  })

  test('a project with nothing to move is marked in Root from the start, never the flat folder', () => {
    const dir = project()
    moveToTree(dir)
    markProject(dir, 3, ID)
    expect(seenAt(join(dir, '.kehikot', 'modules', 'worktrees', 'seen.json'))).toBe(3)
    expect(existsSync(join(dir, '.kehikot', 'worktrees'))).toBe(false)
  })

  test('a Root folder that already holds something without the switch is left alone', () => {
    const dir = project()
    markProject(dir, 1, ID)
    moveToTree(dir)
    mkdirSync(join(dir, '.kehikot', 'modules', 'worktrees'), { recursive: true })
    writeFileSync(join(dir, '.kehikot', 'modules', 'worktrees', 'seen.json'), '{"seenAt":0}')
    markProject(dir, 5, ID)
    expect(seenAt(join(dir, '.kehikot', 'modules', 'worktrees', 'seen.json'))).toBe(0)
  })
})
