const hunkHeader = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

const binaryMarker = /^Binary files .* differ$/;

function parseNameStatus(nameStatusZ) {
  const fields = nameStatusZ.split('\0');
  const entries = [];
  for (let index = 0; index < fields.length && fields[index] !== ''; ) {
    const status = fields[index][0];
    if (status === 'R' || status === 'C') {
      entries.push({ status, oldPath: fields[index + 1], path: fields[index + 2] });
      index += 3;
    } else {
      entries.push({ status, path: fields[index + 1] });
      index += 2;
    }
  }
  return entries;
}

function splitPatch(patch) {
  return patch.split('\n').reduce((sections, line) => {
    if (line.startsWith('diff --git ') || line.startsWith('diff --cc ')) sections.push([]);
    sections.at(-1)?.push(line);
    return sections;
  }, []);
}

function addedLines(sectionLines) {
  const added = new Map();
  let nextLine = 0;
  let inHunk = false;
  for (const line of sectionLines) {
    const header = line.match(hunkHeader);
    if (header) {
      nextLine = Number(header[1]);
      inHunk = true;
    } else if (inHunk && line.startsWith('+')) {
      added.set(nextLine, line.slice(1));
      nextLine += 1;
    } else if (inHunk && line.startsWith(' ')) {
      nextLine += 1;
    }
  }
  return added;
}

export function allLines(content) {
  const lines = content.split('\n');
  if (lines.at(-1) === '') lines.pop();
  return new Map(lines.map((text, index) => [index + 1, text]));
}

export function parseDiff(nameStatusZ, patch) {
  const entries = parseNameStatus(nameStatusZ);
  const sections = splitPatch(patch);
  const sectionCounts = entries.map((entry) => (entry.status === 'T' ? 2 : 1));
  if (sectionCounts.reduce((total, count) => total + count, 0) !== sections.length) {
    throw new Error(`diff mismatch: ${entries.length} changed paths but ${sections.length} patch sections`);
  }
  let next = 0;
  return entries.map((entry, index) => {
    next += sectionCounts[index];
    const section = sections[next - 1];
    return { ...entry, added: addedLines(section), binary: section.some((line) => binaryMarker.test(line)) };
  });
}
