# Worktrees

A [Kehikot](https://github.com/Jalez/kehikko) module: every git worktree of your projects, what each
takes on the disk and where its pull request stands, removed by itself once its work is merged — and,
while it is on a kehikko, agent sessions kept working in worktrees.

## What it shows

Three shadcn charts (Recharts, through `kehikot-module-protocol/client/ui/chart`):

- **By project** (or by repository): the disk worktrees take, stacked reclaimable, kept and active.
- **Reclaimable**: a doughnut of reclaimable (merged and safe), kept and active.
- **Biggest**: the largest worktrees.

A short container shows the three tiles as words and one thin bar; a tall one adds the list of every
worktree. The footer says `N worktrees · X GB · Y GB reclaimable`, with **Clean up merged** beside it.

## The cleanup

Only a worktree **Kehikot made** for a space is ever removed: the host says which (`checkouts.list`,
protocol 2.127.0). Any other is listed, with what it takes, and never touched.

One is removed (by itself when **Clean up merged worktrees automatically** is on, the default, once it has
been quiet for the wait picked in the header — an hour unless you change it — or on **Clean up merged**)
only when its work is merged — the tracker says so and either its HEAD is in the merged target
(`git merge-base --is-ancestor`) or the head the tracker recorded is exactly its HEAD (a squash or rebase
merge) — and SAFETY holds: no uncommitted or untracked changes (ignored files do not count), no unpushed
commits, not locked, and no process — an agent session above all — has its working directory inside it.
Then `git worktree remove` (never `--force`, never `rm`) and `git branch -D` for its local branch. A main
checkout is never touched; a remote branch is never deleted. Every removal is logged in
`~/Library/Application Support/Kehikot/worktrees/removed.jsonl`.

It provides **`checkouts.keeper`**: Kehikot asks it, on the person's press, to remove a worktree when they
Finish its space (folder and branch) or press Remove on its quiet-work line (folder only), and to move a
folder Kehikot stopped using to the Trash. Every ask is held to SAFETY and answered with what was kept and
why. Other modules read sizes from it; nothing removes on an agent's word.

A worktree Kehikot made that has been quiet for two weeks may lose its ignored `node_modules` (one install
brings it back); never a tracked or untracked file.

## Guards

On a kehikko it is placed on, it declares (protocol 2.78.0):

- an **edit guard** refusing file edits in a repository's main checkout and under Kehikot's installed
  modules, with how to make a worktree;
- a **shell guard** refusing `bun run register`.

## Working on it

```
bun install
bun test && bun run typecheck
bun run check:rows
./run.sh            # on PREFERRED_PORT (8150), or $PORT
```
