const heredoc = /<<-?[ \t]*(['"]?)([A-Za-z_]\w*)\1([^\n]*)\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)/g;

const hereString = /@(['"])[ \t]*\n[\s\S]*?\n\1@/g;

const shells = {
  Bash: { escape: '\\', separators: ';|&\n(){}`' },
  PowerShell: { escape: '`', separators: ';|&\n(){}' },
};

// Text a heredoc or here-string carries is data, so it is dropped before the words are read.
function withoutCarriedText(text) {
  return text.replace(/\r\n/g, '\n').replace(heredoc, '$3\n').replace(hereString, "''");
}

export function simpleCommands(text, shell) {
  const { escape, separators } = shells[shell];
  const source = withoutCarriedText(text);
  const commands = [[]];
  let word = null;
  let quote = null;
  const endWord = () => {
    if (word !== null) commands.at(-1).push(word);
    word = null;
  };
  const endCommand = () => {
    endWord();
    if (commands.at(-1).length > 0) commands.push([]);
  };
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index];
    if (quote !== null) {
      if (character === quote) quote = null;
      else if (quote === '"' && character === escape && source[index + 1] === '"') {
        word += '"';
        index += 1;
      } else word += character;
    } else if (character === '"' || character === "'") {
      quote = character;
      word ??= '';
    } else if (character === escape && source[index + 1] === '\n') {
      endWord();
      index += 1;
    } else if (separators.includes(character)) endCommand();
    else if (/\s/.test(character)) endWord();
    else word = (word ?? '') + character;
  }
  endCommand();
  return commands.filter((words) => words.length > 0);
}
