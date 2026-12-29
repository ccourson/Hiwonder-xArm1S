import { getProfile } from "../../../../libraries/javascript/src/index.js";
import { ROLES, ROLE_LABELS, defaultCalibration } from "./geometry.js";
import { SOURCES, addObservation, neutralReference, fitJoint, validateMeasurements, measuredCalibration,
  exportProfile, importProfile, loadStudies, saveStudies, MAX_SAMPLES } from "./calibration-study.js";

const $=id=>document.getElementById(id);
const el=(tag,value)=>{const node=document.createElement(tag);if(value!==undefined)node.textContent=String(value);return node;};
const text=(id,value)=>{$(id).textContent=value;};
const numeric=id=>$(id).value.trim()===""?NaN:Number($(id).value);
const rounded=n=>Number(n.toFixed(5)).toString();
const fitUnit=role=>role==="gripper"?"opening %":"local angle °";

export function mountGuidedCalibration({model,getCalibration,applyCalibration,captureMode,captureRaw,storage}) {
  const {studies,warning}=loadStudies(storage);
  let captured=null,pending=false,fit=null,previousMapping=null;
  const notebook=()=>studies[model()];
  const role=()=>$("study-role").value;
  const joint=()=>getCalibration().joints.find(j=>j.role===role());
  const feedbackSource=()=>captured&&captured.model===model()&&captured.role===role()&&
    captured.servoId===joint()?.id&&captured.raw===numeric("study-raw")?captured.source:"manual";
  function status(value,error=false){
    text("study-status",value);
    $("study-status").className="subtle study-status"+(error?" error":"");
  }
  function persist(){
    return saveStudies(storage,studies);
  }
  function resetSample(){
    captured=null;
    $("study-raw").value=$("study-value").value=$("study-note").value="";
    text("study-source","Raw source: manual entry");
  }
  function updateSource(){
    const source=feedbackSource();
    text("study-source","Raw source: "+SOURCES[source]+(source==="device"?" (angle entered by you)":source==="virtual"?" (not physical feedback)":""));
  }
  function refresh(){
    const j=joint();if(!j)return;
    const mode=captureMode();
    $("study-capture").disabled=pending||!mode;
    text("study-capture",mode==="virtual"?"Sample virtual state":mode==="device"?"Read device position":"Capture unavailable");
    $("study-raw").disabled=$("study-value").disabled=$("study-note").disabled=$("study-role").disabled=
      $("study-fit-mode").disabled=pending;
    $("study-add").disabled=pending||notebook().samples.length>=MAX_SAMPLES;
    $("study-reference").disabled=pending||model()!=="xarm1s"||
      j.id!==defaultCalibration("xarm1s").joints.find(item=>item.role===j.role).id||
      notebook().samples.some(s=>s.role===j.role&&s.servoId===j.id&&s.source==="reference");
    $("study-apply-fit").disabled=pending||!fit;
    for(const id of ["study-export","study-import","study-apply-lengths","study-mm-scale","study-upper","study-forearm","study-wrist"])$(id).disabled=pending;
  }
  function updateFit(){
    fit=null;
    try{
      fit=fitJoint(model(),getCalibration(),notebook(),role(),$("study-fit-mode").value);
      const {joint:j}=fit;
      text("study-fit-title",(fit.mode==="practice"?"Virtual practice fit":"Observation fit")+" · "+fit.count+" points");
      text("study-fit-result","Direction "+(j.direction>0?"+":"−")+" · "+rounded(j.scale)+"°/raw · "+
        rounded(j.offset)+"° at raw "+j.center+" · RMS "+rounded(fit.rms)+fit.unit);
      text("study-fit-note","Sampled raw interval "+fit.minRaw+"–"+fit.maxRaw+" (span "+fit.span+"). "+
        (fit.span<=20?"Small span; measurement error may dominate. ":"")+
        (fit.count===2?"A two-point fit alone does not validate accuracy. ":"")+
        (fit.centerOutside?"Center is outside the observed interval. ":"")+
        (fit.mode==="practice"?"Practice only, not evidence of physical calibration.":
          "Raw sources: "+fit.counts.device+" device, "+fit.counts.manual+" manual, "+fit.counts.reference+" reference. Angles are user-entered; fit is not a physical safety limit."));
    }catch(error){
      text("study-fit-title","No fit yet");
      text("study-fit-result",error.message);
      text("study-fit-note","Add distinct raw positions and corresponding signed local observations. Practice and physical/manual/reference samples are kept separate.");
    }
    refresh();
  }
  function renderSamples(){
    const list=$("study-samples");list.replaceChildren();
    const samples=notebook().samples;
    const selected=samples.map((s,index)=>({s,index})).filter(({s})=>s.role===role());
    const showAll=$("study-show-all").checked;
    const visible=showAll?samples.map((s,index)=>({s,index})):selected;
    text("study-count",selected.length+" for this joint · "+samples.length+" total");
    if(!visible.length){list.append(el("p",showAll?"No observations recorded.":"No observations recorded for this joint."));}
    for(const {s,index} of visible){
      const row=el("div");row.className="study-sample";
      const main=el("div");main.append(el("strong","S"+s.servoId+" · "+s.raw+" raw → "+s.value+(s.role==="gripper"?"%":"°")));
      const detail=el("small",(showAll?ROLE_LABELS[s.role]+" · ":"")+SOURCES[s.source]+
        (s.servoId!==getCalibration().joints.find(j=>j.role===s.role)?.id?" · different servo mapping; excluded from fit":""));
      main.append(detail);
      if(s.capturedAt)main.append(el("small",s.capturedAt.replace("T"," ").replace("Z"," UTC")));
      if(s.note)main.append(el("small",s.note));
      const remove=el("button","Remove");remove.type="button";remove.className="small";
      remove.setAttribute("aria-label","Remove observation "+(index+1));
      remove.addEventListener("click",()=>{
        if(pending)return;
        studies[model()]={...notebook(),samples:notebook().samples.filter((_,i)=>i!==index)};
        status(persist()?"Observation removed.":"Observation removed for this session.");
        renderSamples();
      });
      row.append(main,remove);list.append(row);
    }
    updateFit();
  }
  function configureRole(clear=true){
    const j=joint(),[min,max]=getProfile(model()).nominalRawPositionRanges[j.id];
    $("study-raw").min=String(min);$("study-raw").max=String(max);
    $("study-raw").placeholder=min+"–"+max;
    const grip=role()==="gripper";
    $("study-value").min=grip?"0":"-360";$("study-value").max=grip?"100":"360";
    $("study-value").placeholder=grip?"0–100":"e.g. +5 or −5";
    text("study-value-label",grip?"Observed opening (%)":"Observed local angle (°)");
    text("study-convention",grip
      ?"Use 0% for closed, 50% for half open and 100% for fully open, if known. These are illustrative fractions; no need to seek physical endpoints."
      :role()==="base"?"Positive yaw turns +Z toward +X in the viewer. Record signed angle relative to your chosen zero."
      :role()==="roll"?"Positive roll follows the viewer's right-hand rotation about the local +Y axis. Record signed angle relative to the wrist."
      :"Positive pitch tilts the local +Y axis toward local +Z in the viewer. Record signed joint angle relative to its parent link, not the world floor.");
    const mapping=model()+":"+j.role+":"+j.id;
    if(clear||previousMapping!==mapping)resetSample();
    previousMapping=mapping;
    updateSource();renderSamples();
  }
  function populateRoles(keep){
    const prior=keep?role():"base";$("study-role").replaceChildren();
    for(const r of ROLES){
      const j=getCalibration().joints.find(x=>x.role===r),option=el("option","S"+j.id+" · "+ROLE_LABELS[r]);
      option.value=r;$("study-role").append(option);
    }
    $("study-role").value=ROLES.includes(prior)?prior:"base";
    configureRole(!keep);
  }
  function renderLengths(){
    const measured=notebook().measurements;
    $("study-mm-scale").value=String(measured?.mmPerUnit??100);
    for(const key of ["upper","forearm","wrist"])$("study-"+key).value=measured?String(measured.mm[key]):"";
    text("study-length-summary",measured?
      "Recorded lengths: "+["upper","forearm","wrist"].map(key=>rounded(measured.mm[key]/measured.mmPerUnit)).join(" / ")+" display units. Other dimensions remain schematic.":
      "Enter measured center-to-center lengths and a common display scale.");
  }
  function edit(action){
    if(pending)return;
    try{action();}catch(error){status(error.message,true);}
    refresh();
  }
  function record(row){
    studies[model()]=addObservation(notebook(),row);
    const saved=persist();
    $("study-fit-mode").value=row.source==="virtual"?"practice":"observations";
    resetSample();
    status(saved?"Observation saved locally.":"Observation saved for this session only. Export a backup.");
    renderSamples();
  }
  $("study-role").addEventListener("change",()=>configureRole());
  $("study-show-all").addEventListener("change",renderSamples);
  $("study-fit-mode").addEventListener("change",updateFit);
  $("study-raw").addEventListener("input",()=>{captured=null;updateSource();});
  $("study-capture").addEventListener("click",async()=>{
    if(pending||!captureMode())return;
    const m=model(),r=role(),id=joint().id;
    pending=true;refresh();
    try{
      // This callback can request a position read, but exposes no motion operation.
      const result=await captureRaw(id);
      if(model()!==m||role()!==r||joint().id!==id)throw new Error("Model or joint changed; sample discarded.");
      captured={...result,model:m,role:r,servoId:id};
      $("study-raw").value=String(result.raw);
      $("study-value").value=""; // never silently pair a new raw reading with an old angle
      $("study-fit-mode").value=result.source==="virtual"?"practice":"observations";
      status(result.source==="virtual"?"Virtual raw position sampled. Enter a practice observation.":"Raw position read. Enter the angle or opening observed at that pose.");
      updateSource();updateFit();
    }catch(error){resetSample();status(error.message||String(error),true);}
    finally{pending=false;refresh();}
  });
  $("study-add").addEventListener("click",()=>edit(()=>{
    const source=feedbackSource();
    record({role:role(),servoId:joint().id,raw:numeric("study-raw"),value:numeric("study-value"),
      source,note:$("study-note").value,capturedAt:source==="manual"?null:captured.capturedAt});
  }));
  $("study-reference").addEventListener("click",()=>edit(()=>record(neutralReference(model(),joint()))));
  $("study-apply-fit").addEventListener("click",()=>edit(()=>{
    // Recompute against current settings instead of applying a stale fit.
    const result=fitJoint(model(),getCalibration(),notebook(),role(),$("study-fit-mode").value);
    const saved=applyCalibration(result.calibration);
    status((result.mode==="practice"?"Practice fit":"Observation fit")+" applied to the display model only."+
      (saved?" Saved locally.":" Session only; export a backup."));
    updateFit();
  }));
  $("study-apply-lengths").addEventListener("click",()=>edit(()=>{
    const measurements=validateMeasurements({mmPerUnit:numeric("study-mm-scale"),
      mm:Object.fromEntries(["upper","forearm","wrist"].map(key=>[key,numeric("study-"+key)]))});
    const calibration=measuredCalibration(model(),getCalibration(),measurements);
    const displaySaved=applyCalibration(calibration);
    studies[model()]={...notebook(),measurements};
    const observationsSaved=persist();
    status(displaySaved&&observationsSaved?"Measured link lengths applied and recorded locally.":"Measured link lengths applied; export a backup of local/session settings.");
    renderLengths();
  }));
  $("study-export").addEventListener("click",()=>edit(()=>{
    const data=exportProfile(model(),getCalibration(),notebook());
    const url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)+"\n"],{type:"application/json"}));
    const link=el("a");link.href=url;link.download="xarm-studio-calibration-"+model()+".json";
    document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1000);
    status("Display profile and observation notebook exported. Pose projects are unchanged.");
  }));
  $("study-import").addEventListener("click",()=>{if(!pending){$("study-file").value="";$("study-file").click();}});
  $("study-file").addEventListener("change",async()=>{
    if(pending)return;
    const file=$("study-file").files?.[0];if(!file)return;
    const m=model();
    pending=true;refresh();
    try{
      if(file.size>256*1024)throw new Error("Calibration file exceeds 256 KiB.");
      const profile=importProfile(m,JSON.parse(await file.text()));
      if(model()!==m)throw new Error("Robot model changed. Select the matching model and import again.");
      if(!globalThis.confirm("Replace this model's display calibration and observation notebook? Saved poses and movement settings are not affected."))return;
      const displaySaved=applyCalibration(profile.calibration);
      studies[m]=profile.notebook;
      const observationsSaved=persist();
      populateRoles(false);renderLengths();
      status(displaySaved&&observationsSaved?"Calibration profile imported and saved locally. No command sent.":"Calibration profile imported for this session; export a backup.");
    }catch(error){status(error.message||String(error),true);}
    finally{pending=false;refresh();}
  });
  $("study-fit-mode").value="observations";
  populateRoles(false);renderLengths();status(warning||"Observations and display calibration are separate from robot movement and pose projects.");
  return {
    refresh,
    modelChanged(){
      $("study-fit-mode").value="observations";populateRoles(false);renderLengths();
      status("Observations for "+getProfile(model()).name+".");
    },
    configurationChanged(){populateRoles(true);},
  };
}
