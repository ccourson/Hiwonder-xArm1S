import { add, sub, mul, dot, cross, unit, norm, buildRobot, ROLE_LABELS } from "./geometry.js";
import { validateTargets } from "../project.js";
import { getProfile } from "../../../../libraries/javascript/src/index.js";

const clamp = (n,min,max) => Math.max(min,Math.min(max,n));
const radians = n => n*Math.PI/180;
const midpoint = points => mul(points.reduce((sum,p)=>add(sum,p),[0,0,0]),1/points.length);

export function defaultCamera() { return { yaw: radians(42), pitch: radians(22), zoom: 1, panX: 0, panY: 0 }; }

export function makeProjection(camera, width, height, extent, model = "xarm1s") {
  // Frame the confirmed upright xArm1S neutral pose with room at both ends.
  // Keep LeArm's original camera focus for its illustrative bent pose.
  const target = model === "xarm1s" ? [0,extent*.43,0] : [0,extent*.32,extent*.10];
  const distance = Math.max(5,extent*2.2);
  const ca=Math.cos(camera.yaw),sa=Math.sin(camera.yaw),cp=Math.cos(camera.pitch),sp=Math.sin(camera.pitch);
  const eye = add(target,mul([sa*cp,sp,ca*cp],distance));
  const forward = unit(sub(target,eye));
  const right = unit(cross(forward,[0,1,0]));
  const up = cross(right,forward);
  const focal = Math.min(width,height)*1.95*camera.zoom;
  const project = point => {
    const p=sub(point,eye), depth=dot(p,forward);
    if (depth < .1) return null;
    return { x:width/2+camera.panX+dot(p,right)*focal/depth,
      y:height/2+camera.panY-dot(p,up)*focal/depth, depth };
  };
  return { eye,project,right,up,forward };
}
const valid = (model, positions) => {
  try { return validateTargets(model,positions); } catch { return null; }
};

/** Select only a complete real source. Missing or invalid values are not synthesized. */
export function selectScene({ model, mode, targets, virtual, feedback, feedbackKind, calibration }) {
  const draft=valid(model,targets);
  const simulated=virtual && valid(model,virtual.positions);
  const measured=getProfile(model).capabilities.servoPositionFeedback==="unsupported"?null:valid(model,feedback);
  const feedbackSource=feedbackKind==="virtual"?"Last simulated protocol feedback":"Last device feedback";
  let source=null, positions=null, overlay=null, status="";
  if (mode === "target") {
    source="Draft targets"; positions=draft;
    status=draft ? "Draft targets · no command sent by editing" : "Invalid draft target — correct the joint values.";
  } else if (mode === "virtual") {
    source="Virtual state"; positions=simulated;
    status=simulated ? "Simulator state · not hardware feedback" : "Connect a virtual robot to view its state.";
  } else if (mode === "feedback") {
    source=feedbackSource; positions=measured;
    status=measured ? feedbackSource+" · not continuous tracking" : "No complete position feedback available.";
  } else if (mode === "compare") {
    if (simulated) { source="Virtual state"; positions=simulated; }
    else if (measured) { source=feedbackSource; positions=measured; }
    if (positions) {
      overlay=draft;
      status=source+" (solid) · "+(draft ? "draft targets (dashed)" : "invalid draft; overlay hidden");
    } else {
      status="Connect a virtual robot or read positions to compare.";
    }
  }
  return { model, calibration, positions, overlay, source, status,
    moving:Boolean(virtual?.moving && (mode === "virtual" || mode === "compare")),
    extent:calibration.lengths.upper+calibration.lengths.forearm+calibration.lengths.wrist+2.3 };
}
function paintColor(hex,factor) {
  const n=parseInt(hex.slice(1),16);
  return "rgb("+[(n>>16)&255,(n>>8)&255,n&255].map(c=>Math.round(clamp(c*factor,0,255))).join(",")+")";
}
function line(ctx,a,b) {
  if (!a || !b) return;
  ctx.beginPath(); ctx.moveTo(a.x,a.y); ctx.lineTo(b.x,b.y); ctx.stroke();
}
function poly(ctx, points) {
  ctx.beginPath(); ctx.moveTo(points[0].x,points[0].y);
  for (const p of points.slice(1)) ctx.lineTo(p.x,p.y);
  ctx.closePath();
}
const light=unit([-.6,1,.85]);

export function visibleFaces(mesh, projection) {
  const faces=[];
  for (const solid of mesh) {
    const projected=solid.vertices.map(projection.project);
    for (const indices of solid.faces) {
      const points=indices.map(i=>projected[i]);
      if (points.some(p=>!p)) continue;
      const world=indices.map(i=>solid.vertices[i]);
      const normal=unit(cross(sub(world[1],world[0]),sub(world[2],world[0])));
      if (!norm(normal) || dot(normal,sub(projection.eye,world[0])) <= 0) continue;
      faces.push({ points, depth:points.reduce((s,p)=>s+p.depth,0)/points.length,
        normal,color:solid.color,role:solid.role });
    }
  }
  return faces.sort((a,b)=>b.depth-a.depth);
}
function drawGround(ctx,projection,extent) {
  const range=Math.ceil(extent*.8);
  ctx.lineWidth=1;
  for (let n=-range;n<=range;n++) {
    ctx.strokeStyle=n===0?"#3c5d73":"#253b4e";
    line(ctx,projection.project([n,0,-range]),projection.project([n,0,range]));
    line(ctx,projection.project([-range,0,n]),projection.project([range,0,n]));
  }
  // Ground axes: positive X and Z. Y is indicated in the orientation widget.
  ctx.lineWidth=1.6;
  ctx.strokeStyle="#e27878";
  line(ctx,projection.project([0,0,0]),projection.project([range,0,0]));
  ctx.strokeStyle="#66b1d8";
  line(ctx,projection.project([0,0,0]),projection.project([0,0,range]));
}
function drawMesh(ctx,mesh,projection,inspect) {
  ctx.lineWidth=.65;
  for (const face of visibleFaces(mesh,projection)) {
    const lighting=.72+.38*Math.max(0,dot(face.normal,light));
    poly(ctx,face.points); ctx.fillStyle=paintColor(face.color,lighting); ctx.fill();
    ctx.strokeStyle=face.role===inspect ? "#e6b157" : "#152331a6";
    ctx.lineWidth=face.role===inspect?1.25:.65; ctx.stroke();
  }
}
function drawOverlay(ctx,robot,projection) {
  const points=robot.joints.map(j=>projection.project(j.position));
  ctx.setLineDash([5,4]); ctx.strokeStyle="#6ee7fa"; ctx.lineWidth=2;
  for (let i=1;i<points.length;i++) line(ctx,points[i-1],points[i]);
  for (const tip of robot.jawTips) line(ctx,points.at(-1),projection.project(tip));
  ctx.setLineDash([]);
  for (const p of points) {
    if (!p) continue;
    ctx.beginPath(); ctx.arc(p.x,p.y,4,0,Math.PI*2); ctx.stroke();
  }
}
function drawMarkers(ctx,joints,projection,width,height,inspect,labels) {
  const points=joints.map(j=>({ ...j, screen:projection.project(j.position) })).filter(j=>j.screen);
  ctx.font="600 11px system-ui, sans-serif"; ctx.textBaseline="middle";
  if (labels) {
    // Place callouts in two columns alongside the arm. Spread close joints
    // vertically so the wrist and gripper can be distinguished.
    for (const side of [-1,1]) {
      const group=points.filter(j=> (j.screen.x<width/2?-1:1)===side).sort((a,b)=>a.screen.y-b.screen.y);
      const maxY=side>0?height-55:height-16;
      let nextY=40;
      for (const j of group) {
        j.labelY=Math.max(nextY,clamp(j.screen.y,40,maxY));
        nextY=j.labelY+23;
      }
      for (let i=group.length-1;i>=0;i--) {
        group[i].labelY=Math.min(group[i].labelY,i===group.length-1?maxY:group[i+1].labelY-23);
      }
      for (const j of group) {
        const content="S"+j.id+" · "+ROLE_LABELS[j.role],
          size=ctx.measureText(content).width+12,
          x=side<0?8:width-size-8, y=j.labelY;
        ctx.strokeStyle=j.role===inspect?"#efc06c":"#9bb5c6aa"; ctx.lineWidth=1;
        line(ctx,j.screen,{x:side<0?x+size:x,y});
        ctx.fillStyle="#182b3bf2"; ctx.fillRect(x,y-9,size,18);
        ctx.strokeStyle=j.role===inspect?"#efc06c":"#526b7d"; ctx.strokeRect(x,y-9,size,18);
        ctx.fillStyle=j.role===inspect?"#fbd99b":"#e6f1f6"; ctx.fillText(content,x+6,y);
        j.labelRect={x,y:y-9,width:size,height:18};
      }
    }
  }
  for (const j of points) {
    ctx.beginPath(); ctx.arc(j.screen.x,j.screen.y,j.role===inspect?5:3.5,0,Math.PI*2);
    ctx.fillStyle=j.role===inspect?"#efc06c":"#d1e4ed";ctx.fill();
    ctx.strokeStyle="#152331";ctx.lineWidth=1;ctx.stroke();
  }
  return points;
}
function drawOrientation(ctx,p,width,height) {
  const origin={x:width-30,y:height-31};
  ctx.font="600 11px system-ui, sans-serif";ctx.textBaseline="middle";
  for (const [axis,vector,color] of [["X",[1,0,0],"#e27878"],["Y",[0,1,0],"#86d1a8"],["Z",[0,0,1],"#66b1d8"]]) {
    const end={x:origin.x+dot(vector,p.right)*19,y:origin.y-dot(vector,p.up)*19};
    ctx.strokeStyle=color;ctx.lineWidth=2;line(ctx,origin,end);ctx.fillStyle=color;
    ctx.fillText(axis,clamp(end.x+3,2,width-10),clamp(end.y,8,height-8));
  }
}

// Browser adapter. On-demand rendering; continuous frames only while the
// selected virtual state's simulator reports active motion.
export class RobotViewport {
  #canvas; #ctx; #read; #onStatus; #onInspect; #frame=null;
  #camera=defaultCamera(); #labels=true; #inspect=null; #markers=[]; #drag=null;
  #request; #lastStatus=""; #lastInspection="";
  constructor(canvas,{read,onStatus=()=>{},onInspect=()=>{},requestFrame=globalThis.requestAnimationFrame?.bind(globalThis)}={}) {
    this.#canvas=canvas;this.#ctx=canvas?.getContext?.("2d");
    this.#read=read;this.#onStatus=onStatus;this.#onInspect=onInspect;this.#request=requestFrame;
    if (!this.available) { onStatus("3D canvas unavailable. Joint controls remain usable."); return; }
    const resize=()=>this.invalidate();
    if (typeof ResizeObserver==="function") new ResizeObserver(resize).observe(canvas);
    else globalThis.addEventListener?.("resize",resize);
    canvas.addEventListener("pointerdown", e=>{
      if (e.button!==0 && e.button!==1 && e.button!==2) return;
      if (this.#drag) return;
      this.#drag={id:e.pointerId,x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY,
        pan:e.shiftKey||e.button!==0,moved:false};
      canvas.setPointerCapture?.(e.pointerId);e.preventDefault();
      canvas.focus?.({preventScroll:true});
    });
    canvas.addEventListener("pointermove",e=>{
      const d=this.#drag;if (!d||d.id!==e.pointerId) return;
      const dx=e.clientX-d.x,dy=e.clientY-d.y;
      d.x=e.clientX;d.y=e.clientY;
      if (Math.hypot(d.x-d.startX,d.y-d.startY)>3) d.moved=true;
      if (d.pan) this.pan(dx,dy); else this.orbit(dx*.008,-dy*.008);
    });
    canvas.addEventListener("pointerup",e=>{
      const d=this.#drag;if (!d||d.id!==e.pointerId)return;
      this.#drag=null;
      if (!d.moved&&!d.pan) {
        const b=canvas.getBoundingClientRect();
        this.pick(e.clientX-b.left,e.clientY-b.top);
      }
    });
    for (const event of ["pointercancel","lostpointercapture"]) canvas.addEventListener(event,e=>{
      if (this.#drag?.id===e.pointerId) this.#drag=null;
    });
    canvas.addEventListener("wheel",e=>{
      e.preventDefault();const pixels=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?300:1);
      this.zoom(Math.exp(clamp(-pixels*.0015,-.7,.7)));
    },{passive:false});
    canvas.addEventListener("contextmenu",e=>e.preventDefault());
    canvas.addEventListener("keydown",e=>{
      const key=e.key;
      const directions={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,1],ArrowDown:[0,-1]};
      if (directions[key]) {
        const [x,y]=directions[key];
        if(e.shiftKey)this.pan(x*18,-y*18);else this.orbit(x*.13,y*.13);
      } else if (key==="+"||key==="=") this.zoom(1.15);
      else if(key==="-")this.zoom(1/1.15);
      else if(key==="Home")this.reset();
      else return;
      e.preventDefault();
    });
    this.invalidate();
  }
  get available(){return Boolean(this.#ctx&&this.#request);}
  get camera(){return {...this.#camera};}
  invalidate(){
    if(!this.available||this.#frame!==null)return;
    this.#frame=this.#request(()=>{this.#frame=null;this.render();});
  }
  orbit(dx,dy){
    this.#camera.yaw=(this.#camera.yaw+dx)%(Math.PI*2);
    this.#camera.pitch=clamp(this.#camera.pitch+dy,radians(-55),radians(83));this.invalidate();
  }
  pan(dx,dy){
    const c=this.#canvas;
    this.#camera.panX=clamp(this.#camera.panX+dx,-c.clientWidth,c.clientWidth);
    this.#camera.panY=clamp(this.#camera.panY+dy,-c.clientHeight,c.clientHeight);this.invalidate();
  }
  zoom(factor){this.#camera.zoom=clamp(this.#camera.zoom*factor,.45,2.6);this.invalidate();}
  reset(preset="iso"){
    this.#camera=defaultCamera();
    if(preset==="front") {this.#camera.yaw=0;this.#camera.pitch=radians(4);}
    if(preset==="side") {this.#camera.yaw=Math.PI/2;this.#camera.pitch=radians(4);}
    if(preset==="top") {this.#camera.yaw=0;this.#camera.pitch=radians(83);}
    this.invalidate();
  }
  setLabels(value){this.#labels=Boolean(value);this.invalidate();}
  inspect(role){this.#inspect=role;this.invalidate();}
  pick(x,y){
    const chosen=this.#markers.find(j=>j.labelRect&&x>=j.labelRect.x&&x<=j.labelRect.x+j.labelRect.width&&
      y>=j.labelRect.y&&y<=j.labelRect.y+j.labelRect.height) ||
      this.#markers.reduce((best,j)=>{
        const d=Math.hypot(x-j.screen.x,y-j.screen.y);
        return d<15&&(!best||d<Math.hypot(x-best.screen.x,y-best.screen.y))?j:best;
      },null);
    this.inspect(chosen?.role??null);
  }
  render(){
    const c=this.#canvas,ctx=this.#ctx;
    if (!this.available||!c.clientWidth||!c.clientHeight)return;
    const w=c.clientWidth,h=c.clientHeight,dpr=Math.min(globalThis.devicePixelRatio||1,2);
    if(c.width!==Math.round(w*dpr)||c.height!==Math.round(h*dpr)){c.width=Math.round(w*dpr);c.height=Math.round(h*dpr);}
    ctx.setTransform(dpr,0,0,dpr,0,0);
    const background=ctx.createLinearGradient(0,0,0,h);
    background.addColorStop(0,"#14283c");background.addColorStop(1,"#0d1c2a");ctx.fillStyle=background;ctx.fillRect(0,0,w,h);
    const scene=this.#read(), projection=makeProjection(this.#camera,w,h,scene.extent,scene.model);
    drawGround(ctx,projection,scene.extent);
    let inspection=null;
    if(scene.positions){
      const robot=buildRobot(scene.model,scene.positions,scene.calibration);
      drawMesh(ctx,robot.mesh,projection,this.#inspect);
      if(scene.overlay)drawOverlay(ctx,buildRobot(scene.model,scene.overlay,scene.calibration),projection);
      this.#markers=drawMarkers(ctx,robot.joints,projection,w,h,this.#inspect,this.#labels);
      inspection=robot.joints.find(j=>j.role===this.#inspect)??null;
    } else {
      this.#markers=[];
      ctx.fillStyle="#d9e8f1";ctx.font="13px system-ui, sans-serif";ctx.textAlign="center";
      ctx.fillText("No pose to display",w/2,h/2);ctx.textAlign="left";
    }
    drawOrientation(ctx,projection,w,h);
    if(scene.status!==this.#lastStatus){this.#lastStatus=scene.status;this.#onStatus(scene.status);}
    // Comparison updates the inspected raw position with the solid model.
    const signature=inspection?inspection.role+":"+inspection.id+":"+inspection.raw+":"+inspection.angle:"";
    if(signature!==this.#lastInspection){this.#lastInspection=signature;this.#onInspect(inspection);}
    if(scene.moving)this.invalidate();
  }
}
