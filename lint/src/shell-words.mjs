const heredocOperator = /<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\1/g;

const hereStringOpener = /@(['"])[ \t]*$/;

const carriedMark = /\uE000(\d+)\uE001/g;

const shells = {
  Bash: { escape: '\\', separators: ';|&\n()`', carriesText: heredocsApart },
  PowerShell: { escape: '`', separators: ';|&\n(){}', carriesText: hereStringsApart },
};

function markFor(carried, lines) {
  carried.push(lines.join('\n'));
  return `\uE000${carried.length - 1}\uE001`;
}

function linesByText(lines) {
  const places = new Map();
  for (const [index, line] of lines.entries()) {
    const text = line.trim();
    if (!places.has(text)) places.set(text, []);
    places.get(text).push(index);
  }
  return places;
}

function heredocsApart(lines, carried) {
  const places = linesByText(lines);
  const kept = [];
  for (let index = 0; index < lines.length; index += 1) {
    let next = index + 1;
    kept.push(lines[index].replace(heredocOperator, (operator, quote, delimiter) => {
      const end = places.get(delimiter)?.find((place) => place >= next);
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
  const closers = { "'": [], '"': [] };
  for (const [index, line] of lines.entries()) if (/^['"]@/.test(line)) closers[line[0]].push(index);
  const kept = [];
  for (let index = 0; index < lines.length; index += 1) {
    let line = lines[index];
    for (let opener = line.match(hereStringOpener); opener !== null; opener = line.match(hereStringOpener)) {
      const end = closers[opener[1]].find((place) => place > index);
      if (end === undefined) break;
      line = line.slice(0, opener.index) + markFor(carried, lines.slice(index + 1, end)) + lines[end].slice(2);
      index = end;
    }
    kept.push(line);
  }
  return kept;
}

// A heredoc or here-string body is one word of data to the command it feeds, never commands.
export function simpleCommands(text, shell) {
  const { escape, separators, carriesText } = shells[shell];
  const carried = [];
  const source = carriesText(text.replace(/\r\n/g, '\n').split('\n'), carried).join('\n');
  const commands = [[]];
  let word = null;
  let quote = null;
  const endWord = () => {
    if (word !== null) commands.at(-1).push(word.replace(carriedMark, (mark, place) => carried[place] ?? mark));
    word = null;
  };
  const endCommand = () => {
    endWord();
    if (commands.at(-1).length > 0) commands.push([]);
  };
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    const next = source[index + 1];
    if (quote !== null) {
      if (character === quote) quote = null;
      else if (quote === '"' && character === escape && (next === '"' || next === escape)) {
        word += next;
        index += 1;
      } else word += character;
    } else if (character === '"' || character === "'") {
      quote = character;
      word ??= '';
    } else if (character === '#' && word === null) {
      const lineEnd = source.indexOf('\n', index);
      index = (lineEnd === -1 ? source.length : lineEnd) - 1;
    } else if (character === escape && next === '\n') {
      endWord();
      index += 1;
    } else if (separators.includes(character)) endCommand();
    else if (/\s/.test(character)) endWord();
    else word = (word ?? '') + character;
  }
  endCommand();
  return commands.filter((words) => words.length > 0);
}
