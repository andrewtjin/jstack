# jstack

An engineering stack built around verification: a diff linter with git hooks, drivers that run the real program, and a plugin for Claude Code.

The plugin is a fork of pstack, written by Lauren Tan and published in Cursor's plugin repository, <https://github.com/cursor/plugins>, under the MIT License. `plugins-fork/README.md` names the upstream commit and lists what the fork changes.

## Layout

| Folder | What it is |
|---|---|
| `lint/` | Diff linter. It checks only the lines a change adds, and runs as `pre-commit`, `commit-msg` and `pre-push` hooks. |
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

Hooks, skills and the plugin run from `~/.jstack`, never from a working tree. After committing a change, run `node release/release.mjs` again to make it live, then `/reload-plugins` in an open Claude Code session.
