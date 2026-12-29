import test from "node:test";
import assert from "node:assert/strict";
import {defaultCalibration} from "../src/viewer/geometry.js";
import {
  emptyStudy,addObservation,neutralReference,validateSample,validateStudy,fitJoint,
  validateMeasurements,measuredCalibration,exportProfile,importProfile,loadStudies,saveStudies,STUDY_KEY,MAX_SAMPLES,
} from "../src/viewer/calibration-study.js";

const xarm=defaultCalibration("xarm1s");
const learm=defaultCalibration("learm");
const timestamp="2026-12-28T16:00:00.000Z";
const sample=(raw,value,source="manual",role="base",servoId=6)=>({
  role,servoId,raw,value,source,note:"test observation",
  capturedAt:["device","virtual"].includes(source)?timestamp:null,
});
function study(model,...samples){return samples.reduce(addObservation,emptyStudy(model));}
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-9,a+" differs from "+b);

test("confirmed reference is exactly the owner-verified all-500 xArm1S pose",()=>{
  for(const joint of xarm.joints){
    const ref=neutralReference("xarm1s",joint);
    assert.equal(ref.raw,500);
    assert.equal(ref.value,joint.role==="gripper"?50:0);
    assert.equal(ref.source,"reference");
    assert.equal(ref.capturedAt,null);
  }
  assert.throws(()=>neutralReference("learm",learm.joints[0]));
  assert.throws(()=>neutralReference("xarm1s",{role:"base",id:5}));
  const ref=neutralReference("xarm1s",xarm.joints[0]);
  assert.throws(()=>addObservation(study("xarm1s",ref),ref),/already recorded/);
  assert.throws(()=>validateStudy("xarm1s",{...emptyStudy("xarm1s"),samples:[ref,ref]}),/Duplicate/);
});
test("two-point negative fit changes only the selected display joint",()=>{
  const ref=neutralReference("xarm1s",xarm.joints[0]);
  const data=study("xarm1s",ref,sample(520,-5,"device"));
  const fit=fitJoint("xarm1s",xarm,data,"base");
  assert.equal(fit.joint.direction,-1);close(fit.joint.scale,.25);close(fit.joint.offset,0);
  close(fit.rms,0);assert.equal(fit.span,20);assert.equal(fit.counts.device,1);assert.equal(fit.counts.reference,1);
  assert.deepEqual(fit.calibration.joints.slice(1),xarm.joints.slice(1));assert.deepEqual(fit.calibration.lengths,xarm.lengths);
  assert.equal(xarm.joints[0].direction,1);
});
test("least-squares fit uses all three observations and reports residual and raw extent",()=>{
  const data=study("xarm1s",sample(480,-4),sample(500,1),sample(520,6));
  const fit=fitJoint("xarm1s",xarm,data,"base");
  assert.equal(fit.joint.direction,1);close(fit.joint.scale,.25);close(fit.joint.offset,1);
  close(fit.rms,0);assert.equal(fit.span,40);assert.equal(fit.minRaw,480);assert.equal(fit.maxRaw,520);
  const noise=fitJoint("xarm1s",xarm,study("xarm1s",sample(480,-5),sample(500,2),sample(520,5)),"base");
  assert.ok(noise.rms>0);
  assert.equal(fitJoint("xarm1s",xarm,study("xarm1s",sample(540,10),sample(560,15)),"base").centerOutside,true);
});
test("virtual practice is excluded from the observation fit and vice versa",()=>{
  const data=study("xarm1s",sample(500,0),sample(520,5,"device"),sample(500,0,"virtual"),sample(520,-10,"virtual"));
  const observed=fitJoint("xarm1s",xarm,data,"base"),practice=fitJoint("xarm1s",xarm,data,"base","practice");
  close(observed.joint.scale,.25);assert.equal(observed.joint.direction,1);assert.equal(observed.counts.virtual,0);
  close(practice.joint.scale,.5);assert.equal(practice.joint.direction,-1);assert.equal(practice.counts.manual,0);
});
test("gripper opening percentage maps to the illustrative 48 degree scale",()=>{
  const ref=neutralReference("xarm1s",xarm.joints.find(j=>j.role==="gripper"));
  const result=fitJoint("xarm1s",xarm,study("xarm1s",ref,sample(520,52,"manual","gripper",1)),"gripper");
  close(result.joint.scale,.048);close(result.joint.offset,24);assert.equal(result.unit,"%");
});
test("rejects underdetermined, flat, out-of-range and remapped observations",()=>{
  assert.throws(()=>fitJoint("xarm1s",xarm,study("xarm1s",sample(500,0)),"base"),/two samples/);
  assert.throws(()=>fitJoint("xarm1s",xarm,study("xarm1s",sample(500,0),sample(500,5)),"base"),/different raw/);
  assert.throws(()=>fitJoint("xarm1s",xarm,study("xarm1s",sample(500,0),sample(520,0)),"base"),/flat/);
  assert.throws(()=>fitJoint("xarm1s",xarm,study("xarm1s",sample(500,0),sample(501,100)),"base"),/outside/);
  const remap=defaultCalibration("xarm1s");
  [remap.joints[0].id,remap.joints[1].id]=[remap.joints[1].id,remap.joints[0].id];
  assert.throws(()=>fitJoint("xarm1s",remap,study("xarm1s",sample(500,0),sample(520,5)),"base"),/two samples/);
});
test("LeArm accepts manual and virtual raw ranges but not device feedback",()=>{
  assert.throws(()=>validateSample("learm",sample(2000,50,"device","gripper",1)),/does not provide/);
  assert.throws(()=>validateSample("learm",sample(500,50,"manual","gripper",1)),/nominal range/);
  const data=study("learm",sample(2000,50,"manual","gripper",1),sample(2100,60,"manual","gripper",1));
  close(fitJoint("learm",learm,data,"gripper").joint.scale,.048);
  assert.throws(()=>validateSample("xarm1s",sample(500,101,"manual","gripper",1)),/percentage/);
  assert.throws(()=>validateSample("xarm1s",{...sample(500,0,"device"),capturedAt:null}),/timestamp/);
  assert.throws(()=>validateSample("xarm1s",{...sample(500,0),source:"fake"}),/source/);
  assert.throws(()=>validateSample("xarm1s",{...sample(500,0),raw:500.5}),/integer/);
});
test("measured link conversion uses common scale and preserves joint mapping",()=>{
  const lengths={mmPerUnit:100,mm:{upper:148,forearm:125,wrist:48}};
  const result=measuredCalibration("xarm1s",xarm,lengths);
  assert.deepEqual(result.lengths,{upper:1.48,forearm:1.25,wrist:.48});
  assert.deepEqual(result.joints,xarm.joints);
  assert.throws(()=>validateMeasurements({mmPerUnit:0,mm:lengths.mm}));
  assert.throws(()=>validateMeasurements({mmPerUnit:100,mm:{upper:10,forearm:125,wrist:48}}),/display units/);
});
test("profile round-trip is model-specific, validates records, and leaves pose format untouched",()=>{
  const data={...study("xarm1s",sample(500,0)),measurements:{mmPerUnit:100,mm:{upper:148,forearm:125,wrist:48}}};
  const profile=exportProfile("xarm1s",xarm,data);
  assert.deepEqual(importProfile("xarm1s",JSON.parse(JSON.stringify(profile))),profile);
  assert.throws(()=>importProfile("learm",profile),/wrong robot model/);
  assert.throws(()=>importProfile("xarm1s",{...profile,version:99}));
  assert.throws(()=>importProfile("xarm1s",{...profile,notebook:{...data,samples:[sample(1001,0)]}}));
  assert.throws(()=>validateStudy("xarm1s",{...data,samples:Array(MAX_SAMPLES+1).fill(sample(500,0))}));
});
test("model notebooks persist independently; corrupt one does not discard the other",()=>{
  const values=new Map(),storage={getItem:k=>values.get(k),setItem:(k,v)=>values.set(k,v)};
  const {studies}=loadStudies(storage);
  studies.xarm1s=study("xarm1s",sample(500,0));
  studies.learm=study("learm",sample(1500,0));
  assert.equal(saveStudies(storage,studies),true);
  assert.deepEqual([...values.keys()],[STUDY_KEY]);
  assert.deepEqual(loadStudies(storage).studies,studies);
  const damaged=JSON.parse(values.get(STUDY_KEY));damaged.learm.samples[0].raw=-1;values.set(STUDY_KEY,JSON.stringify(damaged));
  const restored=loadStudies(storage);
  assert.match(restored.warning,/Invalid/);
  assert.deepEqual(restored.studies.xarm1s,studies.xarm1s);
  assert.deepEqual(restored.studies.learm,emptyStudy("learm"));
});
