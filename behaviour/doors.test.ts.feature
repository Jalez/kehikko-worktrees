Feature: Worktrees doors

  @UC-WORKTREES-3
  Scenario: I toggle automatic cleanup
    When I toggle automatic cleanup
    Then this machine remembers my choice

  @UC-WORKTREES-4
  Scenario: I open a worktree
    When I open a worktree
    Then only a scanned worktree can open

  @UC-WORKTREES-5
  Scenario: an agent lists worktrees
    When an agent lists worktrees
    Then the report includes group information
