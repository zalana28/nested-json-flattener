# Fastest Nested JSON Flattener to Dotted CSV
[![make.fun](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![rank](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/zalana28/nested-json-flattener/rank.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)
[![reward](https://make.fun/badge/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce/zalana28/nested-json-flattener/reward.svg)](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce)

Entry for the make.fun bounty [Fastest Nested JSON Flattener to Dotted CSV](https://make.fun/bounty/u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce).

## What it does

`main.ts` (Node 22, standard library only) reads the single JSON file in
`/input` — an array of row objects — flattens nested plain objects into
dotted column names (`user.address.city`), and writes the CSV table to
`/output/<id>.out`:

- columns are every leaf path any row has, sorted in JavaScript's default
  string order (UTF-16 code units), header first, rows in input order;
- arrays stay as compact `JSON.stringify` text, never flattened;
- `null` and missing fields are empty cells (a `null` still names its
  column); an empty object names no column;
- a field is quoted exactly when it holds a comma, a double quote, a line
  feed or a carriage return, with inner quotes doubled; every line,
  including the last, ends with one LF.

## How to run

The grader runs it as `node main.ts` with the test case at `/input/<id>.in`.
To try it locally, put a case file in an `input` directory the program can
see at `/input` (or adjust the two paths at the top of the I/O section) and
run:

```sh
node main.ts
```

Example input:

```json
[{"id":1,"user":{"name":"Ada","age":30}},{"id":2,"user":{"name":"Bob, Jr."},"active":true}]
```

Output:

```csv
active,id,user.age,user.name
,1,30,Ada
true,2,,"Bob, Jr."
```

## Approach

Least CPU time wins, so the program is built around avoiding repeated
work:

- **One parse, one walk.** `JSON.parse` once, then a single recursive walk
  of the tree. No per-row maps or objects.
- **Path ids with a transition cache.** Every distinct dotted path gets a
  small integer id. A per-parent table maps `(parent path, key)` to the
  child id, so when row shapes repeat — the common case — no dotted name
  string is ever rebuilt or re-hashed; a name is constructed only the
  first time its path is seen. A name-to-id table on that slow path makes
  a dotted key (`"a.b"`) and the nested path `a -> b` share one column.
  All tables have a null prototype, so `__proto__` and `constructor` keys
  behave like any other.
- **Flat leaf pairs.** Leaves are stored as `(id, finished cell text)`
  pairs in two flat arrays grouped by row. `null` and empty-string leaves
  register their column but store no pair, since their cell is empty.
  Cell text is finished during the walk: strings are CSV-escaped with a
  quote-first fast path, numbers use `'' + value` (the same digits
  `JSON.stringify` writes), arrays use `JSON.stringify` plus an escape
  check that only needs to look for a quote or comma.
- **Two emit paths.** After sorting column ids by name and remapping them
  to header positions, dense tables fill a reused cell array and `join`
  it (holes become empty cells), while wide sparse tables sort each row's
  few cells and pad the gaps with cached runs of commas instead of
  materialising hundreds of empty slots per row.
- **Chunked output.** Lines are written in chunks of 1024, so the whole
  table is never built as one giant string.

Verified byte-for-byte against all five public examples in the bounty kit
(including the ~0.8 MB practice case), and fuzz-compared against an
independent naive reference on hundreds of random nested inputs covering
dotted/quoted/`__proto__` keys, unicode, deep nesting, arrays of objects,
nulls and empty objects.
