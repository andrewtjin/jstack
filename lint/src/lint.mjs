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

const commentsRule = 'terse-comments';

const attributionRule = 'no-ai-attribution';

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

function chosenOf(rules, checks) {
  return checks.filter(([rule]) => rules.includes(rule)).map(([, check]) => check);
}

function checkMessage(rules, path, message, options) {
  const lines = messageLines(message, options);
  return chosenOf(rules, messageChecks).flatMap((check) => check(path, lines));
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

const fileChecks = [
  [attributionRule, (unit, config, textFiles) => checkFileAttribution(textFiles, config.attributionAllow)],
  ['no-new-markdown', (unit, config) => checkMarkdown(unit.files, config.markdownAllow)],
  ['no-empty-files', (unit, config) => checkEmptyFiles(unit.files, config.emptyFilesAllow)],
  ['no-stray-bytes', (unit, config, textFiles) => checkFileBytes(textFiles, config.byteOrderMarkAllow)],
];

const messageChecks = [
  [attributionRule, checkAttribution],
  ['no-stray-bytes', checkMessageBytes],
  ['no-em-dash', checkEmDash],
];

const everyRule = [...new Set([commentsRule, ...[...fileChecks, ...messageChecks].map(([rule]) => rule)])];

function known(rules) {
  if (!Array.isArray(rules)) throw new Error(`the setup must give diffLint as a list of rule names; the rules are ${everyRule.join(', ')}`);
  const unknown = rules.filter((rule) => !everyRule.includes(rule));
  if (unknown.length > 0) throw new Error(`the setup lists ${unknown.join(', ')}, which this linter does not have; its rules are ${everyRule.join(', ')}`);
  return rules;
}

function checkUnitWith(rules) {
  return (unit, config, textFiles) => {
    const comments = rules.includes(commentsRule) ? checkFileComments(textFiles, config) : noComments;
    const violations = [
      ...comments.violations,
      ...chosenOf(rules, fileChecks).flatMap((check) => check(unit, config, textFiles)),
      ...(unit.message === null ? [] : checkMessage(rules, 'COMMIT_MSG', unit.message, { cutAtScissors: false })),
    ];
    return { comments, violations };
  };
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

export function lintRepository({ repo, mode, range, rules }) {
  const checkUnit = checkUnitWith(known(rules));
  const root = repositoryRoot(repo);
  const report = { ...emptyReport(), changedFiles: 0, commits: mode === 'range' ? 0 : null };
  for (const unit of collectUnits(root, mode, range)) addUnit(report, unit, checkUnit);
  return report;
}

export function lintPush({ repo, remote, refUpdates, rules }) {
  const checkUnit = checkUnitWith(known(rules).filter((rule) => rule === attributionRule));
  const root = repositoryRoot(repo);
  const report = { ...emptyReport(), changedFiles: 0, commits: 0, attributionOnly: true };
  for (const unit of outgoingUnits(root, remote, refUpdates)) addUnit(report, unit, checkUnit);
  return report;
}

export function lintMessageFile(path, rules) {
  const report = emptyReport();
  report.violations = checkMessage(known(rules), path, readFileSync(path, 'utf8'), { cutAtScissors: true });
  return report;
}
