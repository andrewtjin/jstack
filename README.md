# jstack

An engineering stack built around verification: a diff linter with git hooks, drivers that run the real program, and a plugin for Claude Code.

Much inspiration from pstack, by Lauren Tan.

## Layout

| Folder | What it is |
|---|---|
| `lint/` | Diff linter. It checks only the lines a change adds, and runs as `pre-commit`, `commit-msg` and `pre-push` hooks. It also holds four Claude Code hooks: one blocks an agent or workflow call whose agents have no fixed model, one checks a change to a skill's text, one puts a push, a pull request, a publish or billable compute to the user, and one blocks a question that recommends no option. A setup chooses which rules run and adds its own. |
| `driver/terminal/` | Drives an interactive terminal program and reads its screen. |
| `driver/app/` | Starts an app on a free port, waits until it is ready, and stops only the process it started. |
| `plugins-fork/` | The jstack plugin. |
| `release/` | Tests a clone of the committed tree and makes it the live copy. |

## Install

Needs Node, git and the Claude Code CLI.

```
node release/release.mjs
claude plugin marketplace add ~/.jstack/plugins-fork
claude plugin install jstack@jstack-plugins
node ~/.jstack/lint/bin/install-hooks.mjs <repository> [<repository> ...]
```

The first command installs each package from its lockfile in a fresh clone, runs every test and plugin check there, and only then swaps the clone in as `~/.jstack`. The copy it replaces is kept at `~/.jstack.prev`.

The agent-model hook is wired in `~/.claude/settings.json`, under `hooks.PreToolUse`, with the full path to the live copy:

```
{ "matcher": "Agent|Task|Workflow", "hooks": [{ "type": "command", "command": "node \"<home>/.jstack/lint/bin/agent-model-hook.mjs\"", "timeout": 20 }] }
```

It lets a call through when every agent it starts has a model written in the call: a model name in quotes (`haiku`, `sonnet`, `opus`, `fable` or a full `claude-` id), a top-level `const` set to one, or a choice between those. It blocks a fork, a workflow run by name, a child `workflow()` call, and any `agent()` whose options are not written out in the call, because none of those can be read.

A full id must be the one this machine runs for its tier: where `ANTHROPIC_DEFAULT_OPUS_MODEL` is `claude-opus-5-5`, the hook blocks `claude-opus-4-8` and says to write `opus`. The tier settings are the one place a version is written. An agent on a tier the setup lists in `modelsThatNeedAGo` (`fable` in the core) is not blocked; a model is on a tier when the tier is a word in its name, as in `fable` or `claude-fable-5-2`. The hook answers `ask`, so the call goes to a permission prompt and each such run gets its own go.

It guards against a model left out in good faith. It does not follow code built to hide a call (`eval`, a lookup on `globalThis`), and it does not look at skills that run in a subagent.

The skill-text hook is wired the same way, on the tools that write a file:

```
{ "matcher": "Write|Edit", "hooks": [{ "type": "command", "command": "node \"<home>/.jstack/lint/bin/skill-text-hook.mjs\"", "timeout": 20 }] }
```

It checks a change to any `SKILL.md`. A skill states the rule and its reason, not who said it or when, so the hook blocks a change that adds a date outside the frontmatter and code spans. A skill names the tier, not the version, so it also blocks a change that adds a full model id such as `claude-opus-5-5` anywhere in the file. It also blocks a change that grows the file past 5,000 words. A date or version the file already has does not block an edit that adds none, and a file already past the limit can still be cut or edited in place. The hook does not see a file changed through the shell.

The outward-action hook is wired on the shell tools and the RunPod tools:

```
{ "matcher": "Bash|PowerShell|mcp__plugin_runpod_runpod__.*", "hooks": [{ "type": "command", "command": "node \"<home>/.jstack/lint/bin/outward-action-hook.mjs\"", "timeout": 20 }] }
```

It answers `ask`, which sends the call to a permission prompt even in auto mode, for a command that changes GitHub in a way that cannot be undone (the rule `irreversibleOnGitHub`), or publishes a package (`packagePublish`). An ordinary `git push` passes, since a pushed commit, branch or tag can be taken back. A push asks when it overwrites or deletes what the remote holds: `--force` in any form, `-f`, `--mirror`, `--prune`, `--delete`, `-d`, any of those long options cut short the way git allows (`--de`, `--mir`), and a `+ref` or `:ref` refspec. Through `gh` it asks for `pr create` (a pull request can be closed but never deleted), `pr merge`, `workflow run`, any `delete`, `repo create --public`, `repo edit --visibility`, `repo sync --force`, and a `gh api` call that deletes or that writes to a pull request. `gh` is read with `new` as `create` and with `-R` or `--repo` in any position. Creating a private repository or a release passes, since both can be deleted. A package publish asks (`npm`, `pnpm`, `yarn`, `bun`, `cargo`, `uv`, `poetry`). It reads the words of each command, so `git -C <dir> push --force`, `rtk git push -f`, one after `&&` and one whose output is captured (`out="$(git push -f)"`, `$url = gh pr create`) are all seen, and a commit message that mentions a force-push, a comment, or the body of a heredoc is not. A command with `--dry-run`, `--help` or `-h` is not an action. It asks the same way before billable RunPod compute starts (`billableRunpod`): a RunPod tool that creates a pod, endpoint, cluster or volume, a `pod-action` of `start`, and `runpodctl` with `create`, `start`, `resume` or `deploy`. Stopping a pod is never held up.

It blocks a `git commit`, `tag`, `merge` or `notes` command, and a `gh` command that writes a pull request, issue or release, when the text that command sends credits a code-generation tool (`noAttributionInSentText`). It blocks an em dash in the text those `gh` commands send (`noEmDashInGitHubText`); the linter's `no-em-dash` rule covers commit messages. Only the command's own words are judged, so a `grep` for attribution beside a commit, an `echo` beside a merge, or a `sed` that strips the line inside `$( )` blocks nothing. The body of a heredoc or here-string counts as a word of the command it feeds. What `cat`, `echo` or `printf` print inside `$( )` counts as text of the command around it, so `--body "$(cat <<'EOF' ...)"` is judged, and what any other program prints there is not. A variable set on the same line (`S=...`, `$body = ...`) is filled in. A file passed to `gh` with `--body-file`, `--notes-file` or `-F` is read and judged like inline text; a relative path is read from the session's folder, and a Git Bash path such as `/c/Users/...` is opened as `C:/Users/...`. When the same command line redirects into that file with `>`, the copy on disk is about to be replaced, so the words of a `cat`, `echo` or `printf` that writes it are judged in its place, and any other writer leaves the text unjudged.

It guards against an outward action written in good faith. It does not see one inside a quoted string, `eval`, a script file, a program that runs another (`xargs`, `find -exec`, `Start-Process`) or a tool it has no name for, such as a deploy command, `docker push` or a job sent to a RunPod endpoint. It does not see an action captured by a PowerShell assignment written without spaces or with a type, or one inside backquotes within double quotes. It does not see a force-push that comes from git config or a git alias, or a `gh api` call that overwrites a ref or changes visibility with `PATCH` or GraphQL. It does not see text that reaches `gh` on standard input, text read from a file by `$(cat file)`, or a body file at a relative path after a `cd`. A body file the same line writes some other way (`tee`, a script, `>>`) is judged by the copy already on disk, which may be stale. The attribution patterns are the linter's, so prose that says a named model generated something, in an issue title for instance, is blocked like a credit line.

The recommendation hook is wired on the question tool:

```
{ "matcher": "AskUserQuestion", "hooks": [{ "type": "command", "command": "node \"<home>/.jstack/lint/bin/recommendation-hook.mjs\"", "timeout": 20 }] }
```

It blocks a call in which any question has no option whose label ends with `(Recommended)`. It does not see a question asked in plain text.

Hooks, skills and the plugin run from `~/.jstack`, never from a working tree. After committing a change, run `node release/release.mjs` again to make it live, then `/reload-plugins` in an open Claude Code session.

## Setup

With no setup, every rule in the core runs. A setup changes that for one checkout without editing the core. It is one file, `lint/setup/index.mjs`, whose default export takes the core rules and returns the rules to run:

```js
import { deployQueue } from './deploy-queue.mjs';

export default ({ outwardAction: { noEmDashInGitHubText, ...kept }, ...core }) => ({
  ...core,
  diffLint: core.diffLint.filter((rule) => rule !== 'no-new-markdown'),
  modelsThatNeedAGo: [],
  outwardAction: { ...kept, deployQueue },
});
```

| Part | What it holds | In the core |
|---|---|---|
| `diffLint` | Names of the linter rules that run | `terse-comments`, `no-ai-attribution`, `no-new-markdown`, `no-empty-files`, `no-stray-bytes`, `no-em-dash` |
| `modelsThatNeedAGo` | Model tiers the agent-model hook puts to the user | `fable` |
| `outwardAction` | The outward-action rules, by name | `irreversibleOnGitHub`, `packagePublish`, `billableRunpod`, `noAttributionInSentText`, `noEmDashInGitHubText` |

An outward-action rule is an object holding one or more of three functions. A rule given the name of a core rule replaces it.

```js
export const deployQueue = {
  asks: ({ program, first }) => (program === 'deploy' && first === 'production' ? { does: 'deploys to production', rule: 'A deploy needs your word.' } : null),
};
```

| Function | It is given | It returns |
|---|---|---|
| `asks(command)` | One shell command, already split: `program` (its name in lower case, without a folder or `.exe`), `args` (its words), and `first` and `second` (its first two words that are not options) | `{ does, rule }` to send the call to a permission prompt that says what it does and which rule wants it asked, or `null` |
| `asksOfTool(toolName, input)` | Any tool call the hook is wired on, a shell call included | The same; on a shell call it is put beside what `asks` finds, and a fault still blocks |
| `faultInText(text, { withGh })` | The text a `git` or `gh` command sends; `withGh` is false for a commit, tag, merge or note | A sentence naming the fault, which blocks the call, or `null` |

Keep a setup on a branch of its own that only adds files under `lint/setup/`. Merging `main` into it then never conflicts, and `node release/release.mjs` run on that branch makes the core and the setup live together. Tests beside the rules (`lint/setup/*.test.mjs`) run with the linter's own at each release. A release from a tree with no setup, `main` for instance, is refused while the live copy runs one, so a setup's rules never stop running unnoticed; `--without-setup` releases it anyway. The `setup/andrewtjin` branch is one such setup.

A setup that cannot be loaded, leaves a part out or returns a part no hook reads makes the outward-action hook, the agent-model hook and the linter all block until it is fixed, instead of running without its rules. A `lint/setup` folder with no `index.mjs` in it counts as a setup that cannot be loaded, and the linter's tests load the checkout's own setup, so a release refuses a tree whose setup would not load. A setup in any other folder is not read. A part that holds something wrong blocks the one that reads it: a linter rule that does not exist, a name that is not a tier, outward-action rules given as anything but an object of named rules, or a rule with a function spelled wrong. `JSTACK_SETUP` names another setup file to use in its place; set to nothing, it runs the core alone, which is how the core's tests give the same result on every branch.

The linter's rules can be chosen but not added to. The skill-text and recommendation hooks hold one rule each; leave one unwired to turn it off.
