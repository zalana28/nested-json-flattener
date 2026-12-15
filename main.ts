// Fastest Nested JSON Flattener to Dotted CSV
//
// Reads the single JSON file in /input (an array of row objects), flattens
// nested plain objects into dotted column names, and writes the CSV table
// to /output/<id>.out. Arrays stay as compact JSON text, null and missing
// fields are empty cells, columns are sorted in JavaScript's default
// (UTF-16 code unit) string order, and a field is quoted exactly when it
// holds a comma, a double quote, a line feed or a carriage return.
//
// Speed notes:
// - One JSON.parse, one walk over the parsed tree. No per-row maps.
// - Every distinct dotted path gets a small integer id. A per-parent
//   transition table maps (parent path, key) -> path id, so repeated row
//   shapes never rebuild or re-hash a dotted name string; the name is only
//   constructed the first time a path is seen. A name->id table on that
//   slow path makes a dotted key ("a.b") and a nested path (a -> b) share
//   one id, hence one column. All tables have a null prototype, so keys
//   like "__proto__" and "constructor" are ordinary entries.
// - Leaves are recorded as flat (id, finished cell text) pairs grouped by
//   row. Null and empty-string leaves name their column but store no pair,
//   since their cell is empty anyway.
// - After the walk, column ids are sorted by name and remapped to header
//   positions. Dense tables fill a reused cell array and join it; wide
//   sparse tables sort each row's few cells and pad with cached comma runs
//   instead of materialising hundreds of empty slots per row.
// - Output is written in chunks of lines, so no single giant string is
//   built for the whole table.

import { readdirSync, readFileSync, openSync, writeSync, closeSync } from 'node:fs';

// Quote a field only when it must be quoted. A double quote forces quoting
// and is doubled; otherwise a comma, LF or CR forces plain wrapping.
function esc(s: string): string {
  if (s.indexOf('"') >= 0) return '"' + s.replaceAll('"', '""') + '"';
  if (s.indexOf(',') >= 0 || s.indexOf('\n') >= 0 || s.indexOf('\r') >= 0) {
    return '"' + s + '"';
  }
  return s;
}

// Same, for JSON.stringify(array) text: control characters inside it are
// already backslash-escaped, so only a quote or a comma can force quoting.
function escArray(s: string): string {
  if (s.indexOf('"') >= 0) return '"' + s.replaceAll('"', '""') + '"';
  if (s.indexOf(',') >= 0) return '"' + s + '"';
  return s;
}

const inputName = readdirSync('/input')[0];
const rows = JSON.parse(readFileSync('/input/' + inputName, 'utf8'));

const nameToId = Object.create(null); // dotted name -> path id (slow path only)
const names: string[] = []; // path id -> dotted name
const isColumn: boolean[] = []; // path id -> seen as a leaf somewhere
const columnIds: number[] = []; // ids that name a column, first-seen order
const transitions = [Object.create(null)]; // transitions[id + 1]: key -> child id; slot 0 is the root
const pairIds: number[] = []; // leaf path ids, grouped by row
const pairTexts: string[] = []; // finished cell text for each pair
const rowStart = new Array(rows.length + 1); // pair index where each row begins

function walk(obj: any, parentId: number, dict: any): void {
  for (const key in obj) {
    const value = obj[key];
    let id = dict[key];
    if (id === undefined) {
      const name = parentId < 0 ? key : names[parentId] + '.' + key;
      id = nameToId[name];
      if (id === undefined) {
        id = names.length;
        nameToId[name] = id;
        names.push(name);
        isColumn.push(false);
        transitions.push(Object.create(null));
      }
      dict[key] = id;
    }
    const type = typeof value;
    if (type === 'object') {
      if (value === null) {
        if (!isColumn[id]) { isColumn[id] = true; columnIds.push(id); }
      } else if (Array.isArray(value)) {
        if (!isColumn[id]) { isColumn[id] = true; columnIds.push(id); }
        pairIds.push(id);
        pairTexts.push(escArray(JSON.stringify(value)));
      } else {
        walk(value, id, transitions[id + 1]);
      }
      continue;
    }
    if (!isColumn[id]) { isColumn[id] = true; columnIds.push(id); }
    if (value === '') continue; // names its column, cell stays empty
    pairIds.push(id);
    pairTexts.push(
      type === 'string' ? esc(value)
      : type === 'number' ? '' + value // same digits JSON.stringify writes
      : value ? 'true' : 'false',
    );
  }
}

for (let i = 0; i < rows.length; i++) {
  rowStart[i] = pairIds.length;
  walk(rows[i], -1, transitions[0]);
}
rowStart[rows.length] = pairIds.length;

// Sort columns by name in default string order (UTF-16 code units): the
// string < operator compares exactly that way, and names are distinct.
columnIds.sort((a, b) => (names[a] < names[b] ? -1 : 1));
const columnCount = columnIds.length;
const position = new Int32Array(names.length); // path id -> header position
const header = new Array(columnCount);
for (let i = 0; i < columnCount; i++) {
  position[columnIds[i]] = i;
  header[i] = esc(names[columnIds[i]]);
}

const outputName = inputName.endsWith('.in')
  ? inputName.slice(0, -3) + '.out'
  : inputName + '.out';
const fd = openSync('/output/' + outputName, 'w');
const lines: string[] = [header.join(',')];
function flush(): void {
  if (lines.length > 0) {
    // writeSync may accept fewer bytes than given; loop until the whole
    // chunk is on disk so a short write can never truncate the table.
    const buf = Buffer.from(lines.join('\n') + '\n', 'utf8');
    let off = 0;
    while (off < buf.length) off += writeSync(fd, buf, off, buf.length - off);
    lines.length = 0;
  }
}

if (columnCount <= 64 || pairIds.length >= (rows.length * columnCount) / 4) {
  // Dense: place cells into a reused array; holes join as empty cells.
  const cells = new Array(columnCount);
  for (let i = 0; i < rows.length; i++) {
    for (let j = rowStart[i]; j < rowStart[i + 1]; j++) {
      cells[position[pairIds[j]]] = pairTexts[j];
    }
    lines.push(cells.join(','));
    for (let j = rowStart[i]; j < rowStart[i + 1]; j++) {
      cells[position[pairIds[j]]] = undefined;
    }
    if (lines.length === 1024) flush();
  }
} else {
  // Wide and sparse: sort each row's few cells by header position and pad
  // the gaps with cached runs of commas.
  const commaRuns: string[] = [''];
  const commas = (k: number): string =>
    commaRuns[k] ?? (commaRuns[k] = ','.repeat(k));
  const pos: number[] = [];
  const txt: string[] = [];
  for (let i = 0; i < rows.length; i++) {
    const start = rowStart[i];
    const count = rowStart[i + 1] - start;
    if (count === 0) {
      lines.push(commas(columnCount - 1));
    } else {
      pos.length = count;
      txt.length = count;
      for (let j = 0; j < count; j++) {
        pos[j] = position[pairIds[start + j]];
        txt[j] = pairTexts[start + j];
      }
      for (let j = 1; j < count; j++) {
        const p = pos[j];
        const t = txt[j];
        let q = j - 1;
        while (q >= 0 && pos[q] > p) {
          pos[q + 1] = pos[q];
          txt[q + 1] = txt[q];
          q--;
        }
        pos[q + 1] = p;
        txt[q + 1] = t;
      }
      let line = commas(pos[0]) + txt[0];
      for (let j = 1; j < count; j++) {
        line += commas(pos[j] - pos[j - 1]) + txt[j];
      }
      lines.push(line + commas(columnCount - 1 - pos[count - 1]));
    }
    if (lines.length === 1024) flush();
  }
}
flush();
closeSync(fd);
