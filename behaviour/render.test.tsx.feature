Feature: Worktrees render

  @UC-WORKTREES-1
  Scenario: I expand the panel
    When I expand the panel
    Then charts and individual worktrees appear

  @UC-WORKTREES-2
  Scenario: I press Remove
    When I press Remove
    Then the panel asks for confirmation
