import { readFileSync } from 'node:fs';
import { allLines } from './diff.mjs';
import { collectUnits, outgoingUnits, repositoryRoot } from './git.mjs';
import { checkComments } from './rules/terse-comments.mjs';
import { checkAttribution } from './rules/no-ai-attribution.mjs';
import { checkMarkdown, globToRegExp } from './rules/no-new-markdown.mjs';
import { checkEmptyFiles } from './rules/no-empty-files.mjs';
import { checkFileBytes, checkMessageBytes } from './rules/no-stray-bytes.mjs';
import { checkEmDash } from './rules/no-em-dash.mjs';

const configName = '.diff-lint.json';

const allowKeys = ['markdownAllow', 'docCommentsAllow', 'commentsAllow', 'attributionAllow', 'emptyFilesAllow', 'byteOrderMarkAllow'];

const configChangedWarning = `${configName} is changed by this diff; its ${allowKeys.join(', ')} entries take effect immediately, so review them.`;

const binaryLabel = 'binary (not read as text)';

const commentsAllowLabel = 'listed in commentsAllow';

const scissorsLine = /^# -+ >8 -+$/;

function globList(config, key) {
  const globs = config[key] ?? [];
  if (!Array.isArray(globs) || !globs.every((glob) => typeof glob === 'string')) {
    throw new Error(`${configName}: ${key} must be an array of glob strings`);
  }
  return globs;
}

function parseConfig(text) {
  let config = {};
  try {
    if (text !== null) config = JSON.parse(text);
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
  return [...checkAttribution(path, lines), ...checkMessageBytes(path, lines), ...checkEmDash(path, lines)];
}

function emptyReport() {
  return { violations: [], warnings: [], changedFiles: null, commits: null, notChecked: new Map(), directivesAdded: 0, commentsAdded: 0 };
}

function checkFileAttribution(files, attributionAllow) {
  const allow = attributionAllow.map(globToRegExp);
  const mayQuote = (path) => allow.some((glob) => glob.test(path));
  return files
    .filter((file) => !mayQuote(file.path))
    .flatMap((file) => checkAttribution(file.path, file.oldPath !== undefined && mayQuote(file.oldPath) ? allLines(file.read()) : file.added));
}

function checkFileComments(files, { commentsAllow, docCommentsAllow }) {
  const allow = commentsAllow.map(globToRegExp);
  const notOurs = (path) => allow.some((glob) => glob.test(path));
  const ours = files.filter((file) => !notOurs(file.path));
  const leftTheAllowlist = (file) => file.oldPath !== undefined && notOurs(file.oldPath);
  const comments = checkComments(ours.map((file) => (leftTheAllowlist(file) ? { ...file, added: allLines(file.read()) } : file)), { docCommentsAllow });
  if (ours.length < files.length) comments.notChecked.set(commentsAllowLabel, files.length - ours.length);
  return comments;
}

const noComments = { violations: [], notChecked: new Map(), directives: 0, commentsAdded: 0 };

function checkAllRules(unit, config, textFiles) {
  const comments = checkFileComments(textFiles, config);
  const violations = [
    ...comments.violations,
    ...checkFileAttribution(textFiles, config.attributionAllow),
    ...checkMarkdown(unit.files, config.markdownAllow),
    ...checkEmptyFiles(unit.files, config.emptyFilesAllow),
    ...checkFileBytes(textFiles, config.byteOrderMarkAllow),
    ...(unit.message === null ? [] : checkMessage('COMMIT_MSG', unit.message, { cutAtScissors: false })),
  ];
  return { comments, violations };
}

function checkAttributionOnly(unit, config, textFiles) {
  const violations = [
    ...checkFileAttribution(textFiles, config.attributionAllow),
    ...checkAttribution('COMMIT_MSG', messageLines(unit.message, { cutAtScissors: false })),
  ];
  return { comments: noComments, violations };
}

function addUnit(report, unit, checkUnit) {
  const commit = unit.commit ?? undefined;
  const liveFiles = unit.files.filter((file) => file.status !== 'D');
  const textFiles = liveFiles.filter((file) => !file.binary);
  const { comments, violations } = checkUnit(unit, parseConfig(unit.readSnapshot(configName)), textFiles);
  report.violations.push(...violations.map((violation) => ({ ...violation, commit })));
  if (unit.files.some((file) => file.path === configName || file.oldPath === configName)) {
    report.warnings.push(commit ? `${commit.slice(0, 7)}: ${configChangedWarning}` : configChangedWarning);
  }
  const notChecked = [...comments.notChecked, [binaryLabel, liveFiles.length - textFiles.length]].filter(([, count]) => count > 0);
  for (const [label, count] of notChecked) report.notChecked.set(label, (report.notChecked.get(label) ?? 0) + count);
  report.directivesAdded += comments.directives;
  report.commentsAdded += comments.commentsAdded;
  report.changedFiles += unit.files.length;
  if (report.commits !== null) report.commits += 1;
}

export function lintRepository({ repo, mode, range }) {
  const root = repositoryRoot(repo);
  const report = { ...emptyReport(), changedFiles: 0, commits: mode === 'range' ? 0 : null };
  for (const unit of collectUnits(root, mode, range)) addUnit(report, unit, checkAllRules);
  return report;
}

export function lintPush({ repo, remote, refUpdates }) {
  const root = repositoryRoot(repo);
  const report = { ...emptyReport(), changedFiles: 0, commits: 0, attributionOnly: true };
  for (const unit of outgoingUnits(root, remote, refUpdates)) addUnit(report, unit, checkAttributionOnly);
  return report;
}

export function lintMessageFile(path) {
  const report = emptyReport();
  report.violations = checkMessage(path, readFileSync(path, 'utf8'), { cutAtScissors: true });
  return report;
}
