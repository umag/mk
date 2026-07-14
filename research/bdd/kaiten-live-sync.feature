# Scenario specs harvested from the may-kaiten-live-sync lifecycle. Like the other research/bdd/
# files these are executable-shaped SPECS (no step runner) — the runnable core live-sync path lives
# in e2e/persistence.spec.ts + e2e/auth.spec.ts. These capture the edge cases that were only found
# in code review (each resolved by adding logic) so a future contributor can wire them as e2e/store
# tests. See docs/decisions/0001..0005 for the "why".

Feature: Live sync survives a session expiry / login-elsewhere
  As a user on more than one device
  I want the live board to keep updating after re-authenticating
  So that logging in elsewhere doesn't silently kill live sync on my other tab
  # anti-pattern: EventSource does NOT auto-retry a 401 (docs/decisions/0003)

  Scenario: Re-auth re-arms the live stream
    Given tab A is logged in with a live /api/events stream open
    When a second login elsewhere revokes tab A's session
    And tab A re-authenticates through the login gate
    Then tab A's live stream is re-established
    And a change made by another client appears in tab A without a reload

Feature: First-boot seed never leaves an empty canvas
  As a first-time or multi-device user
  I want my initial boards to survive first launch
  So that a seed race or a transient network blip can't wipe my canvas
  # two CRITICALs: seed-race clobber + non-409 seed-failure clobber (docs/decisions/0004)

  Scenario: Concurrent first-boot seed race converges
    Given a brand-new empty server
    When two tabs boot against it concurrently and both attempt to seed
    Then exactly one seed wins and the other adopts it
    And both tabs show the same non-empty board set

  Scenario: A failed seed drops to in-memory-only, never an empty canvas
    Given a brand-new empty server
    When a tab's seed PUT fails transiently (network / 5xx)
    Then the tab stays in-memory with its seeded world intact
    And the sync dot shows offline
    And no live-sync reconcile ever replaces the world with the empty server

Feature: The open detail sheet reflects remote edits without stealing focus
  As someone viewing a card's detail while a collaborator edits it
  I want the sheet to update live but not interrupt my own typing
  # HIGH: detail sheet is not store-subscribed (docs/decisions/0002 + refreshIfOpen)

  Scenario: Remote comment refreshes an open, idle sheet
    Given tab B has a card's detail sheet open and is NOT typing in a field
    When tab A adds a comment to that card
    Then tab B's open sheet shows the new comment without a reload

  Scenario: A remote update does not clobber an in-progress edit
    Given tab B is mid-edit in the card's notes field
    When a remote update to that card arrives
    Then tab B's in-progress text is preserved (the rebuild is skipped while a field is focused)

  Scenario: A remote delete force-closes the open sheet
    Given tab B has a card's detail sheet open
    When tab A deletes that card
    Then tab B's detail sheet force-closes (even mid-edit)

Feature: moveColumn is not corrupted by a remote reorder mid-drag
  As someone dragging a column while a collaborator reorders the same board
  I want my drop to move the column I grabbed, not whatever now sits at its old index
  # HIGH: dnd captured a positional index; identity (columnId) is drag-safe (docs/decisions/0004)

  Scenario: A mid-drag remote reorder doesn't move the wrong column
    Given a column drag started on column C (its identity captured at pointerdown)
    When a remote op reorders the board so C is no longer at its original index
    Then dropping the drag moves C by identity
    And never the column now sitting at C's old index
