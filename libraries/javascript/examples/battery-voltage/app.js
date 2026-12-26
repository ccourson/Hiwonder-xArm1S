import { Controller, WebHIDTransport, WebSerialTransport, VirtualTransport, VERSION } from "../../src/index.js";

const $ = id => document.getElementById(id);
let controller;
let pending = false;
$("version").textContent = VERSION;
$("support").textContent = [
  "Secure context: " + (globalThis.isSecureContext ? "yes" : "no"),
  "WebHID: " + (WebHIDTransport.available ? "available" : "unavailable"),
  "WebSerial: " + (WebSerialTransport.available ? "available" : "unavailable"),
].join(" · ");

function log(message) {
  const line = "[" + new Date().toLocaleTimeString() + "] " + message;
  const lines = [...$("log").textContent.split("\n").filter(Boolean), line].slice(-100);
  $("log").textContent = lines.join("\n");
  $("log").scrollTop = $("log").scrollHeight;
}

function render() {
  const state = controller?.state ?? "disconnected";
  $("status").textContent = pending ? "Working…" : state[0].toUpperCase() + state.slice(1);
  $("connect").disabled = pending || state !== "disconnected";
  $("disconnect").disabled = pending || state === "disconnected";
  $("read").disabled = pending || state !== "connected";
  $("model").disabled = $("transport").disabled = pending || state !== "disconnected";
}

async function run(action) {
  if (pending) return;
  pending = true;
  render();
  try { await action(); }
  catch (error) { log("ERROR: " + (error.code ? error.code + ": " : "") + error.message); }
  finally { pending = false; render(); }
}

$("connect").addEventListener("click", () => run(async () => {
  const model = $("model").value;
  const mode = $("transport").value;
  // The device chooser must be invoked within the button's user activation.
  const transport = mode === "hid" ? await WebHIDTransport.request()
    : mode === "serial" ? await WebSerialTransport.request() : new VirtualTransport(model);
  controller = new Controller({ model, transport });
  $("voltage").textContent = "—";
  $("details").textContent = "No reading yet";
  await controller.connect();
  log("Connected: " + model + " via " + mode + (mode === "virtual" ? " (simulated)" : ""));
}));
$("read").addEventListener("click", () => run(async () => {
  $("voltage").textContent = "—";
  $("details").textContent = "Reading…";
  try {
    const mv = await controller.getBatteryMillivolts();
    $("voltage").textContent = (mv / 1000).toFixed(3);
    const simulated = $("transport").value === "virtual";
    $("details").textContent = mv + " mV · " + (simulated ? "Simulated value" : "Hardware reading");
    log("Battery voltage: " + (mv / 1000).toFixed(3) + " V" + (simulated ? " (simulated)" : ""));
  } catch (error) {
    $("details").textContent = "Reading failed";
    throw error;
  }
}));
$("disconnect").addEventListener("click", () => run(async () => {
  await controller.disconnect();
  log("Disconnected.");
  $("voltage").textContent = "—";
  $("details").textContent = "No reading yet";
}));
$("clear").addEventListener("click", () => { $("log").textContent = ""; });
// While idle, refresh controls if a device disconnect event faults the session.
setInterval(() => {
  if (!pending && controller?.state === "faulted" && $("status").textContent !== "Faulted") {
    log("Connection fault: " + (controller.lastError?.message ?? "Unknown error"));
    $("voltage").textContent = "—";
    $("details").textContent = "Connection fault; disconnect before reconnecting";
    render();
  }
}, 250);
render();
log("Ready. Choose a model and transport.");
