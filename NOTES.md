# Notes

Bounty: `u-bryanphan-fastest-nested-json-flattener-to-dotted-edb791ce`
(Fastest Nested JSON Flattener to Dotted CSV, $2 pot, top 3, free entry).
Deadline 2026-12-19T04:00Z. Program/v1, Node 22, `main.ts` at repo root,
reads `/input/<id>.in`, writes `/output/<id>.out`, least CPU time wins.

## Spec points that matter (from the kit rules)

- Header sorted as `names.sort()` with no comparator: UTF-16 code units,
  whole dotted names compared as-is. The string `<` operator compares the
  same way, so column ids are sorted with a `<` comparator on names.
- Cell forms: string as-is (decoded), number as `JSON.stringify` writes
  it (`'' + value` gives identical digits for every finite number,
  including `-0` -> `0` and exponent forms), `true`/`false`, array as
  compact `JSON.stringify(array)`, `null` = empty cell but names its
  column, missing = empty cell, empty object names no column.
- Keys are joined with `.` unescaped: `{"a.b": 1}` and `{"a": {"b": 2}}`
  are the same column; no row ever holds both. Keys may contain commas,
  quotes, spaces, `__proto__`, `constructor`, emoji, etc.
- CSV: LF endings including after the last line, quote a field (header
  included) exactly when it contains `,`, `"`, LF or CR, double inner
  quotes, no BOM. `[]` -> one LF; no columns -> empty header line plus an
  empty line per row.
- Input bounds: valid JSON, <= 4 MiB, nesting <= 32, keys never empty or
  duplicated in one object, no lone surrogates. Inside arrays, values are
  already in `JSON.stringify` form apart from whitespace, so stringifying
  the parsed array reproduces the required text.
- Hidden tests (~10, 0.4-2.7 MB): log rows, wide sparse (~300 columns),
  arrays, deep nesting, key-order torture, long values, mixed shapes,
  numbers, API-like records, quote/comma/newline-heavy text.

## Design

See README "Approach". Key choices, each benchmarked against alternatives
on the practice case plus synthetic sets shaped like the hidden tests
(dense log, wide sparse, arrays, deep, text, numbers, records):

- Transition-cache path ids beat rebuilding dotted name strings per leaf
  and beat per-row `Map`s by a wide margin; `Object.create(null)` tables
  beat `Map` transitions slightly and handle `__proto__` safely.
- `for...in` beat `Object.keys` (no key-array allocation; enumeration
  order is irrelevant because columns are sorted afterwards).
- Quote-first escaping (`indexOf('"')`, then comma/LF/CR) beat a regex
  test and beat comma-first / `includes` chains on string-heavy data.
  Array text only needs the quote/comma checks (control characters are
  backslash-escaped inside JSON text).
- Sparse emit (sort the row's cells, pad with cached comma runs) wins big
  on wide tables (practice: ~900 columns); dense emit (reused cell array
  + `join`) wins on narrow ones. The switch is
  `columns > 64 && pairs < rows * columns / 4`.
- Writing lines in 1024-line chunks beat building one whole-output string
  end-to-end on the practice case.
- A hand-written scanner avoiding `JSON.parse` was not pursued: the kit
  rules time scanner variants slower than parse-based ones, and
  `JSON.parse` is a minority of the runtime anyway.

## Verification

- All 5 kit examples (brief, edges, empty, no-columns, practice)
  byte-identical to the kit reference outputs (`cmp` clean); practice
  output md5 `fdbc4d566b2291b37678474f0ad00703`, stable across reruns.
- Fuzz: 300 random cases (~4,300 rows) generated in /tmp with dotted,
  comma, quote, tab/newline, `__proto__`/`constructor`/`toString`,
  numeric, capital, accented, emoji and private-use keys; strings with
  commas/quotes/LF/CR/tabs/padding; numbers incl. `1e21`, `1e-7`, `-0`,
  `9007199254740991`; booleans, nulls, empty objects, arrays of
  objects/arrays, 30-deep chains. Every case byte-identical to an
  independent naive reference (per-row `Map`, regex escaping) kept in
  /tmp, not in the entry.

## Benchmarks (this VM, Node 24; grader is Node 22)

In-process, best-of runs, ms per full conversion (parse + flatten + CSV):

| dataset | naive reference | this entry |
| --- | ---: | ---: |
| practice (0.80 MB, ~900 cols) | ~99 | ~30 |
| wide sparse synthetic | ~33 | ~8 |
| deep nesting synthetic | ~27 | ~10 |
| text-heavy synthetic | ~23 | ~20 |
| log synthetic (5,000 rows) | ~11.5 | ~10.7 |
| numbers synthetic | ~8.6 | ~6.5 |
| records synthetic | ~7.2 | ~5.7 |
| arrays synthetic | ~5.2 | ~4.9 |

End-to-end on the practice case (process start included, 15 runs):
this entry best ~211 ms / median ~237 ms vs naive program best ~269 ms /
median ~278 ms; a do-nothing program measured best ~115 ms on the same
VM, so most of the wall time is Node startup, which the grader nets out
via its null-entry control.
