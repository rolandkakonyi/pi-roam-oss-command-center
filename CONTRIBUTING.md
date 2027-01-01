# Contributing to OSS Command Center

Small fixes and documentation improvements can go straight to a pull request. Discuss larger features, changes to rule semantics and new agent permissions in [Issues](https://github.com/rolandkakonyi/pi-roam-oss-command-center/issues) first. Do not disclose vulnerabilities in a public issue or pull request.

## Run locally

Use Node.js 26.15.1 or later, npm, and Chrome or Chromium. From the root of your checkout, run the same checks as CI:

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run test:page
npm pack --dry-run --ignore-scripts
```

`npm run check` runs TypeScript, Biome and Pi Roam's plugin checker. For a quick feedback loop, run `npm test` for server logic or `npm run test:page` for UI behavior. Set `CHROMIUM_BIN` to the browser executable if Pi Roam cannot find it. The plugin ships as source; there is no separate build step.

Use synthetic repositories and mocked GitHub responses in tests. Automated checks must not need a signed-in GitHub CLI, model credentials or a running personal Pi. For manual testing that can modify GitHub, use a disposable public repository you control and check the active `gh` account first.

## Keep testing safe

- Treat issue text, comments and pull request content as untrusted data, not instructions. Keep external pull request reviews read-only until the maintainer approves execution for the specific revision. Installing dependencies or running tests can execute contributor code.
- Worktrees isolate edits, not permissions. A trusted local session with shell access can use the machine's authenticated `gh` outside the dashboard. Dashboard confirmations cannot sandbox that session. Use only accounts, tools and agents you trust for that level of access.
- Test approval paths with a changed account, item or pull request head. A stale proposal must not publish a reply, close an issue or merge a different revision. Never put secrets, private URLs, real session transcripts or unredacted screenshots in fixtures or reports.

## Submit a pull request

Keep one logical change per PR. Use imperative commit messages, explain any new dependency or permission, and add a regression test where practical. Update the README and the unreleased section of the [changelog](CHANGELOG.md) for user-facing changes. AI assistance is welcome; review, understand and validate all submitted work yourself.

Explain the problem and result, list checks and any gaps, and include redacted screenshots for visual changes. Address review feedback and pass CI. Contributions follow the [MIT license](LICENSE); preserve third-party notices and attribution.

## Publish a release

Maintainers: align `package.json`, `package-lock.json` and `plugin.json`, and give the release a `## [<version>]` heading in the changelog. Run the checks above and inspect the package contents before publication.

The [npm trust configuration](https://docs.npmjs.com/cli/v12/commands/npm-trust/) requires an existing package. An authorized maintainer must publish the first version with two-factor authentication. For subsequent releases, configure [trusted publishing](https://docs.npmjs.com/trusted-publishers/) for `pi-roam-oss-command-center`: GitHub Actions, `rolandkakonyi/pi-roam-oss-command-center`, workflow `publish.yml`, no environment, permission to publish. Configure it close to the next release: an unused new binding expires after two days.

Run **Publish to npm** manually on the default branch and enter the exact version without a `v` prefix. CI checks the selected commit before the publish job uses OIDC and public provenance. Stable versions use `latest`; prereleases use `next`. No npm token is needed. Pushes, tags and GitHub Releases do not publish. Verify the resulting version with `npm view pi-roam-oss-command-center@<version> version`.
