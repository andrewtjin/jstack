import { globToRegExp } from './no-new-markdown.mjs';

const rule = 'no-stray-bytes';

const byteOrderMark = '﻿';

const controlCharacter = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

const defaultAllow = ['**/*.ps1', '**/*.psm1', '**/*.psd1'];

const messages = {
  markedFile: 'file starts with a byte-order mark. Save it as UTF-8 without one (PowerShell redirection and Set-Content add it); if the format needs it, add a glob for it to byteOrderMarkAllow in .diff-lint.json.',
  markedMessage: 'commit message starts with a byte-order mark. PowerShell adds one when text is piped to git; write the message to a UTF-8 file without one and commit with -F.',
  control: (character) => `commit message contains the control character U+${character.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}. Shell quoting usually put it there; write the message to a file and commit with -F.`,
};

export function checkFileBytes(files, extraAllow) {
  const allow = [...defaultAllow, ...extraAllow].map(globToRegExp);
  return files
    .filter((file) => file.added.get(1)?.startsWith(byteOrderMark) && !allow.some((glob) => glob.test(file.path)))
    .map((file) => ({ path: file.path, line: 1, rule, message: messages.markedFile }));
}

export function checkMessageBytes(path, lines) {
  const violations = [];
  for (const [line, text] of lines) {
    if (line === 1 && text.startsWith(byteOrderMark)) violations.push({ path, line, rule, message: messages.markedMessage });
    const control = text.match(controlCharacter);
    if (control) violations.push({ path, line, rule, message: messages.control(control[0]) });
  }
  return violations;
}
