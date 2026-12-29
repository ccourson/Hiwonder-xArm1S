import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { protocol as p } from "../../../libraries/javascript/src/index.js";
import { defaultCalibration } from "../src/viewer/geometry.js";
import { exportProfile, emptyStudy } from "../src/viewer/calibration-study.js";

class Element {
  constructor(tag = "div") {
    this.tagName = tag; this.children = []; this.handlers = {}; this.attributes = {};
    this.value = ""; this.checked = false; this.disabled = false; this.hidden = false; this.text = "";
  }
  set textContent(v) { this.text = String(v); this.children = []; }
  get textContent() { return this.text + this.children.map(c => c.textContent).join(""); }
  append(...items) { this.children.push(...items); }
  replaceChildren(...items) { this.text = ""; this.children = items; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(name, callback) { this.handlers[name] = callback; }
  async click() { if (!this.disabled && !this.hidden) return this.handlers.click?.({ target: this }); }
  async input() { return this.handlers.input?.({ target: this }); }
  async change() { return this.handlers.change?.({ target: this }); }
}
function find(node, predicate) {
  if (predicate(node)) return node;
  for (const child of node.children) { const result = find(child, predicate); if (result) return result; }
}
test("Studio UI wiring: offline drafts, virtual sequences, model separation and explicit full-range and bench physical guards", async () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const elements = Object.fromEntries([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, new Element()]));
  for (const [key, value] of Object.entries({ model: "xarm1s", transport: "virtual", duration: "1000", "step-duration": "10", "motion-policy": "full" })) elements[key].value = value;
  const device = new class extends EventTarget {
    vendorId = 0x0483; productId = 0x5750; opened = false;
    writes = []; positions = { 1: 548, 2: 509, 3: 522, 4: 502, 5: 486, 6: 496 };
    async open() { this.opened = true; }
    async close() { this.opened = false; }
    async sendReport(id, data) {
      const { command, payload } = p.decodeHidReport(data, id);
      this.writes.push(command);
      if (command === 0x15) {
        const reply = [payload[0]];
        for (const sid of payload.slice(1)) {
          const pos = this.positions[sid]; reply.push(sid, pos & 255, pos >>> 8);
        }
        const report = p.encodeHidReport(p.encodeFrame(command, reply));
        this.dispatchEvent(Object.assign(new Event("inputreport"), { reportId: 0, data: new DataView(report.buffer) }));
      } else if (command === 3) for (let i=3;i<payload.length;i+=3) this.positions[payload[i]] = payload[i+1] | (payload[i+2] << 8);
    }
  };
  const hid = new EventTarget(); hid.requestDevice = async () => [device];
  const saved = new Map(), frames = [];
  const ctx = new Proxy({ measureText: value => ({width:value.length*6}),
    createLinearGradient: () => ({addColorStop(){}}) }, {get:(o,k)=>o[k]??(()=>{})});
  Object.assign(elements["robot-canvas"], {clientWidth:480,clientHeight:360,width:0,height:0,getContext:()=>ctx});
  const render = () => {
    // Tests invoke this when the simulator is idle, so only one frame is needed.
    let count=0;while(frames.length&&count++<4)frames.shift()();
  };
  const replacements = {
    document: { getElementById: id => elements[id], createElement: tag => new Element(tag), body: new Element("body") },
    navigator: { hid }, isSecureContext: true, localStorage: { getItem: k => saved.get(k), setItem: (k, v) => saved.set(k, v) },
    setInterval: () => 1, requestAnimationFrame: cb => { frames.push(cb); return frames.length; }, confirm: () => true,
  };
  const descriptors = Object.fromEntries(Object.keys(replacements).map(k => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [key, value] of Object.entries(replacements)) Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
  const joint = id => find(elements.joints, e => e.name === "target-" + id);
  const input = async (field, v) => { field.value = String(v); await field.input(); };
  const save = async name => {
    await input(elements["pose-name"], name); await elements["save-pose"].click();
  };
  try {
    await import("../src/app.js");
    assert.equal(elements.joints.children.length, 6);
    assert.equal(elements["pane-viewer"].hidden,false);
    await elements["tab-calibration"].click();
    assert.equal(elements["pane-calibration"].hidden,false);
    assert.equal(elements["pane-viewer"].hidden,true);
    await elements["tab-viewer"].click();
    render();
    assert.match(elements["viewer-status"].textContent,/Draft targets/);
    assert.equal(elements["viewer-virtual-option"].disabled,true);
    assert.equal(elements.send.disabled, true);
    await save("Home");
    await elements["add-step"].click();
    await input(joint(1), 520); await save("Offset"); await elements["add-step"].click();
    assert.match(elements["sequence-count"].textContent, /2 steps/);
    assert.equal(saved.size, 1);
    await elements.connect.click();
    render();
    assert.equal(elements["viewer-mode"].value,"compare");
    assert.match(elements["viewer-status"].textContent,/Virtual state/);
    await elements["read-battery"].click(); assert.match(elements.battery.textContent, /7.655/);
    await elements["read-positions"].click();
    assert.match(elements.joints.textContent, /500/);
    await elements.arm.click();
    assert.equal(elements.play.disabled, false);
    await elements.play.click();
    assert.match(elements["sequence-status"].textContent, /Completed · 2\/2/);
    assert.match(elements["arm-state"].textContent, /Disarmed/);
    assert.match(elements.joints.children[0].textContent, /520/);
    render();
    elements["viewer-mode"].value="virtual";await elements["viewer-mode"].change();render();
    elements["viewer-joint"].value="gripper";await elements["viewer-joint"].change();render();
    assert.match(elements["viewer-inspection"].textContent,/S1.*520 raw/);
    await elements.disconnect.click();
    elements.model.value = "learm"; await elements.model.change();
    assert.equal(joint(1).value, "2000");
    assert.match(elements["pose-count"].textContent, /0 saved/);
    await elements.connect.click();
    assert.equal(elements["read-positions"].disabled, true);
    assert.equal(elements["capture-pose"].disabled, true);
    assert.equal(elements["viewer-feedback-option"].disabled,true);
    elements["viewer-mode"].value="virtual";await elements["viewer-mode"].change();render();
    assert.match(elements["viewer-status"].textContent,/Simulator state/);
    await elements.disconnect.click();
    elements.model.value = "xarm1s"; await elements.model.change();
    assert.match(elements["pose-count"].textContent, /2 saved/);
    elements.transport.value = "hid"; await elements.transport.change();
    await elements.connect.click();
    assert.equal(device.writes.length, 0);
    assert.equal(elements.arm.disabled, false);
    assert.equal(elements.send.disabled,true);
    await elements.arm.click();
    assert.deepEqual(device.writes, [0x15]);
    elements["viewer-mode"].value="feedback";await elements["viewer-mode"].change();render();
    assert.match(elements["viewer-status"].textContent,/Last device feedback/);
    const direction=find(elements["calibration-joints"], e=>e.attributes["aria-label"]==="Base yaw direction");
    direction.value="-1";await elements["calibration-apply"].click();render();
    assert.match(elements["calibration-status"].textContent,/applied and saved locally/);
    assert.equal(saved.size,2);
    // Calibration captures a fresh raw position through the SDK, but never
    // sends motion. Apply a fit to the display using the confirmed reference.
    assert.equal(elements["study-capture"].disabled,false);
    await elements["study-reference"].click();
    await elements["study-capture"].click();
    assert.equal(elements["study-raw"].value,"496"); // base yaw S6
    assert.match(elements["study-source"].textContent,/Device raw read/);
    assert.equal(elements["study-value"].value,"");
    await input(elements["study-value"],1);
    await elements["study-add"].click();
    assert.match(elements["study-fit-title"].textContent,/Observation fit.*2 points/);
    assert.equal(elements["study-apply-fit"].disabled,false);
    await elements["study-apply-fit"].click();render();
    assert.match(elements["study-status"].textContent,/applied to the display model only/);
    assert.equal(saved.size,3);
    assert.deepEqual(device.writes,[0x15,0x15]);
    await input(elements["study-mm-scale"],100);
    for(const [key,value] of [["upper",148],["forearm",125],["wrist",48]])await input(elements["study-"+key],value);
    await elements["study-apply-lengths"].click();
    assert.match(elements["study-status"].textContent,/Measured link lengths applied/);
    assert.equal(elements["study-count"].textContent,"2 for this joint · 2 total");
    elements["study-role"].value="gripper";await elements["study-role"].change();
    assert.match(elements["study-count"].textContent,/0 for this joint · 2 total/);
    elements["study-show-all"].checked=true;await elements["study-show-all"].change();
    assert.equal(elements["study-samples"].children.length,2);
    assert.match(elements["study-fit-title"].textContent,/No fit/);
    elements["study-show-all"].checked=false;await elements["study-show-all"].change();
    elements["study-role"].value="base";await elements["study-role"].change();
    await elements["viewer-top"].click();render();
    assert.deepEqual(device.writes,[0x15,0x15]); // only arming and calibration position reads
    assert.equal(joint(1).value, "548");
    assert.equal(joint(1).min, "0"); assert.equal(joint(1).max, "1000");
    assert.equal(elements.play.disabled, true);
    assert.equal(elements["select-all"].disabled, false);
    assert.equal(elements["motion-policy"].disabled,true);
    await elements["select-all"].click();
    await input(joint(1),1001);
    assert.equal(elements.send.disabled,true);
    await input(joint(1),700);
    await input(joint(2),400);
    await input(elements.duration,10);
    assert.equal(elements.send.disabled,false);
    await elements.send.click();
    assert.deepEqual(device.writes,[0x15,0x15,0x15,3,0x15]);
    assert.equal(device.positions[1],700);
    assert.equal(device.positions[2],400);
    assert.match(elements["motion-result"].textContent,/S1: 700 → 700.*S2: 400 → 400/);
    await elements["pose-list"].children[0].click(); await elements["load-pose"].click();
    assert.equal(elements.send.disabled, false);
    assert.match(elements["arm-state"].textContent, /Armed/);
    assert.deepEqual(device.writes,[0x15,0x15,0x15,3,0x15]); // loading never transmits
    await elements.disarm.click();
    assert.equal(elements.send.disabled,true);
    elements["motion-policy"].value="bench";await elements["motion-policy"].change();
    await elements.arm.click();
    assert.equal(joint(1).min,"680");assert.equal(joint(1).max,"720");
    assert.equal(elements["select-all"].disabled,true);
    await input(joint(1),721);assert.equal(elements.send.disabled,true);
    await input(joint(1),710);assert.equal(elements.send.disabled,false);
    await elements["load-pose"].click();
    assert.equal(elements.send.disabled,true);
    assert.match(elements["arm-state"].textContent,/Disarmed/);
    assert.deepEqual(device.writes,[0x15,0x15,0x15,3,0x15,0x15]);
    await elements.disconnect.click();
    assert.equal(elements["study-capture"].disabled,true);
    elements.model.value="learm";await elements.model.change();
    assert.equal(elements["study-count"].textContent,"0 for this joint · 0 total");
    assert.equal(elements["study-reference"].disabled,true);
    elements.transport.value="virtual";await elements.transport.change();await elements.connect.click();
    await elements["study-capture"].click();
    assert.equal(elements["study-raw"].value,"1500");
    assert.match(elements["study-source"].textContent,/Virtual practice/);
    await input(elements["study-value"],0);await elements["study-add"].click();
    assert.equal(elements["study-fit-mode"].value,"practice");
    assert.match(elements["study-count"].textContent,/1 for this joint/);
    assert.equal(elements["read-positions"].disabled,true); // no fabricated LeArm feedback
    await elements.disconnect.click();
    elements.model.value="xarm1s";await elements.model.change();
    assert.equal(elements["study-count"].textContent,"2 for this joint · 2 total");
    const fileFor = data => ({size:JSON.stringify(data).length,text:async()=>JSON.stringify(data)});
    elements["study-file"].files=[fileFor(exportProfile("learm",defaultCalibration("learm"),emptyStudy("learm")))];
    await elements["study-file"].change();
    assert.match(elements["study-status"].textContent,/wrong robot model/);
    assert.equal(elements["study-count"].textContent,"2 for this joint · 2 total");
    const imported=defaultCalibration("xarm1s");imported.joints[0].direction=-1;
    elements["study-file"].files=[fileFor(exportProfile("xarm1s",imported,emptyStudy("xarm1s")))];
    await elements["study-file"].change();render();
    assert.match(elements["study-status"].textContent,/imported and saved locally/);
    assert.equal(elements["study-count"].textContent,"0 for this joint · 0 total");
    assert.match(elements["pose-count"].textContent,/2 saved/);
    assert.deepEqual(device.writes,[0x15,0x15,0x15,3,0x15,0x15]);
    await elements["tab-diagnostics"].click();
    assert.equal(elements["pane-diagnostics"].hidden,false);
    assert.equal(elements["pane-library"].hidden,true);
    assert.match(elements["diagnostic-count"].textContent,/events/);
    assert.equal(elements["diagnostic-export"].disabled,false);
    assert.match(elements["diagnostic-list"].textContent,/Disconnected/);
    elements["diagnostic-note"].value="Two beeps";
    await elements["diagnostic-mark"].click();
    assert.match(elements["diagnostic-list"].textContent,/Two beeps/);
    elements["diagnostic-filter"].value="report";await elements["diagnostic-filter"].change();
    assert.match(elements["diagnostic-list"].textContent,/HID.*0x15/);
    assert.match(elements["diagnostic-bytes"].textContent,/55 55/);
    await elements["diagnostic-clear"].click();
    assert.equal(elements["diagnostic-export"].disabled,true);
  } finally {
    for (const [key, descriptor] of Object.entries(descriptors)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key];
    }
  }
});
