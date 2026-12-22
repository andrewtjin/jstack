const heredocOperator = /(?<!<)<<-?[ \t]*\\?(['"]?)([A-Za-z_][\w-]*)\1/g;

const hereStringOpener = /@(['"])[ \t]*$/;

const carriedMark = /\uE000(\d+)\uE001/g;

export const programsThatPrintTheirWords = new Set(['cat', 'echo', 'printf']);

const shells = {
  Bash: { escape: '\\', separators: ';|&\n()`', carriesText: heredocsApart },
  PowerShell: { escape: '`', separators: ';|&\n(){}', carriesText: hereStringsApart },
};

function markFor(carried, lines) {
  carried.push(lines.join('\n'));
  return `\uE000${carried.length - 1}\uE001`;
}

function linesBy(lines, keyOf) {
  const places = new Map();
  for (const [index, line] of lines.entries()) {
    const key = keyOf(line);
    if (!places.has(key)) places.set(key, { lines: [], passed: 0 });
    places.get(key).lines.push(index);
  }
  return places;
}

// A lookup resumes where the last for its key stopped, so a long script is read in one pass.
function firstAtOrAfter(places, key, from) {
  const found = places.get(key);
  if (found === undefined) return undefined;
  while (found.passed < found.lines.length && found.lines[found.passed] < from) found.passed += 1;
  return found.lines[found.passed];
}

function heredocsApart(lines, carried) {
  const closers = linesBy(lines, (line) => line.trim());
  const kept = [];
  for (let index = 0; index < lines.length; index += 1) {
    let next = index + 1;
    kept.push(lines[index].replace(heredocOperator, (operator, quote, delimiter) => {
      const end = firstAtOrAfter(closers, delimiter, next);
      if (end === undefined) return operator;
      const mark = markFor(carried, lines.slice(next, end));
      next = end + 1;
      return mark;
    }));
    index = next - 1;
  }
  return kept;
}

function hereStringsApart(lines, carried) {
  const closers = linesBy(lines, (line) => (/^['"]@/.test(line) ? line[0] : ''));
  const kept = [];
  for (let index = 0; index < lines.length; index += 1) {
    let line = lines[index];
    for (let opener = line.match(hereStringOpener); opener !== null; opener = line.match(hereStringOpener)) {
      const end = firstAtOrAfter(closers, opener[1], index + 1);
      if (end === undefined) break;
      line = line.slice(0, opener.index) + markFor(carried, lines.slice(index + 1, end)) + lines[end].slice(2);
      index = end;
    }
    kept.push(line);
  }
  return kept;
}

// A heredoc body is one word of data. What cat, echo or printf print in $( ) joins the outer word.
export function simpleCommands(text, shell) {
  const { escape, separators, carriesText } = shells[shell];
  const carried = [];
  const source = carriesText(text.replace(/[\uE000\uE001]/g, '').replace(/\r\n/g, '\n').split('\n'), carried).join('\n');
  const commands = [];
  const suspended = [];
  let words = [];
  let word = null;
  let quote = null;
  let depth = 0;
  const endWord = () => {
    if (word !== null) words.push(word.replace(carriedMark, (mark, place) => carried[place] ?? mark));
    word = null;
  };
  const endCommand = () => {
    endWord();
    if (words.length > 0) commands.push(words);
    words = [];
  };
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    const next = source[index + 1];
    if (quote === "'") {
      if (character === "'") quote = null;
      else word += character;
    } else if (character === '$' && next === '(') {
      suspended.push({ words, word: word ?? '', quote, depth, from: commands.length });
      [words, word, quote, depth] = [[], null, null, 0];
      index += 1;
    } else if (quote === '"') {
      if (character === '"') quote = null;
      else if (character === escape && (next === '"' || next === escape || next === '$')) {
        word += next;
        index += 1;
      } else word += character;
    } else if (character === '"' || character === "'") {
      quote = character;
      word ??= '';
    } else if (character === '#' && word === null) {
      const lineEnd = source.indexOf('\n', index);
      index = (lineEnd === -1 ? source.length : lineEnd) - 1;
    } else if (character === escape && next !== undefined) {
      if (next === '\n') endWord();
      else word = (word ?? '') + next;
      index += 1;
    } else if (character === ')' && depth === 0 && suspended.length > 0) {
      endCommand();
      const outer = suspended.pop();
      ({ words, quote, depth } = outer);
      const printed = commands.slice(outer.from).filter(([program]) => programsThatPrintTheirWords.has(program));
      word = outer.word + printed.map((inner) => inner.slice(1).join('\n')).join('\n');
    } else if (separators.includes(character)) {
      if (character === '(') depth += 1;
      if (character === ')' && depth > 0) depth -= 1;
      endCommand();
    } else if (/\s/.test(character)) endWord();
    else word = (word ?? '') + character;
  }
  endCommand();
  for (const outer of suspended.reverse()) {
    ({ words, word } = outer);
    endCommand();
  }
  return commands;
}
