import { getProfile } from "../../../../libraries/javascript/src/index.js";
import { ROLES, defaultCalibration, validateCalibration } from "./geometry.js";

// Observation notebooks and display profiles are separate from motion projects.
// A fit describes an illustration, not a physical travel limit or safety policy.
export const STUDY_KEY="xarm-studio.calibration-study.v1";
export const PROFILE_FORMAT="xarm-studio-display-calibration";
export const PROFILE_VERSION=1;
export const MAX_SAMPLES=180;
export const SOURCES=Object.freeze({
  manual:"Manual entry",
  device:"Device raw read",
  virtual:"Virtual practice",
  reference:"Confirmed neutral reference",
});
const require=(condition,message)=>{if(!condition)throw new Error(message);};
const range=(value,min,max)=>Number.isFinite(value)&&value>=min&&value<=max;
const lengthKeys=["upper","forearm","wrist"];
export const emptyStudy=model=>{getProfile(model);return {model,samples:[],measurements:null};};

export function validateSample(model,sample) {
  const profile=getProfile(model);
  require(sample && ROLES.includes(sample.role),"Select a valid joint role.");
  require(profile.servoIds.includes(sample.servoId),"Invalid servo ID.");
  const [min,max]=profile.nominalRawPositionRanges[sample.servoId];
  require(Number.isInteger(sample.raw)&&range(sample.raw,min,max),"Enter an integer raw position inside the model's nominal range.");
  const grip=sample.role==="gripper";
  require(grip?range(sample.value,0,100):range(sample.value,-360,360),
    grip?"Enter an opening percentage from 0 to 100.":"Enter a signed, unwrapped local angle from -360 to 360 degrees.");
  require(Object.hasOwn(SOURCES,sample.source),"Invalid raw-position source.");
  if(sample.source==="device")require(profile.capabilities.servoPositionFeedback!=="unsupported",
    "This model does not provide physical servo feedback.");
  if(sample.source==="reference"){
    const expected=defaultCalibration("xarm1s").joints.find(j=>j.role===sample.role);
    require(model==="xarm1s"&&expected.id===sample.servoId&&sample.raw===500&&sample.value===(grip?50:0),
      "The confirmed reference is the xArm1S all-500 neutral pose with its original joint mapping.");
  }
  const note=sample.note??"";
  require(typeof note==="string"&&note.length<=200,"Observation notes must be at most 200 characters.");
  const capturedAt=sample.capturedAt??null;
  require(capturedAt===null||(typeof capturedAt==="string"&&capturedAt.length<=35&&
    Number.isFinite(Date.parse(capturedAt))&&new Date(capturedAt).toISOString()===capturedAt),"Invalid capture timestamp.");
  require(sample.source==="device"||sample.source==="virtual"?capturedAt!==null:capturedAt===null,
    "A capture timestamp is required for a device or virtual read, and absent for manual/reference entries.");
  return {role:sample.role,servoId:sample.servoId,raw:sample.raw,value:sample.value,
    source:sample.source,note:note.trim(),capturedAt};
}
export function neutralReference(model,joint){
  return validateSample(model,{role:joint.role,servoId:joint.id,raw:500,
    value:joint.role==="gripper"?50:0,source:"reference",
    note:"Maintainer-confirmed xArm1S neutral pose",capturedAt:null});
}
export function validateMeasurements(data){
  require(data&&range(data.mmPerUnit,1,1000),"Millimetres per display unit must be 1–1000.");
  const mm={};
  for(const key of lengthKeys){
    require(range(data.mm?.[key],1,3000),"Enter all three positive center-to-center lengths in millimetres.");
    require(range(data.mm[key]/data.mmPerUnit,.2,3),
      "Each converted length must be 0.2–3 display units. Adjust the shared display scale if needed.");
    mm[key]=data.mm[key];
  }
  return {mmPerUnit:data.mmPerUnit,mm};
}
export function validateStudy(model,data){
  getProfile(model);
  require(data&&data.model===model&&Array.isArray(data.samples)&&data.samples.length<=MAX_SAMPLES,
    "Invalid observation notebook or wrong robot model.");
  const samples=Array.from(data.samples,s=>validateSample(model,s));
  const references=new Set();
  for(const sample of samples.filter(s=>s.source==="reference")){
    const key=sample.role+":"+sample.servoId;
    require(!references.has(key),"Duplicate confirmed neutral reference.");
    references.add(key);
  }
  const measurements=data.measurements==null?null:validateMeasurements(data.measurements);
  return {model,samples,measurements};
}
export function addObservation(study,sample){
  const checked=validateStudy(study.model,study);
  require(checked.samples.length<MAX_SAMPLES,"Observation limit reached. Remove an observation first.");
  const row=validateSample(study.model,sample);
  require(row.source!=="reference"||!checked.samples.some(s=>s.source==="reference"&&s.role===row.role&&s.servoId===row.servoId),
    "The confirmed neutral reference is already recorded for this joint.");
  return {...checked,samples:[...checked.samples,row]};
}
export function chooseSamples(study,joint,mode="observations"){
  require(mode==="observations"||mode==="practice","Invalid fit source group.");
  return study.samples.filter(s=>s.role===joint.role&&s.servoId===joint.id&&
    (mode==="practice"?s.source==="virtual":s.source!=="virtual"));
}

/** Least-squares fit of a signed local display angle against raw position.
 * Gripper inputs use 0–100% illustrative opening, converted to 0–48 degrees.
 * Simulator practice never enters the observation fit.
 */
export function fitJoint(model,calibration,study,role,mode="observations"){
  const config=validateCalibration(model,calibration),notebook=validateStudy(model,study);
  const joint=config.joints.find(j=>j.role===role);
  require(joint,"Select a valid joint.");
  const samples=chooseSamples(notebook,joint,mode);
  require(samples.length>=2,"Record at least two samples from this source group.");
  const span=Math.max(...samples.map(s=>s.raw))-Math.min(...samples.map(s=>s.raw));
  require(span>0,"Samples need at least two different raw positions.");
  const factor=role==="gripper"?.48:1;
  const meanRaw=samples.reduce((sum,s)=>sum+s.raw,0)/samples.length;
  const meanAngle=samples.reduce((sum,s)=>sum+s.value*factor,0)/samples.length;
  const denominator=samples.reduce((sum,s)=>sum+(s.raw-meanRaw)**2,0);
  const slope=samples.reduce((sum,s)=>sum+(s.raw-meanRaw)*(s.value*factor-meanAngle),0)/denominator;
  require(Number.isFinite(slope)&&Math.abs(slope)>=.001&&Math.abs(slope)<=1,
    "The fitted slope is flat or outside the viewer's 0.001–1°/raw range. Review the observations.");
  const offset=meanAngle+slope*(joint.center-meanRaw);
  const result={...joint,direction:slope<0?-1:1,scale:Math.abs(slope),offset};
  const next={...config,joints:config.joints.map(j=>j.role===role?result:j)};
  const validated=validateCalibration(model,next); // includes offset and raw center restrictions
  const residuals=samples.map(s=>(s.value*factor-(meanAngle+slope*(s.raw-meanRaw)))/factor);
  return {
    calibration:validated,joint:result,count:samples.length,span,minRaw:Math.min(...samples.map(s=>s.raw)),
    maxRaw:Math.max(...samples.map(s=>s.raw)),
    rms:Math.sqrt(residuals.reduce((sum,v)=>sum+v*v,0)/residuals.length),
    unit:role==="gripper"?"%":"°",mode,
    counts:Object.fromEntries(Object.keys(SOURCES).map(source=>[source,samples.filter(s=>s.source===source).length])),
    centerOutside:joint.center<Math.min(...samples.map(s=>s.raw))||joint.center>Math.max(...samples.map(s=>s.raw)),
  };
}
export function measuredCalibration(model,calibration,measurements){
  const config=validateCalibration(model,calibration),checked=validateMeasurements(measurements);
  return validateCalibration(model,{...config,lengths:Object.fromEntries(lengthKeys.map(key=>[key,checked.mm[key]/checked.mmPerUnit]))});
}
export function exportProfile(model,calibration,study){
  return {format:PROFILE_FORMAT,version:PROFILE_VERSION,model,
    calibration:validateCalibration(model,calibration),notebook:validateStudy(model,study)};
}
export function importProfile(model,data){
  require(data&&data.format===PROFILE_FORMAT&&data.version===PROFILE_VERSION&&data.model===model,
    "Unsupported calibration file or wrong robot model. Select the matching model first.");
  return exportProfile(model,data.calibration,data.notebook);
}
export function loadStudies(storage){
  const studies={xarm1s:emptyStudy("xarm1s"),learm:emptyStudy("learm")};
  let warning="";
  if(!storage)return {studies,warning:"Observations are kept in memory only; export a backup."};
  try{
    const stored=storage.getItem(STUDY_KEY);
    if(stored){
      const data=JSON.parse(stored);
      for(const model of Object.keys(studies)){
        if(data?.[model]!==undefined)try{studies[model]=validateStudy(model,data[model]);}
        catch{warning="Invalid saved observation notebook. The affected model was reset.";}
      }
    }
  }catch{warning="Observation notebooks could not be loaded.";}
  return {studies,warning};
}
export function saveStudies(storage,studies){
  if(!storage)return false;
  try{
    storage.setItem(STUDY_KEY,JSON.stringify(Object.fromEntries(
      Object.entries(studies).map(([model,study])=>[model,validateStudy(model,study)]))));
    return true;
  }catch{return false;}
}
