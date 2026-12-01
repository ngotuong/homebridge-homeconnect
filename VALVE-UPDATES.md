# Dishwasher Valve updates

The `valve` branch contains the upstream plugin plus Dishwasher Valve changes.

`Check HomeConnect upstream` checks stable releases daily at approximately 06:23 Vietnam time. It creates an update PR when a new release merges cleanly. Conflicts create an issue instead. Update branches also get an explicit test run because a PR created using the Actions token does not trigger PR workflows automatically.

Review and merge the update PR. In Actions, run `Dishwasher Valve checks and release` on the `valve` branch and select `approve_release`. The workflow builds and tests that exact commit before publishing a release containing the plugin `.tgz` and `SHA256SUMS`.

Scheduled workflows need to be enabled in the fork. GitHub can disable scheduled workflows in inactive public repositories. Workflow failures and issues appear in GitHub notifications according to your account preferences.

The published package can be installed using the private deployment repository at `https://github.com/ngotuong/homeconnect-deploy`. Its `Deploy approved Dishwasher Valve` workflow accepts the published release tag. Leave `check_only` enabled to verify readiness, or disable it to approve installation while the dishwasher is idle. The Pi updater verifies the checksum, saves a local backup, restarts only the HomeConnect child bridge and checks Valve health. A failed installation or health check attempts to restore the saved plugin.

The Pi runner is registered only to the private deployment repository. Public fork workflows run on GitHub-hosted machines. Publishing a package and installing it are separate approvals.

The standard Homebridge plugin Update button installs the official upstream package, which does not contain these Valve changes.
