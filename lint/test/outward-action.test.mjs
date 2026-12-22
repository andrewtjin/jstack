import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const hookPath = fileURLToPath(new URL('../bin/outward-action-hook.mjs', import.meta.url));

const allowed = { code: 0, stderr: '', stdout: '' };

// These tests judge the core rules, whatever setup the checkout they run in has.
const coreAlone = { ...process.env, JSTACK_SETUP: '' };

const trailer = 'Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>';

const generatedWith = '\u{1F916} Generated with [Claude Code](https://claude.com/claude-code)';

function hookOnInput(input) {
  const run = spawnSync(process.execPath, [hookPath], { input, encoding: 'utf8', env: coreAlone });
  return { code: run.status, stderr: run.stderr, stdout: run.stdout };
}

function hook(tool_name, tool_input, cwd = process.cwd()) {
  return hookOnInput(JSON.stringify({ hook_event_name: 'PreToolUse', tool_name, tool_input, cwd }));
}

function bash(command, cwd) {
  return hook('Bash', { command }, cwd);
}

function powershell(command) {
  return hook('PowerShell', { command });
}

function runpod(tool, tool_input) {
  return hook(`mcp__plugin_runpod_runpod__${tool}`, tool_input);
}

function assertAsks(run, reason, label) {
  assert.deepEqual([run.code, run.stderr], [0, ''], label);
  const { hookEventName, permissionDecision, permissionDecisionReason } = JSON.parse(run.stdout).hookSpecificOutput;
  assert.deepEqual([hookEventName, permissionDecision], ['PreToolUse', 'ask'], label);
  assert.match(permissionDecisionReason, reason, label);
}

function assertBlocked(run, message, label) {
  assert.deepEqual([run.code, run.stdout], [2, ''], label);
  assert.match(run.stderr, message, label);
}

function folderWith(t, files) {
  const folder = mkdtempSync(join(tmpdir(), 'outward action '));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text);
  return folder;
}

test('a push that cannot be undone is put to the user however git is written', () => {
  const pushes = [
    'git push --force',
    'git push --force origin main',
    'cd repo && git push --force -u origin feat',
    'git -C ../repo push --force',
    'git -c push.default=current push --force',
    'git --no-pager -C "C:/All Files/repo" push --force origin HEAD',
    'rtk git push --force',
    'rtk proxy git push --force',
    'timeout 60 git push --force',
    'GIT_SSH_COMMAND="ssh -i key" git push --force',
    'git add -A && git commit -m "x" && git push --force',
    'git fetch\ngit push --force',
    '/usr/bin/git push --force',
    'git.exe push --force',
    'git push --force 2>&1 | tail -3',
    'if git diff --quiet; then git push --force; fi',
    'echo $(git push --force)',
    'echo ${#files[@]}; git push --force',
    'sync() { git push --force; }',
    'git push --force origin HEAD@{upstream}',
  ];
  for (const command of pushes) assertAsks(bash(command), /^outward-action: this command overwrites or deletes history on a remote\. What cannot be undone on GitHub needs your word\.$/, command);
  for (const command of ['git push --force; if ($?) { echo done }', '& git push --force', 'git -C "C:\\repo\\" push --force', "Set-Content notes.txt @'\nx\n'@; git push --force", "git add -A; git commit -m 'x'; git push --force", 'if ($ok) { git push --force }']) assertAsks(powershell(command), /overwrites or deletes history on a remote/, command);
});

test('a command that only mentions such a push is let through', () => {
  const mentions = [
    'git stash push -m "wip"',
    'git commit -m "push the button"',
    'git commit -m "fix; git push --force fails on CI"',
    "git commit -m 'retry && git push --force'",
    'git commit -m "say \\"hi\\"; git push --force later"',
    'git commit -m "fit the 5\\" disk; git push --force later"',
    'git log --grep push',
    'git config push.default current',
    'echo "git push --force"',
    'grep -rn "git push --force" docs',
    "cat > deploy.sh <<'EOF'\ngit push --force origin main\nEOF",
    'cat <<-EOF > notes.txt\n\tthen run\n\tgit push --force\n\tEOF',
    'git commit -m "$(cat <<\'EOF\'\nDocument the release\n\ngit push --force origin main\nEOF\n)"',
    '# git push --force comes later\nls',
  ];
  for (const command of mentions) assert.deepEqual(bash(command), allowed, command);
  assert.deepEqual(powershell("Set-Content notes.txt @'\nDon't forget:\ngit push --force origin main\n'@"), allowed);
  assert.deepEqual(powershell('Set-Content notes.txt @"\nSay "go":\ngit push --force origin main\n"@'), allowed);
  assert.deepEqual(powershell('git commit -m "fit the 5`" disk; git push --force later"'), allowed);
});

test('opening or merging a pull request is put to the user, and reading one is not', () => {
  assertAsks(bash('gh pr create --title "Add import" --body "First cut."'), /runs gh pr create\. What cannot be undone on GitHub needs your word\.$/);
  assertAsks(bash('gh pr merge 12 --squash'), /runs gh pr merge/);
  assertAsks(bash('git push --force -u origin feat && gh pr create --fill'), /overwrites or deletes history on a remote and runs gh pr create/);
  for (const command of ['gh pr view 12', 'gh pr list', 'gh pr checks 12 --watch', 'gh pr diff 12', 'gh issue list', 'gh api repos/o/r/pulls']) assert.deepEqual(bash(command), allowed, command);
});

test('publishing a package is put to the user', () => {
  for (const command of ['npm publish', 'npm publish --access public', 'cd pkg && pnpm publish', 'cargo publish', 'uv publish']) assertAsks(bash(command), /publishes with \w+\. Publishing a package needs your word\.$/, command);
  for (const command of ['npm run build', 'npm view left-pad', 'npm pack', 'ls publish', 'grep publish package.json', 'node publish.js']) assert.deepEqual(bash(command), allowed, command);
});

test('a line two rules ask about is put to the user once, with what each rule needs', () => {
  assertAsks(bash('git push --force origin main && npm publish'), /^outward-action: this command overwrites or deletes history on a remote and publishes with npm\. What cannot be undone on GitHub needs your word\. Publishing a package needs your word\.$/);
});

test('starting billable RunPod compute is put to the user', () => {
  const billable = /starts billable RunPod compute\. .*hourly price/;
  for (const tool of ['create-pod', 'create-endpoint', 'create-cluster', 'create-network-volume', 'create-global-volume', 'deploy-hub-repo']) assertAsks(runpod(tool, { body: {} }), billable, tool);
  assertAsks(runpod('pod-action', { id: 'p1', body: { action: 'start' } }), billable);
  for (const command of ['runpodctl create pod --gpuType "RTX 4090"', 'runpodctl pod create --name x', 'runpodctl start pod p1', 'runpodctl resume pod p1']) assertAsks(bash(command), billable, command);
});

test('stopping or reading RunPod compute is never held up', () => {
  for (const action of ['stop', 'terminate', 'restart']) assert.deepEqual(runpod('pod-action', { id: 'p1', body: { action } }), allowed, action);
  for (const tool of ['list-pods', 'get-pod', 'delete-pod', 'stream-pod-logs', 'exec-pod', 'update-pod']) assert.deepEqual(runpod(tool, { id: 'p1' }), allowed, tool);
  assert.deepEqual(runpod('pod-action', undefined), allowed);
  for (const command of ['runpodctl stop pod p1', 'runpodctl get pod', 'runpodctl remove pod p1', 'runpodctl send data.tar']) assert.deepEqual(bash(command), allowed, command);
});

test('attribution in the text a git or gh command writes is blocked, and the line is named', () => {
  const body = `gh pr create --title "Add import" --body "$(cat <<'EOF'\n## Summary\nAdds the importer.\n\n${generatedWith}\nEOF\n)"`;
  assertBlocked(bash(body), /^outward-action: Bash blocked\.[^]*credits a code-generation tool: ".*Generated with \[Claude Code\].*"\. Remove the line/);
  assertBlocked(bash(`git commit -m "Add import" -m "${trailer}"`), /credits a code-generation tool/);
  assertBlocked(bash('gh issue comment 5 --body "Generated with Claude Code"'), /credits a code-generation tool/);
  assertBlocked(bash(`git -C repo tag -a v1 -m "v1\n\n${trailer}"`), /credits a code-generation tool/);
  assertBlocked(powershell(`gh pr edit 3 --body @'\nBody.\n\n${generatedWith}\n'@`), /^outward-action: PowerShell blocked\./);
});

test('a command that reads or searches for attribution is let through', () => {
  for (const command of ['grep -rn "Co-Authored-By: Claude" .', 'git log --grep "Co-Authored-By: Claude"', `git log --format=%B | grep -c "${trailer}"`, 'gh pr view 3 --json body -q .body | grep "Generated with Claude Code"']) {
    assert.deepEqual(bash(command), allowed, command);
  }
});

test('an em dash in the text a gh command writes is blocked, and in a commit it is left to the commit hook', () => {
  assertBlocked(bash('gh pr create --title "Add import \u2014 first cut" --body "x"'), /^outward-action: Bash blocked\.[^]*has an em dash\. Write a period, a semicolon or a comma/);
  assertBlocked(bash('gh issue create --title "Bug" --body "It fails \u2014 always."'), /em dash/);
  assert.deepEqual(bash('gh pr view 3 --json title -q .title | grep "\u2014"'), allowed);
  assert.deepEqual(bash('git commit -m "Add import \u2014 first cut"'), allowed);
});

test('a body file a gh command sends is read and judged like inline text', (t) => {
  const folder = folderWith(t, { 'credit.md': `Summary.\n\n${generatedWith}\n`, 'dash.md': 'It fails \u2014 always.\n', 'clean.md': 'Summary.\n' });
  assertBlocked(bash('gh pr create --title "Add import" --body-file credit.md', folder), /credits a code-generation tool/);
  assertBlocked(bash(`gh pr create --title "Add import" --body-file="${join(folder, 'credit.md')}"`), /credits a code-generation tool/);
  assertBlocked(bash('gh issue comment 5 -F dash.md', folder), /em dash/);
  assertAsks(bash('gh pr create --title "Add import" --body-file clean.md', folder), /runs gh pr create/);
  assert.deepEqual(bash('gh issue comment 5 --body-file missing.md', folder), allowed);
});

test('only the text the git or gh command itself sends is judged', (t) => {
  const folder = folderWith(t, { 'body.md': 'Summary.\n' });
  const beside = [
    `git commit -q -m "Add the importer" && git log -1 --format=%B | grep -ciE 'co-authored|generated with|claude|anthropic' || echo clean`,
    `git tag -l && git log --format=%B | grep -icE 'claude|co-authored|generated with|anthropic'`,
    `grep -ciE 'co-authored|generated with|anthropic|\u2014' body.md; gh pr edit 3 --body-file body.md`,
    'git commit -m "Fix the cache \u2014 key on org" && gh pr comment 3 --body "@greptile-apps review"',
    `cat > fixture.txt <<'EOF'\n${trailer}\nEOF\ngit add -A && git commit -m "Add the fixture"`,
  ];
  for (const command of beside) assert.deepEqual(bash(command, folder), allowed, command);
  assertAsks(bash('if [ "$state" = CLEAN ]; then gh pr merge 12 --auto --squash; else echo "HOLD \u2014 not green yet"; fi'), /runs gh pr merge/);
});

test('text a heredoc carries into a git or gh command is judged as what that command sends', () => {
  assertBlocked(bash(`gh pr create --title "Fix" --body "$(cat <<'EOF'\nIt fails \u2014 always.\nEOF\n)"`), /em dash/);
  assertBlocked(bash(`git commit -F - <<'EOF'\nAdd import\n\n${trailer}\nEOF`), /credits a code-generation tool: "Co-Authored-By/);
  assertBlocked(powershell(`gh issue comment 5 --body @"\nIt fails \u2014 always.\n"@; Write-Host done`), /em dash/);
});

test('a body file the same command writes is judged by what the command writes, not by what is on disk', (t) => {
  const folder = folderWith(t, { 'pr-body.md': 'Summary.\n\nIt fails \u2014 always.\n' });
  assertAsks(bash(`cat > pr-body.md <<'EOF'\nSummary. It fails, always.\nEOF\ngh pr create --title "Fix" --body-file pr-body.md`, folder), /runs gh pr create/);
  assertBlocked(bash(`cat > new-body.md <<'EOF'\nSummary.\n\n${generatedWith}\nEOF\ngh pr create --title "Fix" --body-file new-body.md`, folder), /credits a code-generation tool/);
  assertBlocked(bash(`printf '%s\\n' "${generatedWith}" >attached.md; gh pr create --title "Fix" --body-file attached.md`, folder), /credits a code-generation tool/);
  assertBlocked(bash('echo "It fails \u2014 always." > said.md; gh issue comment 5 -F said.md', folder), /em dash/);
});

test('an ordinary push passes, since it can be undone', () => {
  const pushes = [
    'git push',
    'git push origin main',
    'git push -u origin feat',
    'cd repo && git add -A && git commit -m "x" && git push',
    'git -C ../repo push origin HEAD',
    'rtk git push',
    'git push --tags',
    'git push origin v1.2.0',
    'git push --all origin',
    'git push origin HEAD:refs/heads/feat',
    'git push -o ci.skip origin main',
    'git push -q -u origin feat 2>&1 | tail -3',
  ];
  for (const command of pushes) assert.deepEqual(bash(command), allowed, command);
  assert.deepEqual(powershell('git push -u origin feat; if ($?) { echo done }'), allowed);
});

test('a long option cut short the way git allows still counts, and a push option stuck to -o does not', () => {
  for (const command of ['git push --de origin feat', 'git push --dele origin feat', 'git push --mir origin', 'git push --pru origin', 'git push --force-w origin feat']) {
    assertAsks(bash(command), /overwrites or deletes history on a remote/, command);
  }
  const ordinary = ['git push -odeploy origin main', 'git push --porcelain origin main', 'git push --progress', 'git push --follow-tags', 'git push --push-option=ci.skip', 'git push --no-verify', 'git push --no-force origin main'];
  for (const command of ordinary) assert.deepEqual(bash(command), allowed, command);
});

test('a gh command is recognised under its other name and with the repository named first', () => {
  for (const command of ['gh pr new --fill', 'gh -R o/r pr merge 3', 'gh pr -R o/r create --fill', 'gh pr --repo o/r merge 3']) assertAsks(bash(command), /runs gh pr (?:create|merge)/, command);
  assertAsks(bash('gh issue -R o/r delete 5 --yes'), /runs gh issue delete/);
  assertAsks(bash('gh release delete-asset v1.2.0 tool.zip'), /runs gh release delete-asset/);
  for (const command of ['gh repo new me/skills --public', 'gh repo create me/skills --public=true']) assertAsks(bash(command), /creates a public repository/, command);
  assertAsks(bash('gh api -X=DELETE repos/o/r/git/refs/heads/old'), /deletes through gh api/);
  assertAsks(bash('gh repo sync me/fork --force'), /overwrites a branch with gh repo sync/);
  assertBlocked(bash('gh pr -R o/r comment 3 --body "Generated with Claude Code"'), /credits a code-generation tool/);
  for (const command of ['gh pr -R o/r view 3', 'gh repo sync me/fork', 'gh repo create me/skills --public=false', 'gh issue list --label delete']) assert.deepEqual(bash(command), allowed, command);
});

test('the same options on a git command that is not a push are no action', () => {
  for (const command of ['git branch -d old-branch', 'git branch -D old-branch', 'git clean -fd', 'git checkout -f main', 'git tag -d v1.0.0', 'git fetch --prune origin', 'git add -f dist', 'git stash push --force']) {
    assert.deepEqual(bash(command), allowed, command);
  }
});

test('each way a push can overwrite or delete on a remote is put to the user', () => {
  const pushes = [
    'git push -f',
    'git push --force origin main',
    'git push --force-with-lease origin feat',
    'git push --force-with-lease=feat:abc123 origin feat',
    'git push --force-if-includes --force-with-lease origin feat',
    'git push -uf origin feat',
    'git push origin +main',
    'git push origin +HEAD:main',
    'git push --mirror',
    'git push origin --delete old-branch',
    'git push -d origin old-branch',
    'git push origin :old-branch',
    'git push origin :refs/tags/v1.0.0',
    'git push --prune origin',
  ];
  for (const command of pushes) assertAsks(bash(command), /^outward-action: this command overwrites or deletes history on a remote\. What cannot be undone on GitHub needs your word\.$/, command);
});

test('deleting through gh, and changing who can see a repository, are put to the user', () => {
  for (const command of ['gh repo delete me/skills --yes', 'gh release delete v1.2.0 --yes', 'gh issue delete 5 --yes', 'gh label delete stale', 'gh secret delete NPM_TOKEN']) assertAsks(bash(command), /runs gh \w+ delete/, command);
  for (const command of ['gh api -X DELETE repos/o/r/git/refs/heads/old', 'gh api -XDELETE repos/o/r/releases/1', 'gh api --method delete repos/o/r/issues/comments/9']) assertAsks(bash(command), /deletes through gh api/, command);
  assertAsks(bash('gh repo edit me/skills --visibility public --accept-visibility-change-consequences'), /changes who can see a repository/);
  assertAsks(bash('gh repo edit me/skills --visibility=private'), /changes who can see a repository/);
  for (const command of ['gh repo create me/skills --private --source . --push', 'gh repo create me/skills', 'gh release create v1.2.0 --notes "First release"', 'gh repo edit me/skills --description "Tools"', 'gh issue create --title Bug --body "It fails."', 'gh label list', 'gh api repos/o/r/releases']) {
    assert.deepEqual(bash(command), allowed, command);
  }
});

test('other ways to publish through gh are put to the user, and reading through gh is not', () => {
  assertAsks(bash('gh repo create me/skills --public --source . --remote origin --push'), /creates a public repository/);
  assertAsks(bash('gh workflow run publish-npm.yml --ref main'), /runs gh workflow run/);
  for (const command of ['gh api repos/o/r/pulls -X POST -f title=Fix -f head=feat -f base=main', 'gh api -X PUT repos/o/r/pulls/12/merge', 'gh api --method=POST repos/o/r/pulls -f title=Fix', 'gh api repos/o/r/pulls -f title=Fix -f head=feat']) {
    assertAsks(bash(command), /writes a pull request through gh api/, command);
  }
  for (const command of ['gh api repos/o/r/pulls/12/comments', 'gh api -X GET repos/o/r/pulls -f state=open', 'gh api repos/o/r/issues -f title=Bug', 'gh workflow list', 'gh release view v1.2.0', 'gh repo view me/skills']) assert.deepEqual(bash(command), allowed, command);
});

test('a publish is seen past an option that takes a value, and a dry run or a help page is not an action', () => {
  for (const command of ['pnpm --filter @me/core publish', 'npm -w packages/core publish', 'yarn npm publish', 'poetry publish --build']) assertAsks(bash(command), /publishes with \w+/, command);
  for (const command of ['git push --force --dry-run origin main', 'git push --force --help', 'npm publish --dry-run', 'runpodctl pod create --help', 'gh pr create -h']) assert.deepEqual(bash(command), allowed, command);
});

test('a comment is not read as words, so a quote mark in one hides nothing', () => {
  assertAsks(bash("# don't forget CI\ngit push --force origin main\necho 'done'"), /overwrites or deletes history on a remote/);
  assertAsks(powershell("# the release branch\ngit push --force origin main\nWrite-Host 'ok'"), /overwrites or deletes history on a remote/);
  assertAsks(bash('git push --force origin feat#2'), /overwrites or deletes history on a remote/);
  assert.deepEqual(bash('ls # then git push --force; npm publish'), allowed);
});

test('a doubled backslash inside double quotes does not reopen the quote', () => {
  assert.deepEqual(bash('ls "C:\\\\Users\\\\" && echo "git push --force; npm publish"'), allowed);
});

test('a long command full of shift operators or with a huge heredoc word is read quickly', () => {
  for (const command of ['v = x << y\n'.repeat(18000), `cat <<${'a'.repeat(200000)}`, `echo @'\n`.repeat(18000)]) {
    const started = Date.now();
    assert.doesNotMatch(bash(command).stderr, /tooling fault/);
    assert.ok(Date.now() - started < 5000, `took ${Date.now() - started} ms`);
  }
});

test('a fault in the text blocks before the action is asked about', () => {
  assertBlocked(bash(`git commit -m "x" -m "${trailer}" && git push --force`), /credits a code-generation tool/);
});

test('other tools and ordinary commands pass untouched', () => {
  for (const command of ['ls -la', 'npm test', 'git status', 'git commit -m "Add import"', 'gh pr comment 3 --body "Fixed in the last commit."', '']) assert.deepEqual(bash(command), allowed, command);
  assert.deepEqual(hook('Read', { file_path: 'git push --force' }), allowed);
  assert.deepEqual(hook('Bash', {}), allowed);
  assert.deepEqual(hook('Bash', undefined), allowed);
  assert.deepEqual(hook('mcp__github__create_pull_request', { title: 'x' }), allowed);
});

test('text the parser cannot make sense of is never a tooling fault', () => {
  for (const command of ['git commit -m "unterminated && git push --force', "echo 'open", 'cat <<EOF\nno end', '((((', '"', 'git', 'git -C', '=x git push --force']) {
    assert.doesNotMatch(bash(command).stderr, /tooling fault/, command);
    assert.doesNotMatch(powershell(command).stderr, /tooling fault/, command);
  }
});

test('an action whose output is captured is still put to the user', () => {
  const captured = ['url="$(gh pr create --fill)"', 'out="$(git push --force origin main 2>&1)"; echo "$out"', 'url=$(gh pr create --fill)', 'echo "pushed: $(git push --force)"', 'echo "$(date): $(git push --force 2>&1 | tail -1)"', 'out="$( (cd sub && ls) ; git push --force)"', 'git push --force origin "$(git branch --show-current'];
  for (const command of captured) assertAsks(bash(command), /overwrites or deletes history on a remote|runs gh pr create/, command);
  for (const command of ['$url = gh pr create --fill', '$out = git push --force origin main 2>&1', '"result: $(git push --force)"', '1..3 | ForEach-Object { git push --force }']) {
    assertAsks(powershell(command), /overwrites or deletes history on a remote|runs gh pr create/, command);
  }
  assertBlocked(powershell(`$url = gh pr create --title "Fix" --body "${generatedWith}"`), /credits a code-generation tool/);
  assertBlocked(powershell(`$null = git commit -m "Fix" -m "${trailer}"`), /credits a code-generation tool/);
  for (const command of ['echo "\\$(git push --force) is how it goes out"', "echo '$(git push --force)'", 'echo "$(git status --short)"']) assert.deepEqual(bash(command), allowed, command);
});

test('a command that removes the fault from text it reads is let through', (t) => {
  const folder = folderWith(t, { 'draft.md': `Summary.\n\n${generatedWith}\n`, 'body.md': `Old.\n\n${generatedWith}\n` });
  const repairs = [
    `gh pr edit 12 --body "$(gh pr view 12 --json body -q .body | sed '/Generated with \\[Claude Code\\]/d')"`,
    `gh pr edit 12 --body "$(gh pr view 12 --json body -q .body | sed 's/ \u2014 /, /g')"`,
    `git commit --amend -m "$(git log -1 --format=%B | sed '/Co-Authored-By: Claude/d')"`,
  ];
  for (const command of repairs) assert.deepEqual(bash(command, folder), allowed, command);
  assertAsks(bash('grep -v "Generated with Claude Code" draft.md > body.md && gh pr create --title Fix --body-file body.md', folder), /runs gh pr create/);
});

test('text or a path passed through a variable set on the same line is judged', (t) => {
  const folder = folderWith(t, { 'credit.md': `Summary.\n\n${generatedWith}\n`, 'clean.md': 'Summary.\n' }).replaceAll('\\', '/');
  assertBlocked(bash(`S="${folder}"; gh pr edit 96 --body-file "$S/credit.md" 2>&1 | tail -2`), /credits a code-generation tool/);
  assertBlocked(bash(`S="${folder}"; gh pr edit 96 --body-file "\${S}/credit.md"`), /credits a code-generation tool/);
  assert.deepEqual(bash(`S="${folder}"; gh pr edit 96 --body-file "$S/clean.md"`), allowed);
  assertBlocked(bash(`S="${folder}"; cat > "$S/new.md" <<'EOF'\n${generatedWith}\nEOF\ngh pr edit 96 --body-file "$S/new.md"`), /credits a code-generation tool/);
  assertBlocked(bash(`BODY=$(cat <<'EOF'\nSummary.\n\n${generatedWith}\nEOF\n)\ngh pr create --title Fix --body "$BODY"`), /credits a code-generation tool/);
  assertBlocked(powershell(`$body = @'\nSummary.\n\n${generatedWith}\n'@\ngh pr create --title Fix --body $Body`), /credits a code-generation tool/);
});

test('what cat, echo or printf print inside a substitution is text the outer command sends, and what another program reads is not', () => {
  assertBlocked(bash(`git commit -m "$(printf 'Fix\\n\\n${trailer}')"`), /credits a code-generation tool/);
  assertBlocked(bash(`git commit -m "$(echo "Fix"; echo; echo "${trailer}")"`), /credits a code-generation tool/);
  assertBlocked(bash(`gh pr create --title Fix --body "$(printf '%s\\n' "Summary" "" "${generatedWith}")"`), /credits a code-generation tool/);
  const read = [
    `n=$(grep -c "x" <<'EOF'\n${trailer}\nEOF\n); gh pr comment 3 --body "found $n"`,
    `echo "${trailer}" > fixture.txt; git commit -m "$(git log -1 --format=%s)"`,
    `gh pr edit 12 --body "$(gh pr view 12 --json body -q .body | python - <<'PY'\nimport sys\nprint(''.join(l for l in sys.stdin if 'Generated with Claude Code' not in l))\nPY\n)"`,
  ];
  for (const command of read) assert.deepEqual(bash(command), allowed, command);
});

test('a variable the shell works out is left as written, and one set from another is filled in', (t) => {
  const folder = folderWith(t, { 'credit.md': `Summary.\n\n${generatedWith}\n` }).replaceAll('\\', '/');
  assertAsks(bash(`F=$(mktemp); echo "${trailer}" > fixture.txt; cat > "$F" <<'EOF'\nclean\nEOF\ngh pr create --title x --body-file "$F"`), /runs gh pr create/);
  assertBlocked(bash(`F=$(mktemp); cat > "$F" <<'EOF'\n${generatedWith}\nEOF\ngh pr create --title x --body-file "$F"`), /credits a code-generation tool/);
  assertBlocked(bash(`S="${folder}"; P="$S/credit.md"; gh pr create --title x --body-file "$P"`), /credits a code-generation tool/);
});

test('a variable that doubles itself over and over is no tooling fault', () => {
  assert.deepEqual(bash(`x=a; ${'x="$x$x"; '.repeat(40)}echo "$x"`), allowed);
});

test('a body file named the way Git Bash names a drive is found',{ skip: process.platform !== 'win32' }, (t) => {
  const folder = folderWith(t, { 'credit.md': `Summary.\n\n${generatedWith}\n` });
  const asGitBashNamesIt = folder.replaceAll('\\', '/').replace(/^([A-Za-z]):/, (whole, drive) => `/${drive.toLowerCase()}`);
  assertBlocked(bash(`gh pr create --title Fix --body-file "${asGitBashNamesIt}/credit.md"`), /credits a code-generation tool/);
});

test('release notes in a file are read like a body file', (t) => {
  const folder = folderWith(t, { 'notes.md': `First release.\n\n${generatedWith}\n` });
  assertBlocked(bash('gh release create v1.2.0 --notes-file notes.md', folder), /credits a code-generation tool/);
});

test('gh api methods and inputs are read however they are written', () => {
  for (const command of ['gh api -XPUT repos/o/r/pulls/12/merge', 'gh api repos/o/r/pulls --input pr.json', 'gh api -X post repos/o/r/pulls']) assertAsks(bash(command), /writes a pull request through gh api/, command);
  assert.deepEqual(bash('gh api -X get repos/o/r/pulls -f state=open'), allowed);
});

test('a publish is seen wherever the word falls among the options', () => {
  for (const command of ['npm --registry https://r.example --tag beta publish', 'pnpm --filter a --filter b publish', 'yarn workspace @me/core npm publish']) assertAsks(bash(command), /publishes with \w+/, command);
  assertAsks(bash('runpodctl deploy owner/worker'), /starts billable RunPod compute/);
});

test('every word that can stand before a program is read past', () => {
  const pushes = [
    'time git push --force',
    'nice git push --force',
    'nohup git push --force',
    'command git push --force',
    'builtin command git push --force',
    'stdbuf -oL git push --force',
    'env GIT_TRACE=1 git push --force',
    'sudo git push --force',
    'winpty git push --force',
    'if git push --force; then echo ok; fi',
    'if ok; then ls; else git push --force; fi',
    'if a; then ls; elif git push --force; then ls; fi',
    'for r in a b; do git push --force $r; done',
    'while git push --force; do sleep 1; done',
    'until git push --force; do sleep 5; done',
    'ok || ! git push --force',
  ];
  for (const command of pushes) assertAsks(bash(command), /overwrites or deletes history on a remote/, command);
});

test('a quote mark the shell takes literally opens no quote', () => {
  assertAsks(bash('echo \\"note; git push --force'), /overwrites or deletes history on a remote/);
  assert.deepEqual(bash('grep -c foo\\|bar notes.txt'), allowed);
});

test('a heredoc is closed where the shell closes it', () => {
  assertAsks(bash('cat <<EOF > empty.txt\nEOF\ngit push --force\nEOF'), /overwrites or deletes history on a remote/);
  for (const command of ['cat <<\\EOF > notes.txt\ngit push --force\nEOF', 'cat <<END-NOTES > notes.txt\ngit push --force\nEND-NOTES']) assert.deepEqual(bash(command), allowed, command);
  assertAsks(bash('cat <<< "END"\ngit push --force\nEND'), /overwrites or deletes history on a remote/);
  assertBlocked(powershell(`gh pr edit 3 --body @'\r\nBody.\r\n\r\n${generatedWith}\r\n'@`), /credits a code-generation tool/);
  assert.deepEqual(powershell("Set-Content notes.txt @'\r\nDon't forget:\r\ngit push --force origin main\r\n'@\r\n"), allowed);
});

test('the marks the parser uses for carried text mean nothing when the command holds them', () => {
  assert.deepEqual(bash(`git commit -m "x \uE0000\uE001"; cat <<'EOF' > fixture.txt\n${trailer}\nEOF`), allowed);
});

test('many heredoc openers after many lines that could close them are read quickly', () => {
  for (const [shell, command] of [[bash, 'a\n'.repeat(20000) + 'x <<a\n'.repeat(20000)], [powershell, "'@\n".repeat(20000) + "echo @'\n".repeat(20000)]]) {
    const started = Date.now();
    assert.doesNotMatch(shell(command).stderr, /tooling fault/);
    assert.ok(Date.now() - started < 3000, `took ${Date.now() - started} ms`);
  }
});

test('input the hook cannot read blocks as a tooling fault', () => {
  for (const input of ['', 'not json', 'null', '{"tool_name":7}']) assertBlocked(hookOnInput(input), /^outward-action: call blocked because the check itself failed[^]*tooling fault/, input);
});
