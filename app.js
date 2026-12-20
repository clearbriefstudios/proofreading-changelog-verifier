(function () {
  "use strict";

  var V = globalThis.ClearBriefVerifier;
  var SAMPLE = globalThis.CLEARBRIEF_SAMPLE;
  var currentAudit = null;
  var currentMarkdown = "";

  function byId(id) { return document.getElementById(id); }

  function make(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function clear(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
  }

  function auditNow() {
    var before = byId("before-input").value;
    var after = byId("after-input").value;
    var csv = byId("csv-input").value;
    currentAudit = V.audit(before, after, csv);
    currentMarkdown = V.buildMarkdownSummary(currentAudit);
    render(currentAudit);
  }

  function render(result) {
    renderBanner(result);
    renderMetrics(result);
    renderRules(result);
    renderFlagged(result);
    renderUnlogged(result);
    renderDiff(result);
    renderDiffList(result);
    updateExportButtons(result);
  }

  function renderBanner(result) {
    var banner = byId("status-banner");
    var known = result.status === "pass" || result.status === "limited" || result.status === "fail";
    banner.className = "status-banner " + (known ? result.status : "neutral");
    clear(banner);
    var validationErrors = result.validationErrors || [];
    var title;
    if (result.status === "empty") {
      title = "NO INPUT: Enter Before and After text to run the audit.";
    } else if (result.status === "invalid") {
      title = "INPUT NEEDED: Add the missing document text before auditing.";
    } else if (result.status === "pass") {
      title = "PASS: the change log matches the document.";
    } else if (result.status === "limited") {
      title = "REVIEW LIMITED: log rows passed but the word diff was skipped.";
    } else {
      title = "FAIL: the change log needs review before delivery.";
    }
    banner.appendChild(make("span", "title", title));
    var detail = make("span", "detail");
    if (result.status === "empty") {
      detail.textContent = "The Before and After fields are empty, so no audit has run and no pass or fail result is shown.";
    } else if (result.status === "invalid") {
      detail.textContent = validationErrors.join(". ") + ". No pass or fail result is shown until both documents are present.";
    } else if (result.limited) {
      detail.textContent = result.limitedReason + " Word counts and log row checks still ran.";
    } else if (result.status === "pass") {
      detail.textContent = result.verifiedCount + " logged change" + (result.verifiedCount === 1 ? "" : "s") +
        " verified across " + result.wordCountBefore + " to " + result.wordCountAfter + " words. No unlogged edits found.";
    } else {
      var parts = [];
      if (result.logErrors.length) parts.push(result.logErrors.length + " change log problem" + (result.logErrors.length === 1 ? "" : "s"));
      if (result.flaggedCount) parts.push(result.flaggedCount + " flagged row" + (result.flaggedCount === 1 ? "" : "s"));
      if (result.unloggedCount) parts.push(result.unloggedCount + " unlogged edit" + (result.unloggedCount === 1 ? "" : "s"));
      detail.textContent = parts.join(", ") + ". See the sections below for row and line details.";
    }
    banner.appendChild(detail);
  }

  function renderMetrics(result) {
    var metrics = byId("metrics");
    clear(metrics);
    var needsInput = !!(result.validationErrors && result.validationErrors.length);
    function card(label, value, sub, tone) {
      var node = make("div", "metric" + (tone ? " " + tone : ""));
      node.appendChild(make("span", "label", label));
      node.appendChild(make("span", "value", value));
      if (sub) node.appendChild(make("span", "sub", sub));
      metrics.appendChild(node);
    }
    card("Words", result.wordCountBefore + " to " + result.wordCountAfter,
      "delta " + (result.wordDelta >= 0 ? "+" : "") + result.wordDelta);
    card("Verified log rows", result.verifiedCount + " / " + result.totalRows,
      needsInput ? "waiting for input" : (result.flaggedCount ? result.flaggedCount + " flagged" : "all rows verified"),
      needsInput ? "" : (result.flaggedCount ? "bad" : "good"));
    card("Flagged log rows", String(result.flaggedCount + result.logErrors.length),
      needsInput ? "waiting for input" : (result.logErrors.length ? "includes header or CSV errors" : "unmatched or malformed"),
      needsInput ? "" : ((result.flaggedCount + result.logErrors.length) ? "bad" : "good"));
    card("Unlogged edits", (result.limited || needsInput) ? "n/a" : String(result.unloggedCount),
      needsInput ? "input needed" : (result.limited ? "diff skipped" : "edits missing from the log"),
      (result.limited || needsInput) ? "" : (result.unloggedCount ? "bad" : "good"));
    card("Rule categories", String(result.ruleCounts.length), "from verified rows");
  }

  function renderRules(result) {
    var host = byId("rules");
    clear(host);
    if (!result.ruleCounts.length) {
      host.appendChild(make("p", "empty-state", "No verified change rules in this audit."));
      return;
    }
    result.ruleCounts.forEach(function (entry) {
      var row = make("div", "rule-row");
      row.appendChild(make("span", "", entry.rule));
      row.appendChild(make("span", "rule-count", String(entry.count)));
      host.appendChild(row);
    });
  }

  function renderFlagged(result) {
    var host = byId("flagged");
    clear(host);
    if (result.logErrors.length) {
      result.logErrors.forEach(function (err) {
        host.appendChild(make("p", "empty-state", err));
      });
    }
    var warnings = result.verifiedRows.filter(function (row) {
      return row.issues && row.issues.length;
    });
    if (warnings.length) {
      var warningBox = make("div", "row-warnings");
      warningBox.appendChild(make("p", "warning-title", "Warnings on verified rows"));
      warnings.forEach(function (row) {
        warningBox.appendChild(make("p", "warning-item",
          "Row " + row.rowNumber + " (CSV line " + row.csvLine + "): " + row.issues.join("; ")));
      });
      host.appendChild(warningBox);
    }
    if (!result.flaggedRows.length) {
      if (!result.logErrors.length && !warnings.length) host.appendChild(make("p", "empty-state", "No flagged log rows."));
      return;
    }
    var wrap = make("div", "table-wrap");
    var table = make("table");
    var head = document.createElement("thead");
    var headRow = document.createElement("tr");
    ["Row", "CSV line", "Status", "Detail"].forEach(function (name) {
      headRow.appendChild(make("th", "", name));
    });
    head.appendChild(headRow);
    table.appendChild(head);
    var body = document.createElement("tbody");
    result.flaggedRows.forEach(function (row) {
      var tr = document.createElement("tr");
      tr.appendChild(make("td", "", String(row.rowNumber)));
      tr.appendChild(make("td", "", String(row.csvLine)));
      var statusCell = document.createElement("td");
      statusCell.appendChild(make("span", "status-tag", row.status.replace(/_/g, " ")));
      tr.appendChild(statusCell);
      tr.appendChild(make("td", "", row.issues.join("; ")));
      body.appendChild(tr);
    });
    table.appendChild(body);
    wrap.appendChild(table);
    host.appendChild(wrap);
  }

  function renderUnlogged(result) {
    var host = byId("unlogged");
    clear(host);
    if (result.validationErrors && result.validationErrors.length) {
      host.appendChild(make("p", "empty-state", "Unlogged edits are not checked until both documents are present."));
      return;
    }
    if (result.limited) {
      host.appendChild(make("p", "empty-state", "Unlogged edits were not checked because the word diff was skipped."));
      return;
    }
    if (!result.unloggedEdits.length) {
      host.appendChild(make("p", "empty-state", "No unlogged edits. Every word-level change is covered by a verified log row."));
      return;
    }
    result.unloggedEdits.forEach(function (edit) {
      var card = make("div", "edit-card");
      card.appendChild(make("div", "edit-meta",
        "Before line " + (edit.beforeLine == null ? "?" : edit.beforeLine) +
        " · After line " + (edit.afterLine == null ? "?" : edit.afterLine)));
      var pair = make("div", "edit-pair");
      pair.appendChild(make("div", "old", edit.beforeText ? "- " + edit.beforeText : "(no removed words)"));
      pair.appendChild(make("div", "new", edit.afterText ? "+ " + edit.afterText : "(no added words)"));
      card.appendChild(pair);
      host.appendChild(card);
    });
  }

  function renderSideDiff(container, text, ops, side) {
    clear(container);
    if (!ops) {
      container.textContent = text;
      return;
    }
    var ranges = [];
    ops.forEach(function (op) {
      if (side === "before" && op.type === "delete") {
        ranges.push({ start: op.start, end: op.end, tag: "del" });
      } else if (side === "after" && op.type === "insert") {
        ranges.push({ start: op.start, end: op.end, tag: "ins" });
      }
    });
    var pos = 0;
    ranges.forEach(function (range) {
      if (range.start > pos) {
        container.appendChild(document.createTextNode(text.slice(pos, range.start)));
      }
      var mark = document.createElement(range.tag);
      mark.textContent = text.slice(range.start, range.end);
      container.appendChild(mark);
      pos = range.end;
    });
    if (pos < text.length) container.appendChild(document.createTextNode(text.slice(pos)));
  }

  function renderDiff(result) {
    var beforeText = byId("before-input").value;
    var afterText = byId("after-input").value;
    var note = byId("diff-note");
    if (result.validationErrors && result.validationErrors.length) {
      note.textContent = "Enter both documents to see the word-level diff.";
      renderSideDiff(byId("diff-before"), beforeText, null, "before");
      renderSideDiff(byId("diff-after"), afterText, null, "after");
      return;
    }
    if (result.limited) {
      note.textContent = result.limitedReason;
      renderSideDiff(byId("diff-before"), beforeText, null, "before");
      renderSideDiff(byId("diff-after"), afterText, null, "after");
      return;
    }
    if (result.diff.identical) {
      note.textContent = "Before and After are identical. No word changes.";
    } else {
      note.textContent = result.diff.hunks.length + " change group" + (result.diff.hunks.length === 1 ? "" : "s") +
        " found by word-level LCS diff. Removed words are marked on the left, added words on the right.";
    }
    renderSideDiff(byId("diff-before"), beforeText, result.diff.ops, "before");
    renderSideDiff(byId("diff-after"), afterText, result.diff.ops, "after");
  }

  function renderDiffList(result) {
    var host = byId("diff-list");
    clear(host);
    if (result.validationErrors && result.validationErrors.length) {
      host.appendChild(make("p", "empty-state", "The word diff is not checked until both documents are present."));
      return;
    }
    if (result.limited) {
      host.appendChild(make("p", "empty-state", "The word diff was skipped for this input size."));
      return;
    }
    if (!result.diff.hunks.length) {
      host.appendChild(make("p", "empty-state", "No word changes between Before and After."));
      return;
    }
    var wrap = make("div", "table-wrap");
    var table = make("table");
    var head = document.createElement("thead");
    var headRow = document.createElement("tr");
    ["Before line", "After line", "Before text", "After text"].forEach(function (name) {
      headRow.appendChild(make("th", "", name));
    });
    head.appendChild(headRow);
    table.appendChild(head);
    var body = document.createElement("tbody");
    result.diff.hunks.forEach(function (hunk) {
      var tr = document.createElement("tr");
      tr.appendChild(make("td", "num", hunk.beforeLine == null ? "" : String(hunk.beforeLine)));
      tr.appendChild(make("td", "num", hunk.afterLine == null ? "" : String(hunk.afterLine)));
      tr.appendChild(make("td", "", hunk.beforeText || "(none)"));
      tr.appendChild(make("td", "", hunk.afterText || "(none)"));
      body.appendChild(tr);
    });
    table.appendChild(body);
    wrap.appendChild(table);
    host.appendChild(wrap);
  }

  function updateExportButtons(result) {
    var hasVerified = result.verifiedCount > 0;
    byId("csv-btn").disabled = !hasVerified;
    byId("md-btn").disabled = false;
    byId("copy-btn").disabled = false;
  }

  function downloadText(filename, text, mime) {
    var blob = new Blob([text], { type: mime });
    var url = URL.createObjectURL(blob);
    var link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function copyMarkdown() {
    if (!currentMarkdown) return;
    var button = byId("copy-btn");
    function done(ok) {
      button.textContent = ok ? "Copied" : "Copy failed";
      setTimeout(function () { button.textContent = "Copy Markdown"; }, 1600);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(currentMarkdown).then(function () { done(true); }, function () { fallbackCopy(done); });
    } else {
      fallbackCopy(done);
    }
  }

  function fallbackCopy(done) {
    try {
      var area = document.createElement("textarea");
      area.value = currentMarkdown;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.appendChild(area);
      area.select();
      var ok = document.execCommand("copy");
      document.body.removeChild(area);
      done(ok);
    } catch (err) {
      done(false);
    }
  }

  function loadSample() {
    if (!SAMPLE) return;
    byId("before-input").value = SAMPLE.before;
    byId("after-input").value = SAMPLE.after;
    byId("csv-input").value = SAMPLE.changesCsv;
    auditNow();
  }

  function clearAll() {
    byId("before-input").value = "";
    byId("after-input").value = "";
    byId("csv-input").value = "";
    auditNow();
  }

  function wireFile(inputId, targetId) {
    var input = byId(inputId);
    input.addEventListener("change", function () {
      var file = input.files && input.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        byId(targetId).value = String(reader.result || "");
        input.value = "";
      };
      reader.readAsText(file);
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    if (!V) {
      var banner = byId("status-banner");
      banner.className = "status-banner fail";
      banner.textContent = "The verifier script did not load.";
      return;
    }
    byId("sample-btn").addEventListener("click", loadSample);
    byId("clear-btn").addEventListener("click", clearAll);
    byId("run-btn").addEventListener("click", auditNow);
    byId("csv-btn").addEventListener("click", function () {
      if (!currentAudit) return;
      downloadText("verified-change-log.csv", V.buildVerifiedCsv(currentAudit), "text/csv;charset=utf-8");
    });
    byId("md-btn").addEventListener("click", function () {
      if (!currentAudit) return;
      downloadText("change-log-audit.md", currentMarkdown, "text/markdown;charset=utf-8");
    });
    byId("copy-btn").addEventListener("click", copyMarkdown);
    wireFile("before-file", "before-input");
    wireFile("after-file", "after-input");
    wireFile("csv-file", "csv-input");
    loadSample();
  });
})();
