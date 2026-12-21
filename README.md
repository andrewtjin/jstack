# jstack

An engineering stack built around verification: a diff linter with git hooks, drivers that run the real program, and a plugin for Claude Code.

Much inspiration from pstack, by Lauren Tan.

## Layout

| Folder | What it is |
|---|---|
| `lint/` | Diff linter. It checks only the lines a change adds, and runs as `pre-commit`, `commit-msg` and `pre-push` hooks. It also holds four Claude Code hooks: one blocks an agent or workflow call whose agents have no fixed model, one checks a change to a skill's text, one puts a push, a pull request, a publish or billable compute to the user, and one blocks a question that recommends no option. |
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

A full id must be the one this machine runs for its tier: where `ANTHROPIC_DEFAULT_OPUS_MODEL` is `claude-opus-5-5`, the hook blocks `claude-opus-4-8` and says to write `opus`. The tier settings are the one place a version is written. An agent on `fable` is not blocked. The hook answers `ask`, so the call goes to a permission prompt and each fable run gets its own go.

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

It answers `ask`, which sends the call to a permission prompt even in auto mode, for a command that runs `git push`, `gh pr create`, `gh pr merge` or a package publish (`npm`, `pnpm`, `yarn`, `bun`, `cargo`, `uv`). It reads the words of each command, so `git -C <dir> push`, `rtk git push` and a push after `&&` are all seen, and `git stash push` or a commit message that mentions a push is not. It asks the same way before billable RunPod compute starts: a RunPod tool that creates a pod, endpoint, cluster or volume, a `pod-action` of `start`, and `runpodctl` with `create`, `start`, `resume` or `deploy`. Stopping a pod is never held up.

It blocks a `git commit`, `tag`, `merge` or `notes` command, and a `gh` command that writes a pull request, issue or release, when the command's text credits a code-generation tool. It blocks an em dash in the text of those `gh` commands; the linter's `no-em-dash` rule covers commit messages. A file passed to `gh` with `--body-file`, `--notes-file` or `-F` is read and judged like inline text when it can be found from the session's folder.

It guards against an outward action written in good faith. It does not see one inside a quoted string, `eval`, a script file or a tool it has no name for, such as a deploy command or a job sent to a RunPod endpoint.

The recommendation hook is wired on the question tool:

```
{ "matcher": "AskUserQuestion", "hooks": [{ "type": "command", "command": "node \"<home>/.jstack/lint/bin/recommendation-hook.mjs\"", "timeout": 20 }] }
```

It blocks a call in which any question has no option whose label ends with `(Recommended)`. It does not see a question asked in plain text.

Hooks, skills and the plugin run from `~/.jstack`, never from a working tree. After committing a change, run `node release/release.mjs` again to make it live, then `/reload-plugins` in an open Claude Code session.
