import test from "node:test";
import assert from "node:assert/strict";
import { defaultTargets } from "../src/project.js";
import {
  ROLES, defaultCalibration, validateCalibration, loadCalibrations, saveCalibrations,
  buildRobot, norm, sub, CALIBRATION_KEY,
} from "../src/viewer/geometry.js";
import { defaultCamera, makeProjection, visibleFaces, selectScene, RobotViewport } from "../src/viewer/viewport.js";

const models=["xarm1s","learm"];
const positions=(model,roleId,delta=0)=>defaultTargets(model).map(p=>({...p,position:p.id===roleId?p.position+delta:p.position}));
const distance=(a,b)=>norm(sub(a,b));
const joint=(robot,role)=>robot.joints.find(j=>j.role===role);
test("separate robot geometry from canonical raw ranges and confirmed servo roles",()=>{
  const robots=models.map(model=>buildRobot(model,defaultTargets(model)));
  for(const robot of robots){
    assert.deepEqual(robot.joints.map(j=>j.role),ROLES);
    assert.deepEqual(robot.joints.map(j=>j.id),[6,5,4,3,2,1]);
    assert.ok(robot.mesh.length>20);
    assert.ok(robot.mesh.every(s=>s.vertices.every(v=>v.every(Number.isFinite))));
    const c=defaultCalibration(robot.model);
    for(const [a,b,k] of [["shoulder","elbow","upper"],["elbow","pitch","forearm"],["pitch","roll","wrist"]]){
      assert.ok(Math.abs(distance(joint(robot,a).position,joint(robot,b).position)-c.lengths[k])<1e-9);
    }
  }
  assert.notDeepEqual(robots[0].mesh,robots[1].mesh);
  assert.equal(joint(robots[1],"gripper").raw,2000);
});
test("confirmed xArm1S all-500 neutral pose is upright with half-open gripper",()=>{
  const robot=buildRobot("xarm1s",defaultTargets("xarm1s"));
  const centers=[...robot.joints.map(j=>j.position),robot.tip];
  for(const [index,[x,y,z]] of centers.entries()){
    assert.ok(Math.abs(x)<1e-9 && Math.abs(z)<1e-9,"neutral centers must lie on the vertical axis");
    if(index) assert.ok(y>centers[index-1][1],"joint chain must point straight upward");
  }
  assert.deepEqual(robot.joints.slice(0,5).map(j=>j.angle),[0,0,0,0,0]);
  assert.equal(joint(robot,"gripper").angle,24);
  const closed=buildRobot("xarm1s",positions("xarm1s",1,-500));
  const open=buildRobot("xarm1s",positions("xarm1s",1,500));
  assert.equal(joint(closed,"gripper").angle,0);
  assert.equal(joint(open,"gripper").angle,48);
  assert.ok(distance(closed.jawTips[0],closed.jawTips[1])<distance(robot.jawTips[0],robot.jawTips[1]));
  assert.ok(distance(robot.jawTips[0],robot.jawTips[1])<distance(open.jawTips[0],open.jawTips[1]));
  const learm=buildRobot("learm",defaultTargets("learm"));
  assert.deepEqual(learm.joints.map(j=>j.angle),[0,24,55,-24,0,18]);
});
test("reset camera fully frames the upright xArm1S at common viewer sizes",()=>{
  const model="xarm1s",calibration=defaultCalibration(model),targets=defaultTargets(model);
  const robot=buildRobot(model,targets,calibration);
  const scene=selectScene({model,mode:"target",calibration,targets});
  for(const [width,height] of [[340,300],[480,385],[660,440]]){
    for(const camera of [defaultCamera(),{...defaultCamera(),yaw:0,pitch:4*Math.PI/180},
      {...defaultCamera(),yaw:Math.PI/2,pitch:4*Math.PI/180}]){
      const projection=makeProjection(camera,width,height,scene.extent,model);
      for(const mesh of robot.mesh)for(const vertex of mesh.vertices){
        const p=projection.project(vertex);
        assert.ok(p && p.x>4 && p.x<width-4 && p.y>4 && p.y<height-4,
          "upright model must fit within viewport");
      }
    }
  }
});
test("hierarchical articulation: shoulder rotates descendants, gripper affects jaws only",()=>{
  const neutral=buildRobot("xarm1s",positions("xarm1s"));
  const shoulder=buildRobot("xarm1s",positions("xarm1s",5,100));
  assert.deepEqual(joint(neutral,"base").position,joint(shoulder,"base").position);
  assert.deepEqual(joint(neutral,"shoulder").position,joint(shoulder,"shoulder").position);
  assert.ok(distance(joint(neutral,"elbow").position,joint(shoulder,"elbow").position)>.1);
  assert.ok(distance(neutral.tip,shoulder.tip)>.1);
  const grip=buildRobot("xarm1s",positions("xarm1s",1,200));
  assert.deepEqual(neutral.joints.map(j=>j.position),grip.joints.map(j=>j.position));
  assert.ok(distance(grip.jawTips[0],grip.jawTips[1])>distance(neutral.jawTips[0],neutral.jawTips[1]));
});
test("base yaw rotates off-axis descendants while preserving link lengths",()=>{
  const bent=positions("xarm1s",5,100);
  const before=buildRobot("xarm1s",bent);
  const after=buildRobot("xarm1s",bent.map(p=>({...p,position:p.id===6?700:p.position})));
  assert.deepEqual(joint(before,"base").position,joint(after,"base").position);
  assert.notDeepEqual(before.tip,after.tip);
  assert.ok(Math.abs(norm(before.tip)-norm(after.tip))<1e-9);
});
test("calibration is display-only and validates mapping, sign, center, scale and geometry",()=>{
  const config=defaultCalibration("xarm1s");
  config.joints[0].direction=-1;config.lengths.upper=2;
  const original=positions("xarm1s",6,100);
  const robot=buildRobot("xarm1s",original,config);
  assert.equal(joint(robot,"base").angle,-25);
  assert.equal(joint(robot,"base").raw,600);
  assert.ok(Math.abs(distance(joint(robot,"shoulder").position,joint(robot,"elbow").position)-2)<1e-9);
  assert.equal(original.find(p=>p.id===6).position,600);
  const invalid=[
    c=>c.joints[0].id=c.joints[1].id,
    c=>c.joints[0].direction=0,
    c=>c.joints[0].center=-1,
    c=>c.joints[0].scale=Infinity,
    c=>c.lengths.upper=0,
    c=>c.joints[0].offset=NaN,
  ];
  for(const mutate of invalid){const data=defaultCalibration("xarm1s");mutate(data);assert.throws(()=>validateCalibration("xarm1s",data));}
  assert.throws(()=>validateCalibration("learm",config));
});
test("display calibration persistence is separate and handles corrupt records",()=>{
  const map=new Map(),storage={getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v)};
  const {calibrations}=loadCalibrations(storage);
  calibrations.xarm1s.joints[0].direction=-1;
  assert.equal(saveCalibrations(storage,calibrations),true);
  const restored=loadCalibrations(storage).calibrations;
  assert.equal(restored.xarm1s.joints[0].direction,-1);
  assert.equal(restored.learm.joints[0].direction,1);
  assert.deepEqual([...map.keys()],[CALIBRATION_KEY]);
  const corrupt=JSON.parse(map.get(CALIBRATION_KEY));corrupt.learm.lengths.upper=-1;
  map.set(CALIBRATION_KEY,JSON.stringify(corrupt));
  assert.match(loadCalibrations(storage).warning,/Invalid saved/);
  assert.equal(loadCalibrations(storage).calibrations.xarm1s.joints[0].direction,-1);
  assert.deepEqual(loadCalibrations(storage).calibrations.learm,defaultCalibration("learm"));
});
test("scene distinguishes draft, actual simulator state, and last device feedback",()=>{
  const model="xarm1s",calibration=defaultCalibration(model);
  const targets=positions(model,1,100), simulated=positions(model,1,50), feedback=positions(model,1,10);
  const data={model,calibration,targets,virtual:{positions:simulated,moving:true},feedback};
  const draft=selectScene({...data,mode:"target"});
  assert.deepEqual(draft.positions,targets);assert.equal(draft.moving,false);
  const compare=selectScene({...data,mode:"compare"});
  assert.deepEqual(compare.positions,simulated);assert.deepEqual(compare.overlay,targets);assert.equal(compare.moving,true);
  assert.match(compare.status,/Virtual state.*draft targets/);
  const measured=selectScene({...data,mode:"feedback"});
  assert.deepEqual(measured.positions,feedback);assert.equal(measured.moving,false);
  assert.match(measured.status,/Last device feedback/);
  assert.match(selectScene({...data,mode:"feedback",feedbackKind:"virtual"}).status,/simulated protocol feedback/);
  const invalid=selectScene({...data,targets:[],mode:"compare"});
  assert.equal(invalid.overlay,null);assert.deepEqual(invalid.positions,simulated);
  assert.equal(selectScene({...data,targets:[],mode:"target"}).positions,null);
  assert.equal(selectScene({...data,virtual:null,feedback:[],mode:"compare"}).positions,null);
});
test("LeArm virtual state is visible without fabricated protocol feedback",()=>{
  const model="learm",calibration=defaultCalibration(model),targets=positions(model,1,100);
  const data={model,calibration,targets,virtual:{positions:targets,moving:true},feedback:[]};
  assert.deepEqual(selectScene({...data,mode:"virtual"}).positions,targets);
  const measured=selectScene({...data,mode:"feedback"});
  assert.equal(measured.positions,null);assert.equal(measured.moving,false);
});
test("perspective projection and depth sorting use actual 3D world points",()=>{
  const robot=buildRobot("xarm1s",positions("xarm1s",5,100));
  const projection=makeProjection(defaultCamera(),480,360,robot.extent);
  const projected=robot.joints.map(j=>projection.project(j.position));
  assert.ok(projected.every(p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.depth>0));
  const side=makeProjection({...defaultCamera(),yaw:Math.PI/2},480,360,robot.extent);
  assert.notDeepEqual(side.project(robot.tip),projection.project(robot.tip));
  const faces=visibleFaces(robot.mesh,projection);
  assert.ok(faces.length>40);
  assert.ok(faces.every((face,i)=>i===0||faces[i-1].depth>=face.depth));
});
test("canvas rendering, orbit/pan/zoom, selection and active-only scheduling",()=>{
  const calls=[],frames=[],handlers={};
  const ctx=new Proxy({measureText:s=>({width:s.length*6}),createLinearGradient:()=>({addColorStop(){}})},
    {get:(o,k)=>o[k]??((...args)=>calls.push([k,...args]))});
  const canvas={clientWidth:480,clientHeight:360,width:0,height:0,getContext:()=>ctx,
    addEventListener:(event,handler)=>{handlers[event]=handler;}};
  const model="xarm1s",calibration=defaultCalibration(model),targets=positions(model,1,100);
  let moving=true,inspection,status;
  const read=()=>selectScene({model,calibration,targets,mode:"compare",virtual:{positions:positions(model),moving},feedback:[]});
  const viewport=new RobotViewport(canvas,{read,requestFrame:cb=>{frames.push(cb);return frames.length;},
    onStatus:value=>{status=value;},onInspect:value=>{inspection=value;}});
  const draw=()=>{const callback=frames.shift();assert.ok(callback);callback();};
  assert.equal(frames.length,1);draw();assert.equal(frames.length,1);
  assert.ok(calls.filter(c=>c[0]==="fill").length>40);
  assert.match(status,/Virtual state/);
  moving=false;draw();assert.equal(frames.length,0);
  viewport.orbit(.4,.2);viewport.pan(20,10);viewport.zoom(1.2);
  assert.equal(frames.length,1);assert.equal(viewport.camera.panX,20);
  draw();assert.equal(frames.length,0);
  viewport.inspect("elbow");draw();assert.equal(inspection.id,4);
  viewport.reset("front");draw();assert.equal(viewport.camera.yaw,0);assert.equal(viewport.camera.panX,0);
  handlers.keydown({key:"+",preventDefault(){}});draw();assert.ok(viewport.camera.zoom>1);
  viewport.setLabels(false);draw();assert.equal(frames.length,0);
});
