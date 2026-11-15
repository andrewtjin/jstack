function counted(count, singular) {
  return `${count} ${singular}${count === 1 ? '' : 's'}`;
}

function location(violation) {
  return violation.commit ? `${violation.commit.slice(0, 7)}:${violation.path}` : violation.path;
}

function summaryLine(report) {
  const parts = [counted(report.violations.length, 'violation')];
  if (report.changedFiles !== null) parts.push(counted(report.changedFiles, 'changed file'));
  if (report.commits !== null) parts.push(counted(report.commits, 'commit'));
  if (report.changedFiles === null) parts.push('commit message only');
  if (report.attributionOnly) parts.push('no-ai-attribution only');
  return `diff-lint: ${parts.join(', ')}`;
}

function notCheckedLine(report) {
  const labels = [...report.notChecked].sort(([a], [b]) => a.localeCompare(b)).map(([label, count]) => `${label} (${count})`);
  return `not checked for comments: ${labels.length > 0 ? labels.join(', ') : 'none'}`;
}

export function formatText(report) {
  return [
    ...report.violations.map((violation) => `${location(violation)}:${violation.line}: ${violation.rule}: ${violation.message}`),
    ...report.warnings.map((warning) => `WARN: ${warning}`),
    summaryLine(report),
    notCheckedLine(report),
    `allowed directives added: ${report.directivesAdded}`,
    `comments added: ${report.commentsAdded}`,
  ].join('\n');
}

export function formatJson(report) {
  return JSON.stringify({ ...report, notChecked: Object.fromEntries(report.notChecked) }, null, 2);
}
