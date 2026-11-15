import ts from 'typescript';

const scriptKindByExtension = {
  '.js': ts.ScriptKind.JS,
  '.jsx': ts.ScriptKind.JSX,
  '.mjs': ts.ScriptKind.JS,
  '.cjs': ts.ScriptKind.JS,
  '.ts': ts.ScriptKind.TS,
  '.mts': ts.ScriptKind.TS,
  '.cts': ts.ScriptKind.TS,
  '.tsx': ts.ScriptKind.TSX,
};

export const javascriptExtensions = Object.keys(scriptKindByExtension);

function gitLineNumberer(text) {
  const lineStarts = [0];
  for (let index = text.indexOf('\n'); index !== -1; index = text.indexOf('\n', index + 1)) lineStarts.push(index + 1);
  return (position) => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const middle = Math.ceil((low + high) / 2);
      if (lineStarts[middle] <= position) low = middle;
      else high = middle - 1;
    }
    return low + 1;
  };
}

function isJsDocNode(node) {
  return node.kind >= ts.SyntaxKind.FirstJSDocNode && node.kind <= ts.SyntaxKind.LastJSDocNode;
}

export function javascriptCommentSpans(extension, text) {
  const sourceFile = ts.createSourceFile(`file${extension}`, text, ts.ScriptTarget.Latest, false, scriptKindByExtension[extension]);
  const lineAt = gitLineNumberer(text);
  const rangesByStart = new Map();
  const collectTriviaBefore = (token) => {
    const ranges = [...(ts.getTrailingCommentRanges(text, token.pos) ?? []), ...(ts.getLeadingCommentRanges(text, token.pos) ?? [])];
    for (const range of ranges) rangesByStart.set(range.pos, range);
  };
  const visit = (node) => {
    const children = node.getChildren(sourceFile).filter((child) => !isJsDocNode(child));
    if (children.length > 0) children.forEach(visit);
    else if (node.kind !== ts.SyntaxKind.JsxText) collectTriviaBefore(node);
  };
  visit(sourceFile);
  if (text.startsWith('#!')) rangesByStart.set(0, { pos: 0, end: text.split('\n', 1)[0].length, kind: ts.SyntaxKind.SingleLineCommentTrivia });
  const ranges = [...rangesByStart.values()];
  const spans = ranges.map((range) => {
    const commentText = text.slice(range.pos, range.end);
    return { startLine: lineAt(range.pos), endLine: lineAt(range.end - 1), text: commentText, kind: commentKind(range, commentText) };
  });
  return { spans, commentOnlyLines: commentOnlyLines(text, ranges) };
}

function commentKind(range, commentText) {
  if (range.kind === ts.SyntaxKind.SingleLineCommentTrivia) return 'line';
  return /^\/\*\*(?!\/)/.test(commentText) ? 'doc' : 'block';
}

function commentOnlyLines(text, ranges) {
  const masked = text.split('');
  for (const range of ranges) {
    for (let index = range.pos; index < range.end; index += 1) if (masked[index] !== '\n') masked[index] = ' ';
  }
  const maskedLines = masked.join('').split('\n');
  return text.split('\n').flatMap((line, index) => (line.trim() !== '' && maskedLines[index].trim() === '' ? [index + 1] : []));
}
