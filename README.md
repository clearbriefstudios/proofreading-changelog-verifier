# Proofreading Change-Log Verifier

A static browser tool from ClearBrief Studios for proofreaders and publishing teams.
It checks that a proofreading change log matches the Before and After documents, shows the
word-level edit diff and reports edits that the log does not mention.

## Purpose

A corrected document and its change log are delivered together. This tool proves the pair
agrees before delivery. Every logged Before and After pair is checked as an exact text
substring. Each word-level diff group is checked against the verified log rows, so an edit
made to the document without a matching log row is reported with approximate line numbers.

## Inputs

- Before text: the original document as plain text.
- After text: the proofread document as plain text.
- Change log CSV, optional: header `line,before,after,rule`, matching the sample layout in
  `tests/fixtures/changes.csv`. Extra columns are ignored and blank lines
  are skipped.

The **Load ClearBrief sample** button fills all three inputs from the shipped sample copy
embedded in `sample-data.js`. The copy matches the bundled proofreading fixtures in
`tests/fixtures/` byte for byte.

## Outputs

- Audit banner: PASS, FAIL, REVIEW LIMITED, EMPTY (no input) or INPUT NEEDED (a required document is empty).
- Counts: words before and after; word delta; total log rows and verified rows; flagged
  rows; unlogged edits; rule categories.
- Flags: unmatched before text; unmatched after text; missing fields; empty rows; duplicate
  rows; identical before and after text; malformed line numbers; change log header errors;
  logged change not mapping to an actual diff change (`no_matching_change`).
- Rule counts for verified rows.
- Unlogged edits with approximate Before and After line numbers.
- Word-level diff with deletions marked on the Before side and additions on the After side,
  plus a table of diff change groups.
- Download of a verified change log CSV with header `line,before,after,rule` containing only
  rows that passed verification.
- Download or copy of a Markdown audit summary generated locally.

Shipped sample result: 9 change log rows, 9 verified rows, 0 flagged rows, 0 unlogged edits,
325 words before and 327 words after.

## Done-for-you audit

The page shows a call to action above the footer. ClearBrief Studios can run the change-log
audit on a proofreading file and return written findings for USD 15. Orders go through the
Ko-fi commissions page at `https://ko-fi.com/clearbrief/commissions`, and the existing
`clearbrief.studios@proton.me` mailto link stays in the footer.

## Privacy

Files stay in the browser. File inputs are read with `FileReader`, the audit runs locally and
exports are built with `Blob` and `URL.createObjectURL`. The page makes no network request,
loads no remote script or font, needs no account and sends no upload. There is no storage
and no cookie use.

## Run

Open `index.html` directly in a modern browser, or serve the folder locally:

```bash
cd outputs/proofreading-changelog-verifier
python3 -m http.server 8080
```

Then visit `http://localhost:8080`.

## Tests

Node v22 is required. There are no external dependencies.

```bash
cd outputs/proofreading-changelog-verifier
node --test tests/*.mjs
```

The suite covers the shipped sample; an unmatched log row mutation; an unlogged edit
mutation; clean identical inputs; duplicate and empty rows; CSV parsing; line mapping;
verified CSV export; Markdown export; the large-input diff limit; static checks for local
assets and house style.

## Limits

- Word diff limit: 1200 words per side and 1600000 comparison cells. Larger differing inputs
  skip the diff and return status REVIEW LIMITED after word counts and log row checks. The
  unlogged edit check is not claimed as complete in that state.
- Diff tokens are whitespace-separated words. A whitespace-only change is not reported as an
  unlogged edit.
- Log rows are matched with exact case-sensitive substring search at the first occurrence.
  Repeated passages could match the first occurrence instead of the edited one.
- Logged line numbers are compared with the line found in Before. A mismatch is shown on the
  verified row as a warning and does not fail the audit.
- Unlogged edit line numbers come from diff token positions and are approximate when a
  rewrite spans lines.
- CSV export includes verified rows only. Flagged rows and unlogged edits live in the
  Markdown audit summary.
- Inputs are plain UTF-8 text. Binary document formats such as DOCX and PDF are not parsed.
