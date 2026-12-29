import { protocol } from "../../../libraries/javascript/src/index.js";

const hex = bytes => Array.from(bytes, b => b.toString(16).padStart(2, "0").toUpperCase()).join(" ");
const u16 = (bytes, i) => bytes[i] | (bytes[i + 1] << 8);
const names = { 3: "Servo movement", 15: "Battery voltage", 20: "Servo off", 21: "Servo positions" };

/** Inspect the reported shape, not whether the reply is valid for its request.
 * Position records are candidates only; the controller's validator is authoritative.
 */
export function describePacket(bytes, direction, layer, reportId) {
  try {
    const { command, payload, packet } = layer === "hid-report"
      ? protocol.decodeHidReport(bytes, reportId) : protocol.decodeFrame(bytes);
    const fields = { command, commandHex: "0x" + hex([command]), name: names[command] ?? "Unknown command",
      declaredLength: packet[2], payloadLength: payload.length, payload: Array.from(payload) };
    if (command === 0x15 && payload.length) {
      fields.reportedCount = payload[0];
      if (direction === "TX") fields.requestedIds = Array.from(payload.slice(1));
      else {
        fields.positionRecords = [];
        for (let i = 1; i + 2 < payload.length; i += 3)
          fields.positionRecords.push({ id: payload[i], position: u16(payload, i + 1) });
        fields.countMatchesPayload = payload.length === 1 + 3 * payload[0];
      }
    } else if (direction === "TX" && command === 3 && payload.length >= 3) {
      fields.reportedCount = payload[0];
      fields.durationMs = u16(payload, 1);
      fields.targets = [];
      for (let i = 3; i + 2 < payload.length; i += 3)
        fields.targets.push({ id: payload[i], position: u16(payload, i + 1) });
    } else if (direction === "RX" && command === 15 && payload.length === 2) {
      fields.millivolts = u16(payload, 0);
    }
    return fields;
  } catch (error) {
    return { framingError: error.code ?? "error", message: error.message };
  }
}

/** Local, bounded trace. The last fault window is retained separately even if
 * subsequent traffic rolls the normal log over. No automatic persistence.
 */
export class DiagnosticTrace {
  #entries = [];
  #sequence = 0;
  #lastFault = [];
  #dropped = 0;
  #limit;
  #onChange;
  constructor({ limit = 1500, onChange = () => {} } = {}) {
    if (!Number.isInteger(limit) || limit < 1) throw new RangeError("Invalid trace limit");
    this.#limit = limit; this.#onChange = onChange;
  }
  get entries() { return structuredClone(this.#entries); }
  get lastFault() { return structuredClone(this.#lastFault); }
  get size() { return this.#entries.length; }
  get dropped() { return this.#dropped; }
  get errorCount() { return this.#entries.filter(e => e.direction === "ERROR").length; }
  #notify() { try { this.#onChange(); } catch { /* Logging must be passive. */ } }
  add(event) {
    const entry = { ...structuredClone(event), sequence: ++this.#sequence, timestamp: new Date().toISOString() };
    if (entry.bytes) {
      entry.bytes = Array.from(entry.bytes);
      entry.hex = hex(entry.bytes);
      entry.fields = describePacket(entry.bytes, entry.direction, entry.layer, entry.reportId);
    }
    this.#entries.push(entry);
    if (this.#entries.length > this.#limit) { this.#entries.shift(); this.#dropped++; }
    if (entry.disposition === "connection-faulted") this.#lastFault = this.#entries.slice(-80);
    this.#notify();
  }
  clear() { this.#entries = []; this.#lastFault = []; this.#dropped = 0; this.#notify(); }
  export() {
    return { format: "xarm-studio-diagnostics", version: 1, exportedAt: new Date().toISOString(),
      dropped: this.#dropped, entries: this.entries, lastFaultWindow: this.lastFault };
  }
}

export function traceSummary(entry) {
  const { fields: f } = entry;
  if (!f) return entry.code ? entry.code + " · " + entry.message : entry.message ?? entry.disposition ?? "";
  if (f.framingError) return "Framing: " + f.framingError;
  const parts = [f.commandHex, f.name, f.payloadLength + " payload bytes"];
  if (f.reportedCount !== undefined) parts.push("count " + f.reportedCount);
  if (f.requestedIds) parts.push("S" + f.requestedIds.join(", S"));
  if (f.targets) parts.push(f.targets.map(p => "S" + p.id + "=" + p.position).join(" · "));
  if (f.positionRecords) parts.push(f.positionRecords.map(p => "S" + p.id + "=" + p.position).join(" · "));
  return parts.join(" · ");
}
