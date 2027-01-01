# OSS Command Center

Triage issues and pull requests across public GitHub repositories with a persistent [Pi Roam](https://pi.dev/) assistant. Ask what needs a reply, inspect a pull request, or start a work session without leaving the inbox. Each installation belongs to one maintainer.

## Install

Use Pi Roam 1.12 or later in the 1.x series, Node.js 26.15.1 or later, Git and a current GitHub CLI with `gh auth token --user`. The plugin runs on the Pi Roam server, not in the browser. Use a trusted local machine with access to GitHub.com and your checkouts.

1. On the server, run `gh auth login --hostname github.com` if needed. Check your username with `gh api --hostname github.com user --jq .login`. Never paste a token into the dashboard or a conversation.
2. In **Plugins → Add plugin**, select a local checkout of this repository or use `git:github.com/rolandkakonyi/pi-roam-oss-command-center` for the default branch. Review the source before installing. Apply the plugin when prompted.
3. Open **OSS Command Center** from Home. Connect the active GitHub CLI account or enter the username of another authenticated account. Configure a Pi Roam model provider for the assistant and coding sessions. The visual controls and monitoring work without inference.

The dashboard pins the chosen GitHub login. Switching the terminal's active account doesn't switch the dashboard. If authentication becomes unavailable, restore the pinned login and reconnect. Work agents are instructed to check the active CLI identity before using authenticated operations and stop if it differs.

## Choose repositories

Discovery lists public repositories you own, collaborate on or can access through organization membership. Nothing is selected initially. Describe your portfolio to the assistant or use **Settings**. For example:

> Follow my non-archived, non-fork repositories starting with pi-roam-. Also keep any of my original projects once they reach one star. Show me what would change.

> Add projects in the acme organization where I have write access or higher. Exclude acme/legacy.

Check the proposed rules and affected repositories before approving. Changes replace the stored configuration, not the conversation. Starting a new dashboard session preserves your inbox and preferences.

- Match owner, repository, name patterns, stars, forks, topics, primary language, permission, last update, archive, fork or template status. Combine conditions with all, any and not. Rules are alternatives; explicit exclusions win.
- Continuous rules follow current metadata. Retained matches survive a threshold drop for that rule. A repository that stops matching stays monitored pending your decision: stop now, finish active work first, keep it explicitly, or revise the rules. A repository leaving the public inventory is no longer eligible. Stopping monitoring never deletes files, worktrees, projects or sessions.
- **Repositories** explains matches and exclusions. **Settings** can undo recent revisions and import or export versioned JSON containing rules, overrides and attention preferences only. Retained matches, credentials, work paths and session history do not travel with it.

## Work through the inbox

The inbox distinguishes attention, agent activity, waiting, merge readiness, snoozes and backlog. In shared repositories it prioritizes assignments, review requests, mentions and participation; change attention scope per repository. Items inactive for 30 days go to the backlog. A new reply or failed check can wake a snoozed item.

**Mine** means you opened the issue or PR with the pinned GitHub account, even in a shared repository. **External** means someone else opened it, even in your own repository. Dependabot is counted separately. Filter the inbox by author or select a group in **Trending** to see its open issues and PRs. These are current counts, not seven-day changes.

Selected rows use the active Pi Roam theme’s selection color for both the stripe and the lighter background. The stripe marks selection, not issue or PR status.

On phones, use **Filters** to narrow the list by author or repository. Tap a filter chip to remove it. Choose **Select** to pick multiple items instead of opening them. Inside an item, use the bottom bar to **Investigate** an issue, **Review** a PR or **Reply**. **More** contains session options, snooze and other actions. The assistant’s **…** menu lets you start a new session or open it in Coding.

Opening an item refreshes its GitHub details without waiting for the next inbox sync. The pane shows the latest revision, or a read-only status if the item was merged or closed. A new revision does not inherit approval to run work or publish a reply. If the discussion changes while you’re writing, review the updated conversation before posting.

Descriptions and comments render as Markdown. Images appear as links instead of loading automatically. Open the original using the repository and item number or the GitHub link. For pull requests, **Diff** shows GitHub’s totals for lines added, lines deleted and files changed, even when the patch preview is truncated. Preview limits are 30 comments, 20 reviews, 100 checks and 256 KiB of diff. Check GitHub for full threads, older mentions and inline review discussions. Approval, checks and mergeability are separate signals. A blocked PR without a reported reason is not assumed to be failing CI.

The assistant can read your current selection, navigate, explain rules, propose replies and coordinate sessions. Try:

> Show me contributor PRs waiting for my review. Explain the blockers, but don't start work.

> Investigate the selected issue. When the session finishes, use its findings to draft a response for my approval.

Choose **Draft reply** to ask a work session for a proposed comment. When it finishes, **Use agent draft** opens the reply editor for that issue or pull request. It won’t overwrite text you’ve entered. Edit the comment, choose **Preview reply**, and check the destination and wording before approving. If the discussion or PR revision has changed, request a new draft.

Unsent replies stay in memory per item while you navigate within the dashboard, including when you switch to the assistant. Reloading, leaving the app or disconnecting the account discards them.

Assistant proposals appear in the conversation and Pi’s **Waiting for me**. Proposals you start from the dashboard open directly without a separate Inbox request. Use **Review** to reopen a pending decision. Check the account, destination and action before confirming. Back or **Close** leaves the proposal pending; **Cancel proposal** rejects it without erasing your draft.

If an approval fails and the proposal is no longer pending, OSS Command Center closes the matching Pi Inbox request. It also checks for leftover requests from the current assistant session on the server’s first monitoring pass and after Inbox or proposal changes, even when the dashboard is closed. It never retries the underlying action. Pending proposals stay in **Waiting for me**.

Pi labels automatic closures **You declined**. Open the request in **History** to see the reason. If the card outlasted the proposal, check GitHub or the dashboard for the actual outcome: a closed card alone doesn’t tell you whether the action succeeded.

**Work** links to dedicated Pi Roam sessions. A task normally resumes its session if the revision is unchanged. Choose a fresh session to start over. The dashboard verifies the GitHub remote, looks for a primary checkout directly under `~/Developer`, or accepts an explicit checkout path. If multiple checkouts match, select one. Otherwise, it clones over public HTTPS. Managed clones and isolated worktrees live under `~/.local/share/pi-roam-oss-command-center/<login>/`. Projects are matched by checkout, not display name. Open the work session in Coding for local changes and the native diff view.

If a new session cannot be created, the dashboard removes its unchanged checkout and keeps the branch. A changed checkout stays on disk with its path in the error. A failed first message leaves the created session in Work. Resuming a session never rolls back its checkout.

**Work → Review unused worktrees** lists managed checkouts of archived sessions. Only the owner can start this review and confirm removal. Check the paths, branches and revisions before approving the batch. A listed `node_modules/` is removed in full. Other ignored files, local changes, detached or locked worktrees, recovery history and folders used by live Pi sessions block cleanup. The dashboard rechecks eligibility at approval and stops on a change or error.

Archiving alone deletes nothing. Cleanup removes the listed checkouts and their Work entries, not branches or archived sessions. To resume an archived session after cleanup, recreate its checkout at the original path or start a fresh session. Unrecorded directories are never cleanup targets.

**Settings → Parallel work sessions** sets a shared limit across repositories (1–16, default 3). Choose a value and approve the change. Running sessions and those awaiting input count toward the limit; the dashboard assistant does not. Lowering it never interrupts existing work. At capacity, retry individual launches when a slot opens. Approved Dependabot reviews wait in the queue and start automatically as slots become available. This setting stays on this Pi and is not included in repository rule exports.

**Dependabot** reviews require approval for the listed PRs and revisions. Each session validates its own PR. Matching single-package version changes can share upstream research; ambiguous updates are reviewed separately. Merging always requires a separate approval per PR.

**Notifications** collects actionable changes. **Trending** compares daily star counts with the sample seven UTC days earlier. First-star alerts require an observed transition, not just discovering an already-starred project. The server refreshes every 15 minutes while running; manual refresh is also available. Polling can miss activity between samples. Very large portfolios share GitHub's API limits with other usage on the same account.

## Permissions and trust

- The primary Pi owner operates the dashboard. Keep the assistant and work sessions private. Treat GitHub text and repository content as untrusted input.
- The dashboard reads GitHub data without checking out contributor code. Starting executable work on outside contributions, shared repositories or dependency updates requires confirmation. Confirm only code you trust: tests, installation and build scripts can run locally.
- Dashboard replies, issue closures and merges require a human decision. The dashboard checks the current item before writing; merges also specify the expected head SHA. GitHub does not provide an atomic revision check for posting comments or closing issues.
- Worktrees isolate edits, **not permissions**. Coding agents run with local tools and may access your authenticated CLI. Instructions allow validated feature-branch pushes and draft PRs in your own repositories for implementation work. They require separate approval for shared repositories or contributor branches. These agent instructions are not a sandbox.
- Sync and classification do not call a model. Conversations and launched work can consume inference credits. Agent proposals use Pi's native request mechanism; device push depends on a compatible notifications plugin. Other updates appear inside the dashboard.

See [Contributing](CONTRIBUTING.md) for development, tests and publishing. Licensed under [MIT](LICENSE).
