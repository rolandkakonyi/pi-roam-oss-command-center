# Changelog

## [Unreleased]

### Added

- Review unused worktrees in Work and confirm removal of eligible archived checkouts without deleting branches or sessions.
- Filter and select inbox items on phones, read discussions above the action bar and keep unsent replies while navigating.
- Review proposals in one sheet with action-specific confirmations and see the destination in Pi’s Inbox.
- Refresh individual issue and PR details on open and show a read-only status for closed or merged items.
- Read Markdown discussions in the inbox, open items from their repository links and see full PR line and file counts beside Diff.
- Set a shared parallel work session limit in Settings and see active and queued work against it in Work.
- Filter the inbox by author and compare your open issues and PRs with external contributions in Trending. Dependabot updates are counted separately.

### Fixed

- Roll back unchanged new worktrees when session creation fails. Keep the session and checkout if only the first message fails.
- Use the theme’s selection color rather than its information color for the selected inbox row stripe.
- Clear leftover OSS Command Center approvals from the current assistant session, including late arrivals, without repeating the action.
- Move failed approvals out of Pi’s **Waiting for me** when the proposal is no longer pending and show the reason in **History**.

## [0.1.0]

### Added

- Discover public GitHub repositories with the GitHub CLI and preview which repositories match your inclusion rules.
- Triage issues, pull requests and Dependabot updates across repositories in Pi Roam.
- Coordinate work in dedicated sessions and review proposed actions before posting replies, closing issues or merging pull requests.
