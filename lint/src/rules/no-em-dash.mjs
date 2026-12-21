const rule = 'no-em-dash';

const emDash = '\u2014';

const message = 'this line has an em dash. Write a period, a semicolon or a comma instead.';

export function hasEmDash(text) {
  return text.includes(emDash);
}

export function checkEmDash(path, lines) {
  return [...lines]
    .filter(([, text]) => hasEmDash(text))
    .map(([line]) => ({ path, line, rule, message }));
}
