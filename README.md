# jstack

An engineering stack built around verification: a diff linter with git hooks, drivers that run the real program, and a plugin for Claude Code.

Much inspiration from pstack, by Lauren Tan.

## Layout

| Folder | What it is |
|---|---|
| `lint/` | Diff linter. It checks only the lines a change adds, and runs as `pre-commit`, `commit-msg` and `pre-push` hooks. It also holds two Claude Code hooks: one blocks an agent or workflow call whose agents have no fixed model, and one checks a change to a skill's text. |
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

It guards against a model left out in good faith. It does not follow code built to hide a call (`eval`, a lookup on `globalThis`), and it does not look at skills that run in a subagent.

The skill-text hook is wired the same way, on the tools that write a file:

```
{ "matcher": "Write|Edit", "hooks": [{ "type": "command", "command": "node \"<home>/.jstack/lint/bin/skill-text-hook.mjs\"", "timeout": 20 }] }
```

It checks a change to any `SKILL.md`. A skill states the rule and its reason, not who said it or when, so the hook blocks a change that adds a date outside the frontmatter and code spans. It also blocks a change that grows the file past 5,000 words. A date the file already has does not block an edit that adds none, and a file already past the limit can still be cut or edited in place. The hook does not see a file changed through the shell.

Hooks, skills and the plugin run from `~/.jstack`, never from a working tree. After committing a change, run `node release/release.mjs` again to make it live, then `/reload-plugins` in an open Claude Code session.
