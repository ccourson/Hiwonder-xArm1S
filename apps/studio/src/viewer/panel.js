import {
  ROLES, ROLE_LABELS, defaultCalibration, validateCalibration, loadCalibrations, saveCalibrations,
} from "./geometry.js";
import { RobotViewport, selectScene } from "./viewport.js";
import { mountGuidedCalibration } from "./guided-calibration.js";
import { getProfile } from "../../../../libraries/javascript/src/index.js";

const $=id=>document.getElementById(id);
const el=(tag,text)=>{const node=document.createElement(tag);if(text!==undefined)node.textContent=text;return node;};
const text=(id,value)=>{$(id).textContent=value;};
const number=(value,min,max,step,aria)=>{
  const input=el("input");input.type="number";input.value=String(value);
  input.min=String(min);input.max=String(max);input.step=String(step);input.required=true;
  input.setAttribute("aria-label",aria);return input;
};
const select=(choices,value,aria)=>{
  const input=el("select");
  for(const [v,label] of choices){const option=el("option",label);option.value=String(v);input.append(option);}
  input.value=String(value);input.setAttribute("aria-label",aria);return input;
};
const numeric=input=>input.value.trim()===""?NaN:Number(input.value);

/** Only consumes draft and read-only position data. Has no access to motion functions. */
export function mountViewer({ model, targets, feedback, feedbackKind, virtualSnapshot, virtualAvailable, captureMode, captureRaw, storage }) {
  const {calibrations,warning}=loadCalibrations(storage);
  const config=()=>calibrations[model()];
  let rows=new Map(),lengthInputs=new Map();
  let inspect=null,guided=null;
  $("viewer-mode").value="target";
  $("viewer-labels").checked=true;
  const view=new RobotViewport($("robot-canvas"),{
    read:()=>selectScene({model:model(),mode:$("viewer-mode").value,targets:targets(),
      virtual:virtualSnapshot(),feedback:feedback(),feedbackKind:feedbackKind(),calibration:config()}),
    onStatus:status=>text("viewer-status",status),
    onInspect:joint=>{
      inspect=joint?.role??null;
      $("viewer-joint").value=inspect??"";
      text("viewer-inspection",joint
        ? "S"+joint.id+" · "+ROLE_LABELS[joint.role]+" · "+joint.raw+" raw · "+joint.angle.toFixed(1)+"° display angle"
        : "Select a joint to inspect it.");
    },
  });

  function refresh() {
    const hasVirtual=virtualAvailable(), hasFeedback=getProfile(model()).capabilities.servoPositionFeedback!=="unsupported"&&feedback()?.length===6;
    $("viewer-virtual-option").disabled=!hasVirtual;
    $("viewer-feedback-option").disabled=!hasFeedback;
    $("viewer-compare-option").disabled=!(hasVirtual||hasFeedback);
    const mode=$("viewer-mode").value;
    if((mode==="virtual"&&!hasVirtual)||(mode==="feedback"&&!hasFeedback)||(mode==="compare"&&!hasVirtual&&!hasFeedback)){
      $("viewer-mode").value="target";
    }
    $("viewer-overlay-legend").hidden=$("viewer-mode").value!=="compare";
    view.invalidate();
    guided?.refresh();
  }
  function storageStatus(message="") {
    text("calibration-status",message||"Display calibration only. Changes do not affect commands, positions, or safety limits.");
  }
  function renderCalibration() {
    const calibration=config();
    const profile=getProfile(model());
    rows=new Map();lengthInputs=new Map();
    const body=$("calibration-joints");body.replaceChildren();
    for(const joint of calibration.joints){
      const label=ROLE_LABELS[joint.role], tr=el("tr");
      const assigned=select(profile.servoIds.map(id=>[id,"S"+id]),joint.id,label+" servo");
      const [min,max]=profile.nominalRawPositionRanges[joint.id];
      const center=number(joint.center,min,max,1,label+" center raw position");
      assigned.addEventListener("change",()=>{
        const [a,b]=profile.nominalRawPositionRanges[Number(assigned.value)];
        center.min=String(a);center.max=String(b);
      });
      const direction=select([[1,"+"],[-1,"−"]],joint.direction,label+" direction");
      const scale=number(joint.scale,.001,1,"any",label+" degrees per raw unit");
      const offset=number(joint.offset,-180,180,"any",label+" angle at center");
      const th=el("th",label);th.scope="row";tr.append(th);
      for(const input of [assigned,center,direction,scale,offset]){const td=el("td");td.append(input);tr.append(td);}
      body.append(tr);rows.set(joint.role,{assigned,center,direction,scale,offset});
    }
    const lengths=$("calibration-lengths");lengths.replaceChildren();
    for(const [key,label] of [["upper","Upper arm"],["forearm","Forearm"],["wrist","Wrist"]]){
      const field=el("label",label),input=number(calibration.lengths[key],.2,3,"any",label+" display length");
      field.append(input);lengths.append(field);lengthInputs.set(key,input);
    }
    const joints=$("viewer-joint");joints.replaceChildren();
    const empty=el("option","Inspect joint…");empty.value="";joints.append(empty);
    for(const role of ROLES){
      const joint=calibration.joints.find(j=>j.role===role),option=el("option","S"+joint.id+" · "+ROLE_LABELS[role]);
      option.value=role;joints.append(option);
    }
    joints.value=inspect??"";
  }
  function setCalibration(data) {
    calibrations[model()]=validateCalibration(model(),data);
    const saved=saveCalibrations(storage,calibrations);
    storageStatus(saved?"Display calibration applied and saved locally. No command sent.":
      "Display calibration applied for this session. Local storage unavailable.");
    renderCalibration();guided?.configurationChanged();refresh();
    return saved;
  }
  function applyCalibration() {
    try {
      const data={model:model(),lengths:Object.fromEntries([...lengthInputs].map(([key,input])=>[key,numeric(input)])),
        joints:[...rows].map(([role,r])=>({role,id:Number(r.assigned.value),center:numeric(r.center),
          direction:Number(r.direction.value),scale:numeric(r.scale),offset:numeric(r.offset)}))};
      setCalibration(data);
    }catch(error){storageStatus(error.message);}
  }
  $("viewer-mode").addEventListener("change",refresh);
  $("viewer-labels").addEventListener("change",()=>view.setLabels($("viewer-labels").checked));
  $("viewer-joint").addEventListener("change",()=>{inspect=$("viewer-joint").value||null;view.inspect(inspect);});
  for(const preset of ["iso","front","side","top"])$("viewer-"+preset).addEventListener("click",()=>view.reset(preset));
  $("viewer-zoom-in").addEventListener("click",()=>view.zoom(1.2));
  $("viewer-zoom-out").addEventListener("click",()=>view.zoom(1/1.2));
  $("calibration-apply").addEventListener("click",applyCalibration);
  $("calibration-reset").addEventListener("click",()=>{
    calibrations[model()]=defaultCalibration(model());
    storageStatus(saveCalibrations(storage,calibrations)?"Default display calibration restored and saved.":"Default display calibration restored for this session.");
    renderCalibration();guided?.configurationChanged();view.reset();refresh();
  });
  renderCalibration();storageStatus(warning);
  guided=mountGuidedCalibration({model,getCalibration:config,applyCalibration:setCalibration,captureMode,captureRaw,storage});
  refresh();
  return {
    refresh,
    modelChanged(){
      inspect=null;view.inspect(null);view.reset();$("viewer-mode").value="target";
      text("viewer-inspection","Select a joint to inspect it.");storageStatus();renderCalibration();guided.modelChanged();refresh();
    },
    connected(){
      if(virtualAvailable())$("viewer-mode").value="compare";
      refresh();
    },
  };
}
