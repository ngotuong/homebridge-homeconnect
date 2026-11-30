import { execFileSync } from 'node:child_process';

const run = (command, args) => execFileSync(command, args, { encoding: 'utf8' }).trim();
const git = (...args) => run('git', args);
const gh = (...args) => run('gh', args);
const repo = process.env.GITHUB_REPOSITORY;
if (!repo || repo === 'thoukydides/homebridge-homeconnect') throw new Error('Run in the Valve fork');

const tag = gh('api', 'repos/thoukydides/homebridge-homeconnect/releases/latest', '--jq', '.tag_name');
if (!/^v\d+\.\d+\.\d+$/.test(tag)) throw new Error(`Unexpected stable tag: ${tag}`);
git('fetch', 'https://github.com/thoukydides/homebridge-homeconnect.git', `refs/tags/${tag}`);
const upstream = git('rev-parse', 'FETCH_HEAD^{commit}');
try {
    git('merge-base', '--is-ancestor', upstream, 'HEAD');
    console.log(`${tag} is already included`);
    process.exit(0);
} catch { /* Upstream contains changes to merge. */ }

const branch = `updates/upstream-${tag}`;
const existing = JSON.parse(gh('pr', 'list', '--repo', repo, '--state', 'open', '--head', branch, '--json', 'number'));
if (existing.length) {
    console.log(`Update PR #${existing[0].number} already exists`);
    process.exit(0);
}
git('config', 'user.name', 'github-actions[bot]');
git('config', 'user.email', '41898282+github-actions[bot]@users.noreply.github.com');
git('checkout', '-b', branch);
try {
    git('merge', '--no-edit', upstream);
} catch {
    const conflicts = git('diff', '--name-only', '--diff-filter=U');
    git('merge', '--abort');
    const title = `Upstream ${tag} needs conflict resolution`;
    const issues = JSON.parse(gh('issue', 'list', '--repo', repo, '--state', 'open', '--json', 'title'));
    if (!issues.some(issue => issue.title === title)) {
        gh('issue', 'create', '--repo', repo, '--title', title,
            '--body', `Automatic merge stopped. Resolve these files and run Valve checks before release:\n\n${conflicts}`);
    }
    throw new Error(`Merge conflict for ${tag}`);
}
git('push', 'origin', `${branch}:${branch}`);
gh('pr', 'create', '--repo', repo, '--base', 'valve', '--head', branch,
    '--title', `Update HomeConnect to ${tag}, preserving Dishwasher Valve`,
    '--body', `Imports stable upstream ${tag}. Review the Valve lifecycle and read-only changes before merging. After merge, run “Dishwasher Valve checks and release” on valve to test and publish an approved package.`);
// PRs created with GITHUB_TOKEN do not trigger another workflow automatically.
gh('workflow', 'run', 'valve.yml', '--repo', repo, '--ref', branch);
