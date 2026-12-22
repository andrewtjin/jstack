import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { lintMessageFile, lintPush, lintRepository } from './lint.mjs';
import { formatJson, formatText } from './report.mjs';

const exitClean = 0;
const exitViolations = 1;
const exitError = 2;

const helpText = `diff-lint: fail only what a git diff adds. Old code never fails.

Usage:
  node bin/diff-lint.mjs [--staged | --worktree | --range <base>..<head>] [--repo <path>] [--json]
  node bin/diff-lint.mjs --message-file <path>
  node bin/diff-lint.mjs --pre-push <remote> [--repo <path>] [--json] < ref lines
  node bin/diff-lint.mjs --help

Modes:
  --staged               the index against HEAD
  --worktree             staged, unstaged and untracked (not ignored) files against HEAD (default)
  --range <base>..<head> every commit in the range, each diffed against its first parent,
                         plus every line of each stored commit message; merge commits are checked by message only
  --message-file <path>  only the commit message rules, on a commit message file (for a commit-msg hook);
                         lines starting with # are checked, since git keeps them for -m and -F,
                         and everything below a scissors line (the diff git commit -v appends) is skipped
  --pre-push <remote>    for a pre-push hook, the backstop for commits made without the commit hooks (rebase,
                         am, cherry-pick): reads git's "<local ref> <local sha> <remote ref> <remote sha>" lines
                         from stdin and checks each outgoing commit the remote does not have, every line of its
                         message and its added lines, for no-ai-attribution only, with that commit's own
                         attributionAllow. For a new branch the outgoing commits are those not reachable from
                         any ref of <remote>. A push that deletes a ref checks nothing.

Options:
  --repo <path>  repository to check (default: current directory)
  --json         print one JSON object instead of text

Config:
  .diff-lint.json at the repo root, read from what is checked: the index for --staged, each commit for
  --range and --pre-push, the working tree for --worktree. Where it is absent there are no allow entries.

Setup:
  the rules below all run unless a setup lists fewer: lint/setup/index.mjs beside this tool, or the file
  JSTACK_SETUP names. The README shows one.

Rules:
  terse-comments      an added comment must be one terse line (JS/TS: .js .jsx .ts .tsx .mjs .cjs .mts .cts;
                      Python: .py, needs python on PATH). An added comment passes only if it is:
                      - a tool directive (eslint-disable, @ts-expect-error, noqa, type: ignore, ...), counted;
                      - a license header: the comment lines starting on line 1 (line 2 after a shebang)
                        mentioning copyright, license or SPDX, any length;
                      - a // or # line comment of at most 100 characters that is not directly above or
                        below another comment-only line (a trailing comment after code skips this test);
                      - a one-line /* */ block of at most 100 characters;
                      - a doc comment (/** */, docstring, bare string statement) in a file matching
                        docCommentsAllow in .diff-lint.json: { "docCommentsAllow": ["src/public/**"] }.
                      Only added lines fail; an old comment still counts as a neighbour.
                      Files whose comments are not this repository's to edit, like vendored code, are skipped
                      with { "commentsAllow": ["vendor/**"] } and counted in the not-checked line.
                      A file renamed or copied from inside commentsAllow to outside it is checked on every line.
  no-ai-attribution   an added line in any text file, or a commit message, credits a code-generation tool
                      (Co-Authored-By trailer, Claude-Session trailer, "Generated with" lines).
                      Files that must quote such lines, like tests of this rule, are exempted with
                      { "attributionAllow": ["test/**"] } in .diff-lint.json; commit messages never are.
                      A file renamed or copied from inside attributionAllow to outside it is checked on every line.
  no-new-markdown     the diff creates a .md, .mdx or .markdown file outside the allowlist:
                      root README.md, CHANGELOG.md, LICENSE.md, and CLAUDE.md, AGENTS.md, SKILL.md anywhere.
                      A rename creates one unless the old path was a markdown file outside the allowlist too.
                      Extend it in <repo root>/.diff-lint.json: { "markdownAllow": ["docs/**"] }
                      (globs: * within a path segment, ** across segments).
  no-empty-files      the diff creates a zero-byte file, which is what a mistyped shell command leaves behind.
                      __init__.py, .gitkeep, .keep, py.typed and .nojekyll are allowed; add others with
                      { "emptyFilesAllow": ["test/fixtures/**"] }.
  no-stray-bytes      an added first line of a file starts with a byte-order mark (PowerShell sources are
                      exempt; add others with { "byteOrderMarkAllow": ["data/**"] }), or a commit message
                      starts with one or holds a control character other than tab, newline or carriage return.
  no-em-dash          a commit message holds an em dash. Files are not checked, since a quoted source may hold one.

Output:
  one line per violation: path:line: rule-id: message   (range and pre-push prefix the commit: sha:path)
  WARN lines, a summary line, then the extensions not checked for comments (files git diffs as binary
  are counted as "binary (not read as text)" and checked by no rule but no-new-markdown), the
  number of allowed directives the diff added, and the number of allowed comments it added.

Log:
  when DIFF_LINT_LOG names a file, each run appends one JSON line to it: time, repo, mode, violations per
  rule, changed files, commits, comments and directives added, and what was not checked. The git hooks
  set it to ~/.jstack-log/lint.jsonl unless it is already set; set it to an empty value to turn it off.
  A log that cannot be written never changes the verdict.

Exit codes: 0 clean, 1 violations, 2 usage or internal error.`;

class UsageError extends Error {}

function parseArguments(argv) {
  const options = { mode: null, range: null, remote: null, repo: process.cwd(), json: false, messageFile: null, help: false };
  const valueAfter = (index, flag) => {
    const value = argv[index + 1];
    if (value === undefined || value.startsWith('--')) throw new UsageError(`${flag} needs a value`);
    return value;
  };
  const setMode = (mode) => {
    if (options.mode !== null) throw new UsageError('choose one of --staged, --worktree, --range, --pre-push');
    options.mode = mode;
  };
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index];
    if (flag === '--help' || flag === '-h') options.help = true;
    else if (flag === '--staged') setMode('staged');
    else if (flag === '--worktree') setMode('worktree');
    else if (flag === '--range') {
      setMode('range');
      options.range = valueAfter(index, flag);
      index += 1;
      if (!/^[^-].*\.\..+$/.test(options.range)) throw new UsageError('--range needs <base>..<head>');
    } else if (flag === '--pre-push') {
      setMode('pre-push');
      options.remote = valueAfter(index, flag);
      index += 1;
    } else if (flag === '--repo') {
      options.repo = valueAfter(index, flag);
      index += 1;
    } else if (flag === '--message-file') {
      options.messageFile = valueAfter(index, flag);
      index += 1;
    } else if (flag === '--json') options.json = true;
    else throw new UsageError(`unknown argument: ${flag}`);
  }
  if (options.messageFile !== null && options.mode !== null) throw new UsageError('--message-file cannot be combined with a diff mode');
  options.mode ??= 'worktree';
  return options;
}

function lint(options, rules) {
  if (options.messageFile !== null) return lintMessageFile(options.messageFile, rules);
  if (options.mode === 'pre-push') return lintPush({ ...options, rules, refUpdates: readFileSync(0, 'utf8') });
  return lintRepository({ ...options, rules });
}

function logRun(options, report) {
  const path = process.env.DIFF_LINT_LOG;
  if (!path) return;
  const violations = {};
  for (const { rule } of report.violations) violations[rule] = (violations[rule] ?? 0) + 1;
  const entry = {
    time: new Date().toISOString(),
    repo: resolve(options.repo),
    mode: options.messageFile !== null ? 'message-file' : options.mode,
    violations,
    changedFiles: report.changedFiles,
    commits: report.commits,
    commentsAdded: report.commentsAdded,
    directivesAdded: report.directivesAdded,
    notChecked: Object.fromEntries(report.notChecked),
  };
  try {
    mkdirSync(dirname(path), { recursive: true });
    appendFileSync(path, `${JSON.stringify(entry)}\n`);
  } catch {}
}

export function run(argv, rules) {
  let options;
  try {
    options = parseArguments(argv);
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    process.stderr.write(`diff-lint: usage error: ${error.message}\nRun with --help for usage.\n`);
    return exitError;
  }
  if (options.help) {
    process.stdout.write(`${helpText}\n`);
    return exitClean;
  }
  try {
    const report = lint(options, rules);
    logRun(options, report);
    process.stdout.write(`${options.json ? formatJson(report) : formatText(report)}\n`);
    return report.violations.length > 0 ? exitViolations : exitClean;
  } catch (error) {
    process.stderr.write(`diff-lint: error: ${error.message}\n`);
    return exitError;
  }
}
