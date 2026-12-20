import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(projectDir, "..", "..");
const fixturesDir = path.join(repoRoot, "data", "deliverables", "proofreading");
const require = createRequire(import.meta.url);
const V = require(path.join(projectDir, "verifier.js"));
const SAMPLE = require(path.join(projectDir, "sample-data.js"));

const sampleAudit = V.audit(SAMPLE.before, SAMPLE.after, SAMPLE.changesCsv);

test("embedded sample matches the real local fixtures", () => {
  assert.equal(SAMPLE.before, fs.readFileSync(path.join(fixturesDir, "before.txt"), "utf8"));
  assert.equal(SAMPLE.after, fs.readFileSync(path.join(fixturesDir, "after.txt"), "utf8"));
  assert.equal(SAMPLE.changesCsv, fs.readFileSync(path.join(fixturesDir, "changes.csv"), "utf8"));
});

test("shipped sample passes with 9 verified rows and 325 to 327 words", () => {
  assert.equal(sampleAudit.status, "pass");
  assert.equal(sampleAudit.pass, true);
  assert.equal(sampleAudit.wordCountBefore, 325);
  assert.equal(sampleAudit.wordCountAfter, 327);
  assert.equal(sampleAudit.wordDelta, 2);
  assert.equal(sampleAudit.totalRows, 9);
  assert.equal(sampleAudit.verifiedCount, 9);
  assert.equal(sampleAudit.flaggedCount, 0);
  assert.equal(sampleAudit.unloggedCount, 0);
  assert.equal(sampleAudit.logErrors.length, 0);
  assert.equal(sampleAudit.diff.limited, false);
  assert.equal(sampleAudit.diff.hunks.length, 9);
  assert.deepEqual(
    Object.fromEntries(sampleAudit.ruleCounts.map((entry) => [entry.rule, entry.count])),
    {
      "comma splice": 2,
      "subject-verb agreement": 2,
      "doubled word": 1,
      "heading does not match the section": 1,
      "inconsistent date format": 1,
      "misspelled word": 1,
      "run-on sentence": 1
    }
  );
  assert.ok(sampleAudit.verifiedRows.every((row) => row.lineMatches === true));
});

test("mutating a log row creates an unmatched before row and fails the audit", () => {
  const badCsv = SAMPLE.changesCsv.replace("stays with the sales team", "stays with the sales teams");
  const result = V.audit(SAMPLE.before, SAMPLE.after, badCsv);
  assert.equal(result.pass, false);
  assert.equal(result.status, "fail");
  assert.equal(result.flaggedCount, 1);
  const row = result.flaggedRows[0];
  assert.equal(row.status, "unmatched_before");
  assert.match(row.issues.join(" "), /Before text not found/);
  assert.ok(result.unloggedCount >= 1, "the edit is also reported as unlogged once its row is invalid");
});

test("mutating the after text creates an unlogged edit with mapped lines", () => {
  const changedAfter = SAMPLE.after.replace("Nothing visible changes at first.", "Nothing changes at first.");
  assert.notEqual(changedAfter, SAMPLE.after);
  const result = V.audit(SAMPLE.before, changedAfter, SAMPLE.changesCsv);
  assert.equal(result.pass, false);
  assert.equal(result.status, "fail");
  assert.equal(result.flaggedCount, 0);
  assert.equal(result.verifiedCount, 9);
  assert.equal(result.unloggedCount, 1);
  const edit = result.unloggedEdits[0];
  assert.equal(edit.beforeLine, 26);
  assert.equal(edit.afterLine, 26);
  assert.match(edit.beforeText, /visible/);
  assert.equal(result.wordCountBefore, 325);
  assert.equal(result.wordCountAfter, 326);
});

test("mutating the after side of a logged pair flags unmatched after", () => {
  const badAfter = SAMPLE.after.replace("stay with the sales team", "stays with the sales team");
  assert.notEqual(badAfter, SAMPLE.after);
  const result = V.audit(SAMPLE.before, badAfter, SAMPLE.changesCsv);
  assert.equal(result.pass, false);
  const row = result.flaggedRows.find((item) => item.status === "unmatched_after");
  assert.ok(row, "expected an unmatched_after row");
  assert.match(row.issues.join(" "), /After text not found/);
});

test("a wrong logged line number warns without failing a verified row", () => {
  const movedCsv = SAMPLE.changesCsv.replace(/^10,/m, "11,");
  const result = V.audit(SAMPLE.before, SAMPLE.after, movedCsv);
  assert.equal(result.pass, true);
  const row = result.verifiedRows[0];
  assert.equal(row.line, "11");
  assert.equal(row.foundBeforeLine, 10);
  assert.equal(row.lineMatches, false);
  assert.match(row.issues.join(" "), /Logged line 11; Before text line 10/);
});

test("clean identical inputs pass with zero changes", () => {
  const text = "One plain paragraph.\n\nWith a second line.\n";
  const result = V.audit(text, text, "");
  assert.equal(result.pass, true);
  assert.equal(result.status, "pass");
  assert.equal(result.totalRows, 0);
  assert.equal(result.verifiedCount, 0);
  assert.equal(result.flaggedCount, 0);
  assert.equal(result.unloggedCount, 0);
  assert.equal(result.wordCountBefore, result.wordCountAfter);
  assert.equal(result.diff.identical, true);
  assert.equal(result.diff.hunks.length, 0);
  assert.equal(V.buildVerifiedCsv(result), "line,before,after,rule\n");
  const markdown = V.buildMarkdownSummary(result, { generatedAt: "2026-12-20" });
  assert.match(markdown, /Status: PASS/);
  assert.match(markdown, /No verified changes\./);
  assert.match(markdown, /## Unlogged edits\n\nNone\./);
});

test("identical inputs with all edits unlogged reports each diff group", () => {
  const result = V.audit(SAMPLE.before, SAMPLE.after, "");
  assert.equal(result.pass, false);
  assert.equal(result.totalRows, 0);
  assert.equal(result.unloggedCount, 9);
  assert.ok(result.unloggedTokenCount > 0);
});

test("duplicate and empty rows are flagged with clear statuses", () => {
  const csv = [
    "line,before,after,rule",
    '10,"stays with the sales team","stay with the sales team",subject-verb agreement',
    '10,"stays with the sales team","stay with the sales team",subject-verb agreement',
    ",,,",
    "26,recieve,receive,",
    ""
  ].join("\n");
  const result = V.audit(SAMPLE.before, SAMPLE.after, csv);
  assert.equal(result.totalRows, 4);
  assert.equal(result.verifiedCount, 1);
  assert.equal(result.flaggedCount, 3);
  assert.deepEqual(result.flaggedRows.map((row) => row.status), ["duplicate", "empty", "missing_field"]);
  assert.match(result.flaggedRows[0].issues[0], /Duplicate of row 1/);
  assert.equal(result.pass, false);
});

test("header errors and malformed CSV quotes are reported", () => {
  const wrongHeader = V.audit(SAMPLE.before, SAMPLE.after, "line,old,new,rule\n1,a,b,c\n");
  assert.equal(wrongHeader.pass, false);
  assert.equal(wrongHeader.totalRows, 0);
  assert.equal(wrongHeader.logErrors.length, 1);
  assert.match(wrongHeader.logErrors[0], /missing required column/);

  const unterminated = V.audit("alpha beta", "alpha gamma", 'line,before,after,rule\n1,"alpha,gamma,rule\n');
  assert.equal(unterminated.pass, false);
  assert.ok(unterminated.logErrors.some((msg) => /Unterminated quoted field/.test(msg)));
});

test("CSV parser handles quoted commas, quotes and newlines", () => {
  const parsed = V.parseCsvText('line,before,after,rule\r\n3,"a, b","say ""hi""","rule, one"\r\n4,"line\nbreak","fixed","rule two"\r\n');
  assert.equal(parsed.rows.length, 2);
  assert.equal(parsed.rows[0].before, "a, b");
  assert.equal(parsed.rows[0].after, 'say "hi"');
  assert.equal(parsed.rows[0].rule, "rule, one");
  assert.equal(parsed.rows[1].before, "line\nbreak");
  assert.equal(parsed.rows[1].csvLine, 3);
});

test("line mapping is one-based and handles CRLF-free multiline text", () => {
  assert.equal(V.lineNumberAt("alpha\nbeta\ngamma", 0), 1);
  assert.equal(V.lineNumberAt("alpha\nbeta\ngamma", 6), 2);
  assert.equal(V.lineNumberAt("alpha\nbeta\ngamma", 11), 3);
  const tokens = V.tokenize("one two\nthree");
  assert.deepEqual(tokens.map((token) => token.line), [1, 1, 2]);
});

test("verified CSV export quotes fields and round-trips through the parser", () => {
  const exported = V.buildVerifiedCsv(sampleAudit);
  assert.ok(exported.startsWith("line,before,after,rule\n"));
  assert.equal(exported.trimEnd().split("\n").length, 10);
  const reparsed = V.parseCsvText(exported);
  assert.equal(reparsed.rows.length, 9);
  assert.deepEqual(
    reparsed.rows.map((row) => [row.line, row.before, row.after, row.rule]),
    sampleAudit.logRows.map((row) => [row.line, row.before, row.after, row.rule])
  );

  const tricky = [{
    line: "3",
    before: 'a, "quoted"',
    after: "line\nbreak",
    rule: "comma, rule",
    status: "verified"
  }, {
    line: "4",
    before: "unverified",
    after: "skip me",
    rule: "skip",
    status: "unmatched_before"
  }];
  const trickyCsv = V.buildVerifiedCsv(tricky);
  assert.equal(trickyCsv, 'line,before,after,rule\n3,"a, ""quoted""","line\nbreak","comma, rule"\n');
  const parsedTricky = V.parseCsvText(trickyCsv);
  assert.equal(parsedTricky.rows.length, 1);
  assert.equal(parsedTricky.rows[0].before, 'a, "quoted"');
  assert.equal(parsedTricky.rows[0].after, "line\nbreak");
});

test("Markdown audit export includes summary, rules, flagged rows and unlogged edits", () => {
  const passMd = V.buildMarkdownSummary(sampleAudit, { generatedAt: "2026-12-20" });
  assert.match(passMd, /^# Proofreading change-log audit/);
  assert.match(passMd, /Generated: 2026-12-20/);
  assert.match(passMd, /Status: PASS/);
  assert.match(passMd, /- Words before: 325/);
  assert.match(passMd, /- Words after: 327/);
  assert.match(passMd, /- Word delta: \+2/);
  assert.match(passMd, /- Verified rows: 9/);
  assert.match(passMd, /\| subject-verb agreement \| 2 \|/);
  assert.match(passMd, /\| 26 \| recieve \| receive \| misspelled word \|/);
  assert.match(passMd, /## Flagged log rows\n\nNone\./);
  assert.match(passMd, /## Unlogged edits\n\nNone\./);
  assert.ok(!/[\u2013\u2014]/.test(passMd));

  const badCsv = SAMPLE.changesCsv.replace("stays with the sales team", "stays with the sales teams");
  const badAfter = SAMPLE.after.replace("Nothing visible changes at first.", "Nothing changes at first.");
  const badAudit = V.audit(SAMPLE.before, badAfter, badCsv);
  const failMd = V.buildMarkdownSummary(badAudit, { generatedAt: "2026-12-20" });
  assert.match(failMd, /Status: FAIL/);
  assert.match(failMd, /\| 1 \| 2 \| unmatched_before \|/);
  assert.match(failMd, /## Unlogged edits/);
  assert.match(failMd, /\| 26 \| 26 \| visible \|  \|/);

  const pipeAudit = V.audit("alpha | beta", "alpha | gamma", "line,before,after,rule\n1,beta,gamma,pipe | rule");
  const pipeMd = V.buildMarkdownSummary(pipeAudit, { generatedAt: "2026-12-20" });
  assert.match(pipeMd, /pipe \\\| rule/);
});

test("large differing inputs skip the word diff but keep counts and log checks", () => {
  const wordsA = Array.from({ length: 1300 }, (_, i) => "word" + i).join(" ");
  const wordsB = wordsA.replace("word0", "changed0");
  const result = V.audit(wordsA, wordsB, "");
  assert.equal(result.limited, true);
  assert.equal(result.status, "limited");
  assert.equal(result.pass, false);
  assert.equal(result.wordCountBefore, 1300);
  assert.equal(result.wordCountAfter, 1300);
  assert.match(result.limitedReason, /Word diff skipped: 1300 words/);
  assert.equal(result.unloggedCount, 0);
  assert.match(V.buildMarkdownSummary(result, { generatedAt: "2026-12-20" }), /## Diff limit/);

  const smallLimit = V.audit(SAMPLE.before, SAMPLE.after, SAMPLE.changesCsv, { maxWords: 100 });
  assert.equal(smallLimit.limited, true);
  assert.equal(smallLimit.verifiedCount, 9);
});

test("static files use local assets only and include app, style and sample scripts", () => {
  const html = fs.readFileSync(path.join(projectDir, "index.html"), "utf8");
  const css = fs.readFileSync(path.join(projectDir, "style.css"), "utf8");
  const app = fs.readFileSync(path.join(projectDir, "app.js"), "utf8");
  const verifier = fs.readFileSync(path.join(projectDir, "verifier.js"), "utf8");
  assert.match(html, /<link rel="stylesheet" href="style\.css">/);
  assert.match(html, /<script src="verifier\.js"><\/script>/);
  assert.match(html, /<script src="sample-data\.js"><\/script>/);
  assert.match(html, /<script src="app\.js"><\/script>/);
  assert.match(html, /src="clearbrief-logo\.png"/);
  assert.ok(!/<script[^>]+src=["'](?:https?:)?\/\//i.test(html), "no remote script tag");
  assert.ok(!/<link[^>]+href=["'](?:https?:)?\/\//i.test(html), "no remote stylesheet or font tag");
  assert.ok(!/(?:src|href)=["']https?:\/\//i.test(html), "no remote asset or link in HTML");
  assert.ok(!/@import/i.test(css), "no CSS import");
  assert.ok(!/url\(\s*["']?https?:/i.test(css), "no remote CSS url");
  assert.ok(!/\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon/.test(app + verifier), "no network calls in scripts");
  assert.ok(!/https?:\/\//.test(app + verifier + css), "no remote URL in scripts or CSS");
  const logo = fs.statSync(path.join(projectDir, "clearbrief-logo.png"));
  assert.ok(logo.size > 1000, "logo file is present");
  assert.ok(fs.readFileSync(path.join(projectDir, "clearbrief-logo.png")).equals(
    fs.readFileSync(path.join(repoRoot, "data", "clearbrief_logo.png"))
  ), "logo is a local copy of the ClearBrief logo");
});

test("visible copy and README avoid em dashes, en dashes and remote loaders", () => {
  const files = ["index.html", "style.css", "app.js", "verifier.js", "README.md"];
  for (const name of files) {
    const text = fs.readFileSync(path.join(projectDir, name), "utf8");
    assert.ok(!/[\u2013\u2014]/.test(text), name + " must not contain em or en dashes");
  }
  const readme = fs.readFileSync(path.join(projectDir, "README.md"), "utf8");
  assert.match(readme, /node --test tests\/\*\.mjs/);
  assert.match(readme, /Files stay in the browser/i);
});
