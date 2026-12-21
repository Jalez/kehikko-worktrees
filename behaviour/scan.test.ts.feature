Feature: Worktrees scan

  @UC-WORKTREES-6
  Scenario: I scan a project
    When I scan a project
    Then linked worktrees appear without the main checkout

  @UC-WORKTREES-7
  Scenario: I turn off automatic cleanup
    When I turn off automatic cleanup
    Then merged worktrees wait for manual cleanup

  @UC-WORKTREES-8
  Scenario: I configure a quiet period
    When I configure a quiet period
    Then automatic cleanup respects it

  @UC-WORKTREES-9
  Scenario: I scan worktrees created elsewhere
    When I scan worktrees created elsewhere
    Then cleanup leaves them alone

  @UC-WORKTREES-10
  Scenario: I request removal with unshared work
    When I request removal with unshared work
    Then untracked files and local commits survive

  @UC-WORKTREES-11
  Scenario: I finish a safe space
    When I finish a safe space
    Then its folder and local branch are removed

  @UC-WORKTREES-12
  Scenario: I retire a safe folder
    When I retire a safe folder
    Then it goes to the Trash

  @UC-WORKTREES-13
  Scenario: I reclaim ignored dependencies
    When I reclaim ignored dependencies
    Then tracked and untracked work survives

  @UC-WORKTREES-14
  Scenario: I measure worktree sizes with a queue available
    When I measure worktree sizes with a queue available
    Then measurement uses the queue
