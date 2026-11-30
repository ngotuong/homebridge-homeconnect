# Dishwasher Valve updates

The `valve` branch contains the upstream plugin plus Dishwasher Valve changes.

`Check HomeConnect upstream` checks stable releases daily at approximately 06:23 Vietnam time. It creates an update PR when a new release merges cleanly. Conflicts create an issue instead. Update branches also get an explicit test run because a PR created using the Actions token does not trigger PR workflows automatically.

Review and merge the update PR. In Actions, run `Dishwasher Valve checks and release` on the `valve` branch and select `approve_release`. The workflow builds and tests that exact commit before publishing a release containing the plugin `.tgz` and `SHA256SUMS`.

Scheduled workflows need to be enabled in the fork. GitHub can disable scheduled workflows in inactive public repositories. Workflow failures and issues appear in GitHub notifications according to your account preferences.

The published package is ready for installation on Raspberry Pi. Raspberry Pi deployment requires a separately configured local connection, idle check, backup, child-bridge restart and rollback. Release approval currently publishes a package only. It does not install or restart Homebridge.

The standard Homebridge plugin Update button installs the official upstream package, which does not contain these Valve changes.
