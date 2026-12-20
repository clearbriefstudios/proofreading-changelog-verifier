(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.ClearBriefVerifier = factory();
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var COLUMNS = ["line", "before", "after", "rule"];
  var MAX_DIFF_WORDS = 1200;
  var MAX_DIFF_CELLS = 1600000;

  function countWords(text) {
    var value = String(text == null ? "" : text);
    var matches = value.match(/\S+/g);
    return matches ? matches.length : 0;
  }

  function lineNumberAt(text, index) {
    var value = String(text == null ? "" : text);
    var limit = Math.max(0, Math.min(Number(index) || 0, value.length));
    var line = 1;
    for (var i = 0; i < limit; i++) {
      if (value.charCodeAt(i) === 10) line++;
    }
    return line;
  }

  function tokenize(text) {
    var value = String(text == null ? "" : text);
    var tokens = [];
    var re = /\S+/g;
    var match;
    var line = 1;
    var scan = 0;
    while ((match = re.exec(value)) !== null) {
      for (var i = scan; i < match.index; i++) {
        if (value.charCodeAt(i) === 10) line++;
      }
      scan = match.index;
      tokens.push({
        text: match[0],
        start: match.index,
        end: match.index + match[0].length,
        line: line
      });
    }
    return tokens;
  }

  function parseCsvText(text) {
    var input = String(text == null ? "" : text);
    if (input.charCodeAt(0) === 0xfeff) input = input.slice(1);
    if (input.trim() === "") {
      return { empty: true, headerError: null, headers: [], rows: [], errors: [] };
    }

    var records = [];
    var fields = [];
    var field = "";
    var inQuotes = false;
    var quoteStarted = false;
    var line = 1;
    var recordStartLine = 1;
    var errors = [];
    var i = 0;

    function pushField() {
      fields.push(field);
      field = "";
      quoteStarted = false;
    }
    function pushRecord() {
      pushField();
      records.push({ fields: fields, line: recordStartLine });
      fields = [];
    }

    while (i < input.length) {
      var ch = input[i];
      if (inQuotes) {
        if (ch === '"') {
          if (input[i + 1] === '"') {
            field += '"';
            i += 2;
            continue;
          }
          inQuotes = false;
          i++;
          continue;
        }
        if (ch === "\n") line++;
        field += ch;
        i++;
        continue;
      }
      if (ch === '"' && field === "" && !quoteStarted) {
        inQuotes = true;
        quoteStarted = true;
        i++;
        continue;
      }
      if (ch === ",") {
        pushField();
        i++;
        continue;
      }
      if (ch === "\r" || ch === "\n") {
        if (ch === "\r" && input[i + 1] === "\n") i++;
        pushRecord();
        i++;
        line++;
        recordStartLine = line;
        continue;
      }
      field += ch;
      i++;
    }
    if (inQuotes) {
      errors.push({ line: recordStartLine, message: "Unterminated quoted field" });
    }
    if (field !== "" || fields.length > 0 || quoteStarted) pushRecord();

    var cleanRecords = [];
    for (var r = 0; r < records.length; r++) {
      var rec = records[r];
      if (rec.fields.length === 1 && rec.fields[0] === "") continue;
      cleanRecords.push(rec);
    }
    if (cleanRecords.length === 0) {
      return { empty: true, headerError: null, headers: [], rows: [], errors: errors };
    }

    var headerFields = cleanRecords[0].fields.map(function (name) {
      return String(name).trim().toLowerCase();
    });
    var missing = COLUMNS.filter(function (name) {
      return headerFields.indexOf(name) === -1;
    });
    if (missing.length > 0) {
      return {
        empty: false,
        headerError: "Change log is missing required column(s): " + missing.join(", ") + ". Expected header: line,before,after,rule.",
        headers: headerFields,
        rows: [],
        errors: errors
      };
    }

    var indices = {};
    COLUMNS.forEach(function (name) {
      indices[name] = headerFields.indexOf(name);
    });
    var rows = [];
    for (var k = 1; k < cleanRecords.length; k++) {
      var rowRecord = cleanRecords[k];
      var valueAt = function (name) {
        var idx = indices[name];
        return idx >= 0 && idx < rowRecord.fields.length ? rowRecord.fields[idx] : "";
      };
      rows.push({
        rowNumber: k,
        csvLine: rowRecord.line,
        rawLine: valueAt("line"),
        line: valueAt("line").trim(),
        before: valueAt("before"),
        after: valueAt("after"),
        rule: valueAt("rule").trim()
      });
    }
    return {
      empty: false,
      headerError: null,
      headers: headerFields,
      rows: rows,
      errors: errors
    };
  }

  function diffWords(beforeText, afterText, limits) {
    var opts = limits || {};
    var maxWords = opts.maxWords == null ? MAX_DIFF_WORDS : opts.maxWords;
    var maxCells = opts.maxCells == null ? MAX_DIFF_CELLS : opts.maxCells;
    var beforeTokens = tokenize(beforeText);
    var afterTokens = tokenize(afterText);
    var n = beforeTokens.length;
    var m = afterTokens.length;
    var identical = String(beforeText) === String(afterText);

    if (!identical && (n > maxWords || m > maxWords || n * m > maxCells)) {
      var reason = "Word diff skipped: " + n + " words in Before and " + m + " words in After exceed the limit of " +
        maxWords + " words per side and " + maxCells + " comparison cells.";
      return {
        limited: true,
        identical: false,
        reason: reason,
        ops: null,
        hunks: [],
        beforeTokens: beforeTokens,
        afterTokens: afterTokens,
        limits: { maxWords: maxWords, maxCells: maxCells }
      };
    }

    var ops = [];
    if (identical) {
      for (var t = 0; t < n; t++) {
        var bt = beforeTokens[t];
        var at = afterTokens[t];
        ops.push({
          type: "equal",
          before: bt.text,
          after: at.text,
          beforeStart: bt.start,
          beforeEnd: bt.end,
          afterStart: at.start,
          afterEnd: at.end,
          beforeLine: bt.line,
          afterLine: at.line
        });
      }
    } else {
      var dp = new Array(n + 1);
      for (var x = 0; x <= n; x++) dp[x] = new Uint16Array(m + 1);
      for (var p = n - 1; p >= 0; p--) {
        for (var q = m - 1; q >= 0; q--) {
          if (beforeTokens[p].text === afterTokens[q].text) {
            dp[p][q] = dp[p + 1][q + 1] + 1;
          } else {
            dp[p][q] = dp[p + 1][q] >= dp[p][q + 1] ? dp[p + 1][q] : dp[p][q + 1];
          }
        }
      }
      var bi = 0;
      var ai = 0;
      while (bi < n && ai < m) {
        if (beforeTokens[bi].text === afterTokens[ai].text) {
          var bTok = beforeTokens[bi];
          var aTok = afterTokens[ai];
          ops.push({
            type: "equal",
            before: bTok.text,
            after: aTok.text,
            beforeStart: bTok.start,
            beforeEnd: bTok.end,
            afterStart: aTok.start,
            afterEnd: aTok.end,
            beforeLine: bTok.line,
            afterLine: aTok.line
          });
          bi++;
          ai++;
        } else if (dp[bi + 1][ai] >= dp[bi][ai + 1]) {
          var dTok = beforeTokens[bi];
          ops.push({
            type: "delete",
            text: dTok.text,
            start: dTok.start,
            end: dTok.end,
            line: dTok.line
          });
          bi++;
        } else {
          var iTok = afterTokens[ai];
          ops.push({
            type: "insert",
            text: iTok.text,
            start: iTok.start,
            end: iTok.end,
            line: iTok.line
          });
          ai++;
        }
      }
      while (bi < n) {
        var dRest = beforeTokens[bi];
        ops.push({ type: "delete", text: dRest.text, start: dRest.start, end: dRest.end, line: dRest.line });
        bi++;
      }
      while (ai < m) {
        var iRest = afterTokens[ai];
        ops.push({ type: "insert", text: iRest.text, start: iRest.start, end: iRest.end, line: iRest.line });
        ai++;
      }
    }

    var hunks = [];
    var current = null;
    for (var o = 0; o < ops.length; o++) {
      var op = ops[o];
      if (op.type === "equal") {
        if (current) {
          hunks.push(current);
          current = null;
        }
        continue;
      }
      if (!current) {
        current = {
          deletes: [],
          inserts: [],
          beforeLine: null,
          afterLine: null,
          beforeStart: null,
          afterStart: null
        };
      }
      if (op.type === "delete") {
        current.deletes.push(op);
        if (current.beforeLine == null) current.beforeLine = op.line;
        if (current.beforeStart == null) current.beforeStart = op.start;
      } else {
        current.inserts.push(op);
        if (current.afterLine == null) current.afterLine = op.line;
        if (current.afterStart == null) current.afterStart = op.start;
      }
    }
    if (current) hunks.push(current);
    hunks.forEach(function (hunk) {
      hunk.beforeText = hunk.deletes.map(function (d) { return d.text; }).join(" ");
      hunk.afterText = hunk.inserts.map(function (ins) { return ins.text; }).join(" ");
    });

    return {
      limited: false,
      identical: identical,
      reason: null,
      ops: ops,
      hunks: hunks,
      beforeTokens: beforeTokens,
      afterTokens: afterTokens,
      limits: { maxWords: maxWords, maxCells: maxCells }
    };
  }

  function overlaps(startA, endA, startB, endB) {
    return startA < endB && startB < endA;
  }

  function overlapsAny(ops, type, start, end) {
    for (var i = 0; i < ops.length; i++) {
      var op = ops[i];
      if (op.type === type && overlaps(start, end, op.start, op.end)) return true;
    }
    return false;
  }

  function sameTokenText(leftText, rightText) {
    var leftTokens = tokenize(leftText);
    var rightTokens = tokenize(rightText);
    if (leftTokens.length !== rightTokens.length) return false;
    for (var i = 0; i < leftTokens.length; i++) {
      if (leftTokens[i].text !== rightTokens[i].text) return false;
    }
    return true;
  }

  function withoutChangeOps(text, spanStart, spanEnd, ops, type) {
    var length = spanEnd - spanStart;
    var skip = [];
    for (var i = 0; i < ops.length; i++) {
      var op = ops[i];
      if (op.type !== type || !overlaps(spanStart, spanEnd, op.start, op.end)) continue;
      var from = Math.max(op.start, spanStart) - spanStart;
      var to = Math.min(op.end, spanEnd) - spanStart;
      for (var j = from; j < to; j++) skip[j] = true;
    }
    var kept = [];
    for (var k = 0; k < length; k++) {
      if (!skip[k]) kept.push(text.charAt(spanStart + k));
    }
    return kept.join("");
  }

  function audit(beforeText, afterText, csvText, options) {
    var before = String(beforeText == null ? "" : beforeText);
    var after = String(afterText == null ? "" : afterText);
    var csv = String(csvText == null ? "" : csvText);
    var opts = options || {};
    var parsed = parseCsvText(csv);
    var logErrors = [];
    if (parsed.headerError) logErrors.push(parsed.headerError);
    parsed.errors.forEach(function (err) {
      logErrors.push("CSV line " + err.line + ": " + err.message);
    });

    var emptyBefore = before.trim() === "";
    var emptyAfter = after.trim() === "";
    var validationErrors = [];
    if (emptyBefore) validationErrors.push("Before text is empty");
    if (emptyAfter) validationErrors.push("After text is empty");
    var allInputsEmpty = emptyBefore && emptyAfter && csv.trim() === "";
    var diff = diffWords(before, after, opts);

    var rows = [];
    var seen = Object.create(null);
    for (var i = 0; i < parsed.rows.length; i++) {
      var raw = parsed.rows[i];
      var row = {
        rowNumber: raw.rowNumber,
        csvLine: raw.csvLine,
        line: raw.line,
        before: raw.before,
        after: raw.after,
        rule: raw.rule,
        status: "verified",
        issues: [],
        beforeStart: null,
        beforeEnd: null,
        afterStart: null,
        afterEnd: null,
        foundBeforeLine: null,
        foundAfterLine: null,
        lineMatches: null
      };
      var allEmpty = raw.rawLine.trim() === "" && raw.before.trim() === "" && raw.after.trim() === "" && raw.rule.trim() === "";
      if (allEmpty) {
        row.status = "empty";
        row.issues.push("Empty row");
        rows.push(row);
        continue;
      }

      var missing = [];
      if (row.line === "") missing.push("line");
      if (row.before.trim() === "") missing.push("before");
      if (row.after.trim() === "") missing.push("after");
      if (row.rule === "") missing.push("rule");
      if (missing.length > 0) {
        row.status = "missing_field";
        row.issues.push("Missing field: " + missing.join(", "));
        rows.push(row);
        continue;
      }

      var key = row.line + "\u0000" + row.before + "\u0000" + row.after + "\u0000" + row.rule;
      if (seen[key] != null) {
        row.status = "duplicate";
        row.issues.push("Duplicate of row " + seen[key]);
        rows.push(row);
        continue;
      }
      seen[key] = row.rowNumber;

      if (row.before === row.after) {
        row.status = "same_text";
        row.issues.push("Before and after text are identical");
        rows.push(row);
        continue;
      }
      if (!/^[1-9][0-9]*$/.test(row.line)) {
        row.status = "invalid_line";
        row.issues.push("Line must be a positive whole number");
        rows.push(row);
        continue;
      }

      var beforeIndex = before.indexOf(row.before);
      var afterIndex = after.indexOf(row.after);
      if (beforeIndex === -1 && afterIndex === -1) {
        row.status = "unmatched_both";
        row.issues.push("Before text not found in Before; after text not found in After");
      } else if (beforeIndex === -1) {
        row.status = "unmatched_before";
        row.issues.push("Before text not found in Before");
      } else if (afterIndex === -1) {
        row.status = "unmatched_after";
        row.issues.push("After text not found in After");
      } else {
        row.beforeStart = beforeIndex;
        row.beforeEnd = beforeIndex + row.before.length;
        row.afterStart = afterIndex;
        row.afterEnd = afterIndex + row.after.length;
        row.foundBeforeLine = lineNumberAt(before, beforeIndex);
        row.foundAfterLine = lineNumberAt(after, afterIndex);
        row.lineMatches = Number(row.line) === row.foundBeforeLine;
        if (!row.lineMatches) {
          row.issues.push("Logged line " + row.line + "; Before text line " + row.foundBeforeLine);
        }
        if (!diff.limited) {
          var mapsBefore = overlapsAny(diff.ops, "delete", row.beforeStart, row.beforeEnd);
          var mapsAfter = overlapsAny(diff.ops, "insert", row.afterStart, row.afterEnd);
          var mapsChange = false;
          if (mapsBefore && mapsAfter) mapsChange = true;
          else if (mapsAfter) {
            var afterWithoutInserts = withoutChangeOps(after, row.afterStart, row.afterEnd, diff.ops, "insert");
            mapsChange = sameTokenText(row.before, afterWithoutInserts);
          } else if (mapsBefore) {
            var beforeWithoutDeletes = withoutChangeOps(before, row.beforeStart, row.beforeEnd, diff.ops, "delete");
            mapsChange = sameTokenText(beforeWithoutDeletes, row.after);
          }
          if (!mapsChange) {
            row.status = "no_matching_change";
            row.issues.push("Logged change does not map to an actual diff change: neither span matches a changed word");
          }
        }
      }
      rows.push(row);
    }

    var verifiedRows = rows.filter(function (row) { return row.status === "verified"; });
    var flaggedRows = rows.filter(function (row) { return row.status !== "verified"; });

    var unloggedEdits = [];
    var unloggedTokenCount = 0;
    if (!diff.limited) {
      var active = null;
      var lastBeforeLine = null;
      var lastAfterLine = null;
      function flushUnlogged() {
        if (!active) return;
        unloggedEdits.push({
          beforeText: active.deletes.map(function (d) { return d.text; }).join(" "),
          afterText: active.inserts.map(function (ins) { return ins.text; }).join(" "),
          beforeLine: active.deletes.length ? active.deletes[0].line : active.fallbackBeforeLine,
          afterLine: active.inserts.length ? active.inserts[0].line : active.fallbackAfterLine,
          beforeStart: active.beforeStart,
          afterStart: active.afterStart
        });
        active = null;
      }
      for (var o = 0; o < diff.ops.length; o++) {
        var op = diff.ops[o];
        if (op.type === "equal") {
          flushUnlogged();
          lastBeforeLine = op.beforeLine;
          lastAfterLine = op.afterLine;
          continue;
        }
        var covered = false;
        if (op.type === "delete") {
          for (var vr = 0; vr < verifiedRows.length; vr++) {
            if (overlaps(op.start, op.end, verifiedRows[vr].beforeStart, verifiedRows[vr].beforeEnd)) {
              covered = true;
              break;
            }
          }
        } else {
          for (var vi = 0; vi < verifiedRows.length; vi++) {
            if (overlaps(op.start, op.end, verifiedRows[vi].afterStart, verifiedRows[vi].afterEnd)) {
              covered = true;
              break;
            }
          }
        }
        if (covered) {
          flushUnlogged();
          if (op.type === "delete") lastBeforeLine = op.line;
          else lastAfterLine = op.line;
          continue;
        }
        unloggedTokenCount++;
        if (!active) {
          active = {
            deletes: [],
            inserts: [],
            beforeStart: null,
            afterStart: null,
            fallbackBeforeLine: lastBeforeLine,
            fallbackAfterLine: lastAfterLine
          };
        }
        if (op.type === "delete") {
          active.deletes.push(op);
          if (active.beforeStart == null) active.beforeStart = op.start;
        } else {
          active.inserts.push(op);
          if (active.afterStart == null) active.afterStart = op.start;
        }
      }
      flushUnlogged();
    }

    var wordCountBefore = countWords(before);
    var wordCountAfter = countWords(after);
    var ruleMap = Object.create(null);
    verifiedRows.forEach(function (row) {
      ruleMap[row.rule] = (ruleMap[row.rule] || 0) + 1;
    });
    var ruleCounts = Object.keys(ruleMap).map(function (rule) {
      return { rule: rule, count: ruleMap[rule] };
    }).sort(function (a, b) {
      if (b.count !== a.count) return b.count - a.count;
      return a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0;
    });

    var limited = diff.limited;
    var hasValidationErrors = validationErrors.length > 0;
    var pass = !hasValidationErrors && !limited && logErrors.length === 0 && flaggedRows.length === 0 && unloggedEdits.length === 0;
    var status;
    if (allInputsEmpty) status = "empty";
    else if (hasValidationErrors) status = "invalid";
    else if (pass) status = "pass";
    else if (limited && logErrors.length === 0 && flaggedRows.length === 0) status = "limited";
    else status = "fail";

    return {
      status: status,
      pass: pass,
      limited: limited,
      limitedReason: diff.reason,
      validationErrors: validationErrors,
      wordCountBefore: wordCountBefore,
      wordCountAfter: wordCountAfter,
      wordDelta: wordCountAfter - wordCountBefore,
      logRows: rows,
      totalRows: rows.length,
      verifiedRows: verifiedRows,
      verifiedCount: verifiedRows.length,
      flaggedRows: flaggedRows,
      flaggedCount: flaggedRows.length,
      unloggedEdits: unloggedEdits,
      unloggedCount: unloggedEdits.length,
      unloggedTokenCount: unloggedTokenCount,
      ruleCounts: ruleCounts,
      diff: diff,
      logErrors: logErrors,
      limits: diff.limits
    };
  }

  function escapeCsvField(value) {
    var text = String(value == null ? "" : value);
    if (/[",\r\n]/.test(text)) {
      return '"' + text.replace(/"/g, '""') + '"';
    }
    return text;
  }

  function buildVerifiedCsv(result) {
    var rows = Array.isArray(result) ? result : (result && result.verifiedRows) || [];
    var lines = [COLUMNS.join(",")];
    rows.forEach(function (row) {
      if (row.status && row.status !== "verified") return;
      lines.push([
        escapeCsvField(row.line),
        escapeCsvField(row.before),
        escapeCsvField(row.after),
        escapeCsvField(row.rule)
      ].join(","));
    });
    return lines.join("\n") + "\n";
  }

  function mdCell(value) {
    return String(value == null ? "" : value)
      .replace(/\|/g, "\\|")
      .replace(/\r\n|\r|\n/g, "<br>");
  }

  function buildMarkdownSummary(result, options) {
    var opts = options || {};
    var generatedAt = opts.generatedAt || new Date().toISOString().slice(0, 10);
    var lines = [];
    lines.push("# Proofreading change-log audit");
    lines.push("");
    lines.push("Generated: " + generatedAt);
    lines.push("Status: " + String(result.status || "fail").toUpperCase());
    lines.push("");
    lines.push("## Summary");
    lines.push("");
    lines.push("- Words before: " + result.wordCountBefore);
    lines.push("- Words after: " + result.wordCountAfter);
    lines.push("- Word delta: " + (result.wordDelta >= 0 ? "+" : "") + result.wordDelta);
    lines.push("- Change log rows: " + result.totalRows);
    lines.push("- Verified rows: " + result.verifiedCount);
    lines.push("- Flagged rows: " + result.flaggedCount);
    var unloggedSummary;
    if (result.validationErrors && result.validationErrors.length > 0) {
      unloggedSummary = "not checked because a required document is empty";
    } else if (result.limited) {
      unloggedSummary = "not checked because the word diff was skipped";
    } else {
      unloggedSummary = String(result.unloggedCount);
    }
    lines.push("- Unlogged edits: " + unloggedSummary);
    lines.push("- Rule categories: " + result.ruleCounts.length);
    lines.push("");
    if (result.validationErrors && result.validationErrors.length > 0) {
      lines.push("## Input problems");
      lines.push("");
      result.validationErrors.forEach(function (err) { lines.push("- " + err); });
      lines.push("");
    }
    if (result.logErrors && result.logErrors.length > 0) {
      lines.push("## Change log problems");
      lines.push("");
      result.logErrors.forEach(function (err) { lines.push("- " + err); });
      lines.push("");
    }
    if (result.limited && result.limitedReason) {
      lines.push("## Diff limit");
      lines.push("");
      lines.push(result.limitedReason);
      lines.push("");
    }
    lines.push("## Rules");
    lines.push("");
    if (result.ruleCounts.length === 0) {
      lines.push("No verified rules.");
    } else {
      lines.push("| Rule | Verified changes |");
      lines.push("| --- | ---: |");
      result.ruleCounts.forEach(function (entry) {
        lines.push("| " + mdCell(entry.rule) + " | " + entry.count + " |");
      });
    }
    lines.push("");
    lines.push("## Verified changes");
    lines.push("");
    if (result.verifiedRows.length === 0) {
      lines.push("No verified changes.");
    } else {
      lines.push("| Line | Before | After | Rule | Warnings |");
      lines.push("| ---: | --- | --- | --- | --- |");
      result.verifiedRows.forEach(function (row) {
        var warnings = row.issues && row.issues.length ? row.issues.join("; ") : "";
        lines.push("| " + mdCell(row.line) + " | " + mdCell(row.before) + " | " + mdCell(row.after) + " | " + mdCell(row.rule) + " | " + mdCell(warnings) + " |");
      });
    }
    lines.push("");
    lines.push("## Flagged log rows");
    lines.push("");
    if (result.flaggedRows.length === 0) {
      lines.push("None.");
    } else {
      lines.push("| Row | CSV line | Status | Detail |");
      lines.push("| ---: | ---: | --- | --- |");
      result.flaggedRows.forEach(function (row) {
        lines.push("| " + row.rowNumber + " | " + row.csvLine + " | " + row.status + " | " + mdCell(row.issues.join("; ")) + " |");
      });
    }
    lines.push("");
    lines.push("## Unlogged edits");
    lines.push("");
    if (result.unloggedEdits.length === 0) {
      if (result.validationErrors && result.validationErrors.length > 0) lines.push("Not checked because a required document is empty.");
      else if (result.limited) lines.push("Not checked because the word diff was skipped.");
      else lines.push("None.");
    } else {
      lines.push("| Before line | After line | Before text | After text |");
      lines.push("| ---: | ---: | --- | --- |");
      result.unloggedEdits.forEach(function (edit) {
        lines.push("| " + (edit.beforeLine == null ? "" : edit.beforeLine) + " | " +
          (edit.afterLine == null ? "" : edit.afterLine) + " | " +
          mdCell(edit.beforeText) + " | " + mdCell(edit.afterText) + " |");
      });
    }
    lines.push("");
    lines.push("## Limits");
    lines.push("");
    lines.push("Word diff limit: " + (result.limits ? result.limits.maxWords : MAX_DIFF_WORDS) + " words per side and " +
      (result.limits ? result.limits.maxCells : MAX_DIFF_CELLS) + " comparison cells.");
    lines.push("Log rows match exact text substrings in Before and After. Unlogged edit line numbers are approximate.");
    lines.push("");
    return lines.join("\n");
  }

  return {
    COLUMNS: COLUMNS,
    MAX_DIFF_WORDS: MAX_DIFF_WORDS,
    MAX_DIFF_CELLS: MAX_DIFF_CELLS,
    countWords: countWords,
    lineNumberAt: lineNumberAt,
    tokenize: tokenize,
    parseCsvText: parseCsvText,
    diffWords: diffWords,
    audit: audit,
    escapeCsvField: escapeCsvField,
    buildVerifiedCsv: buildVerifiedCsv,
    buildMarkdownSummary: buildMarkdownSummary
  };
});
