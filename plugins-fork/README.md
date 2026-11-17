# jstack plugin

jstack is a fork of pstack. pstack is written by Lauren Tan and published in Cursor's plugin repository, <https://github.com/cursor/plugins>, in its `pstack/` folder, under the MIT License. Most of the skills, agents, principles and scripts in this folder are that work, unchanged.

The copy was taken at upstream commit `bf0c7cd80abdbf7fe47b634978a7d1b4071f71a7`. The original copyright notice and license text are kept in `pstack/LICENSE` and `harness/pstack/claude-code/LICENSE`, and the plugin manifest still names Lauren Tan as the author.

## What this fork changes

- The harness generator runs on Windows, and a check covers relative links.
- Pieces that only work in Cursor are removed.
- Models are pinned to Opus and Sonnet.
- Pushing, opening pull requests and other outward actions wait for the user's word.
- Panels are described as fresh-context runs.
- `scripts/check-release.mjs` runs every check a release needs.

The first commit that touches this folder holds upstream's files exactly as published. Compare it with the current tree to see every change.

## Layout

- `pstack/` is the source.
- `harness/pstack/claude-code/` is the plugin Claude Code installs. It is built from `pstack/` with `node scripts/generate-pstack-harness-trees.mjs`; do not edit it by hand.
- `.claude-plugin/marketplace.json` lets Claude Code add this folder as a marketplace.
