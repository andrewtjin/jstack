import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { collectUnits, repositoryRoot } from './git.mjs';
import { checkComments } from './rules/terse-comments.mjs';
import { checkAttribution } from './rules/no-ai-attribution.mjs';
import { checkMarkdown, globToRegExp } from './rules/no-new-markdown.mjs';
import { checkEmptyFiles } from './rules/no-empty-files.mjs';
import { checkFileBytes, checkMessageBytes } from './rules/no-stray-bytes.mjs';

const configName = '.diff-lint.json';

const allowKeys = ['markdownAllow', 'docCommentsAllow', 'attributionAllow', 'emptyFilesAllow', 'byteOrderMarkAllow'];

const configChangedWarning = `${configName} is changed by this diff; its ${allowKeys.join(', ')} entries take effect immediately, so review them.`;

const scissorsLine = /^# -+ >8 -+$/;

function globList(config, key) {
  const globs = config[key] ?? [];
  if (!Array.isArray(globs) || !globs.every((glob) => typeof glob === 'string')) {
    throw new Error(`${configName}: ${key} must be an array of glob strings`);
  }
  return globs;
}

function readConfig(root) {
  const path = join(root, configName);
  let config = {};
  try {
    if (existsSync(path)) config = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`${configName} is not valid JSON: ${error.message}`);
  }
  return Object.fromEntries(allowKeys.map((key) => [key, globList(config, key)]));
}

function messageLines(message, { cutAtScissors }) {
  const lines = new Map();
  for (const [index, text] of message.split('\n').entries()) {
    if (cutAtScissors && scissorsLine.test(text)) break;
    lines.set(index + 1, text);
  }
  return lines;
}

function checkMessage(path, message, options) {
  const lines = messageLines(message, options);
  return [...checkAttribution(path, lines), ...checkMessageBytes(path, lines)];
}

function emptyReport() {
  return { violations: [], warnings: [], changedFiles: null, commits: null, notChecked: new Map(), directivesAdded: 0, commentsAdded: 0 };
}

function addUnit(report, unit, config) {
  const commit = unit.commit ?? undefined;
  const liveFiles = unit.files.filter((file) => file.status !== 'D');
  const comments = checkComments(liveFiles, { docCommentsAllow: config.docCommentsAllow });
  const mayQuoteAttribution = config.attributionAllow.map(globToRegExp);
  const violations = [
    ...comments.violations,
    ...liveFiles.filter((file) => !mayQuoteAttribution.some((glob) => glob.test(file.path))).flatMap((file) => checkAttribution(file.path, file.added)),
    ...checkMarkdown(unit.files, config.markdownAllow),
    ...checkEmptyFiles(unit.files, config.emptyFilesAllow),
    ...checkFileBytes(liveFiles, config.byteOrderMarkAllow),
    ...(unit.message === null ? [] : checkMessage('COMMIT_MSG', unit.message, { cutAtScissors: false })),
  ];
  report.violations.push(...violations.map((violation) => ({ ...violation, commit })));
  if (unit.files.some((file) => file.path === configName || file.oldPath === configName)) {
    report.warnings.push(commit ? `${commit.slice(0, 7)}: ${configChangedWarning}` : configChangedWarning);
  }
  for (const [label, count] of comments.notChecked) report.notChecked.set(label, (report.notChecked.get(label) ?? 0) + count);
  report.directivesAdded += comments.directives;
  report.commentsAdded += comments.commentsAdded;
  report.changedFiles += unit.files.length;
}

export function lintRepository({ repo, mode, range }) {
  const root = repositoryRoot(repo);
  const config = readConfig(root);
  const report = { ...emptyReport(), changedFiles: 0, commits: mode === 'range' ? 0 : null };
  for (const unit of collectUnits(root, mode, range)) {
    addUnit(report, unit, config);
    if (mode === 'range') report.commits += 1;
  }
  return report;
}

export function lintMessageFile(path) {
  const report = emptyReport();
  report.violations = checkMessage(path, readFileSync(path, 'utf8'), { cutAtScissors: true });
  return report;
}
