import { posix } from 'node:path';
import { javascriptCommentSpans, javascriptExtensions } from '../comments/javascript.mjs';
import { pythonCommentSpans } from '../comments/python.mjs';
import { globToRegExp } from './no-new-markdown.mjs';

const rule = 'terse-comments';

const lengthLimit = 100;

const advice = 'Keep one terse line for a non-obvious why, or move the meaning into names, types or a test instead.';

const messages = {
  overLength: (length) => `comment is ${length} characters; the limit is ${lengthLimit}. ${advice}`,
  multiLine: `comments are one line; this block comment spans several. ${advice}`,
  adjacent: `comments are one line; this one sits directly above or below another comment line. ${advice}`,
  docComment: 'doc comments are allowed only in files listed under docCommentsAllow in .diff-lint.json; otherwise put the contract in types and names instead.',
};

const javascriptDirective = /^(?:eslint-disable|eslint-enable|@ts-expect-error|@ts-ignore|@ts-check|@ts-nocheck|prettier-ignore|biome-ignore|istanbul ignore|c8 ignore|v8 ignore|#__PURE__|@vite-ignore|webpackChunkName)/;

const tripleSlashReference = /^\/\/\/\s*<reference\b/;

const pythonDirective = /^(?:type:\s*ignore|noqa|pragma:|fmt:\s*(?:off|on|skip)\b|pylint:|ruff:|mypy:|pyright:)/;

const pythonEncodingCookie = /^#.*?coding[:=]\s*[-\w.]+/;

const licenseWords = /copyright|license|spdx/i;

function commentBody(text) {
  return text.replace(/^(?:\/\/+|\/\*+|#+)/, '').replace(/\*\/$/, '').trim();
}

function isShebang(span) {
  return span.startLine === 1 && span.text.startsWith('#!');
}

function isDirective(language, span) {
  if (span.kind === 'doc') return false;
  if (isShebang(span)) return true;
  if (language === 'javascript') return tripleSlashReference.test(span.text) || javascriptDirective.test(commentBody(span.text));
  return (span.startLine <= 2 && pythonEncodingCookie.test(span.text)) || pythonDirective.test(commentBody(span.text));
}

function licenseHeaderSpans(spans, commentOnlyLines) {
  const firstLine = spans.some(isShebang) ? 2 : 1;
  let lastLine = firstLine;
  while (commentOnlyLines.has(lastLine) && commentOnlyLines.has(lastLine + 1)) lastLine += 1;
  const header = spans.filter((span) => span.startLine >= firstLine && span.startLine <= lastLine);
  return licenseWords.test(header.map((span) => span.text).join('\n')) ? new Set(header) : new Set();
}

function proseCommentLines(language, spans, commentOnlyLines) {
  const prose = new Set(commentOnlyLines);
  for (const span of spans) if (isDirective(language, span)) for (let line = span.startLine; line <= span.endLine; line += 1) prose.delete(line);
  return prose;
}

function failureOf(span, { docCommentsAllowed, commentOnlyLines, proseLines, licenseHeader }) {
  if (licenseHeader.has(span)) return null;
  if (span.kind === 'doc') return docCommentsAllowed ? null : messages.docComment;
  if (span.endLine > span.startLine) return messages.multiLine;
  const length = [...commentBody(span.text)].length;
  if (length > lengthLimit) return messages.overLength(length);
  const ownLine = commentOnlyLines.has(span.startLine);
  const besideAnotherCommentLine = proseLines.has(span.startLine - 1) || proseLines.has(span.startLine + 1);
  if (span.kind === 'line' && ownLine && besideAnotherCommentLine) return messages.adjacent;
  return null;
}

function addedLinesWithin(span, added) {
  const lines = [];
  for (let line = span.startLine; line <= span.endLine; line += 1) if (added.has(line)) lines.push(line);
  return lines;
}

function extensionOf(path) {
  return posix.extname(path).toLowerCase();
}

function commentsPerFile(files, python, countNotChecked) {
  const checked = [];
  const pythonFiles = [];
  for (const file of files) {
    const extension = extensionOf(file.path);
    if (javascriptExtensions.includes(extension)) {
      if (file.added.size > 0) checked.push({ file, language: 'javascript', ...javascriptCommentSpans(extension, file.read()) });
    } else if (extension === '.py') {
      if (file.added.size > 0) pythonFiles.push(file);
    } else {
      countNotChecked(extension || '(no extension)');
    }
  }
  const pythonResults = pythonFiles.length > 0 ? pythonCommentSpans(pythonFiles.map((file) => file.read()), python) : [];
  pythonFiles.forEach((file, index) => {
    if (pythonResults === null) countNotChecked('.py (python unavailable)');
    else if (pythonResults[index].error !== undefined) countNotChecked('.py (parse error)');
    else checked.push({ file, language: 'python', ...pythonResults[index] });
  });
  return checked;
}

export function checkComments(files, { python = 'python', docCommentsAllow = [] } = {}) {
  const docCommentGlobs = docCommentsAllow.map(globToRegExp);
  const notChecked = new Map();
  const countNotChecked = (label) => notChecked.set(label, (notChecked.get(label) ?? 0) + 1);
  const violations = [];
  let directives = 0;
  let commentsAdded = 0;
  for (const { file, language, spans, commentOnlyLines: commentOnlyLineList } of commentsPerFile(files, python, countNotChecked)) {
    const commentOnlyLines = new Set(commentOnlyLineList);
    const context = {
      docCommentsAllowed: docCommentGlobs.some((glob) => glob.test(file.path)),
      commentOnlyLines,
      proseLines: proseCommentLines(language, spans, commentOnlyLines),
      licenseHeader: licenseHeaderSpans(spans, commentOnlyLines),
    };
    const messageByLine = new Map();
    for (const span of spans) {
      const addedInSpan = addedLinesWithin(span, file.added);
      if (addedInSpan.length === 0) continue;
      if (isDirective(language, span)) {
        directives += 1;
        continue;
      }
      const failure = failureOf(span, context);
      if (failure === null) commentsAdded += 1;
      else for (const line of addedInSpan) if (!messageByLine.has(line)) messageByLine.set(line, failure);
    }
    for (const line of [...messageByLine.keys()].sort((a, b) => a - b)) {
      violations.push({ path: file.path, line, rule, message: messageByLine.get(line) });
    }
  }
  return { violations, directives, commentsAdded, notChecked };
}
