import { traceSummary } from "./diagnostics.js";

const $ = id => document.getElementById(id);
const text = (id, value) => { $(id).textContent = value; };
const element = (tag, cls, content) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (content !== undefined) node.textContent = content;
  return node;
};

export function mountDiagnostics({ trace, note }) {
  let selected = null, following = true;
  $("diagnostic-filter").value = "all";
  function showEntry(entry) {
    if (!entry) {
      text("diagnostic-detail", "Select an event to inspect it.");
      $("diagnostic-bytes").hidden = $("diagnostic-fields").hidden = true;
      return;
    }
    text("diagnostic-detail", [entry.timestamp, "#" + entry.sequence, entry.model ?? "offline",
      entry.transport ?? "offline", entry.direction, entry.layer, entry.phase, entry.disposition,
      entry.exchange === undefined ? null : "exchange " + entry.exchange,
      entry.reportId === undefined ? null : "report ID " + entry.reportId,
      entry.expectedCommand == null ? null : "expected command 0x" + entry.expectedCommand.toString(16).toUpperCase(),
      entry.code, entry.message].filter(Boolean).join(" · "));
    const bytes = entry.bytes;
    $("diagnostic-bytes").hidden = !bytes;
    if (bytes) text("diagnostic-bytes", entry.hex);
    const fields = entry.fields ?? entry.result ?? (entry.targets ? { targets: entry.targets, durationMs: entry.durationMs } : null);
    $("diagnostic-fields").hidden = !fields;
    if (fields) text("diagnostic-fields", JSON.stringify(fields, null, 2));
  }
  function refresh() {
    const count = trace.size, errors = trace.errorCount;
    text("diagnostic-badge", errors);
    $("diagnostic-badge").hidden = errors === 0;
    $("diagnostic-export").disabled = $("diagnostic-clear").disabled = count === 0;
    text("diagnostic-count", count + " events · " + errors + " errors" +
      (trace.dropped ? " · " + trace.dropped + " older events dropped" : ""));
    if ($("pane-diagnostics").hidden) return;
    const filter = $("diagnostic-filter").value;
    const entries = filter === "fault" ? trace.lastFault : trace.entries.filter(e =>
      filter === "all" || (filter === "report" && e.layer === "hid-report") ||
      (filter === "logical" && e.layer === "logical") || (filter === "errors" && e.direction === "ERROR") ||
      (filter === "notes" && e.direction === "NOTE"));
    if (following || !entries.some(e => e.sequence === selected)) selected = entries.at(-1)?.sequence ?? null;
    const visible = entries.slice(-60);
    // Keep a manually selected older entry accessible until evicted or filtered out.
    if (selected !== null && !visible.some(e => e.sequence === selected)) {
      const pinned = entries.find(e => e.sequence === selected);
      if (pinned) visible.unshift(pinned);
    }
    const list = $("diagnostic-list"); list.replaceChildren();
    if (!visible.length) list.append(element("p", "empty", "No matching events."));
    for (const entry of visible.reverse()) {
      const row = element("button", "diagnostic-row" + (entry.direction === "ERROR" ? " error" : ""));
      row.type = "button"; row.setAttribute("aria-pressed", String(entry.sequence === selected));
      row.append(element("span", "diagnostic-time", entry.timestamp.slice(11, 23)),
        element("strong", "diagnostic-direction", entry.direction + (entry.layer === "hid-report" ? " HID" : "")),
        element("span", "diagnostic-summary", traceSummary(entry)));
      row.addEventListener("click", () => { selected = entry.sequence; following = false; refresh(); });
      list.append(row);
    }
    showEntry(entries.find(e => e.sequence === selected));
    $("diagnostic-latest").setAttribute("aria-pressed", String(following));
  }
  $("diagnostic-filter").addEventListener("change", () => { selected = null; following = true; refresh(); });
  $("diagnostic-latest").addEventListener("click", () => { following = true; refresh(); });
  $("diagnostic-mark").addEventListener("click", () => {
    const message = $("diagnostic-note").value.trim();
    if (!message) return;
    note(message); $("diagnostic-note").value = ""; refresh();
  });
  $("diagnostic-clear").addEventListener("click", () => {
    if (!globalThis.confirm("Clear the trace and saved last-fault window? Export first if you need the evidence.")) return;
    selected = null; following = true; trace.clear(); refresh();
  });
  $("diagnostic-export").addEventListener("click", () => {
    const blob = new Blob([JSON.stringify(trace.export(), null, 2) + "\n"], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = element("a"); link.href = url;
    link.download = "xarm-studio-diagnostics-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  refresh();
  return { refresh };
}
