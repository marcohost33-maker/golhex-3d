import {inspectF32Topology} from './f32-topology.js';
/** Candidate addition, NOT part of upstream PR #26.
 * A fail-closed float32 preflight before calling the upstream GLB exporter.
 * R5 additionally checks closed oriented vertex/edge combinatorial manifolds
 * on rounded float32 positions. It also refuses geometric self-intersection
 * of the EXPORTED (float32-rounded) triangles, decided exactly
 * (self-intersection.ts). It is STILL not a printability oracle.
 */
import {encodeGlb} from './glb.js';
import {findSelfIntersections} from './self-intersection.js';
import type {IsoMesh} from './surface-nets.js';
export type BakeFailure = 'NO_SURFACE'|'INVALID_MESH'|'FLOAT32_COLLISION'|'FLOAT32_DEGENERATE_TRIANGLE'|'FLOAT32_TOPOLOGY'|'FLOAT32_SELF_INTERSECTION';
export type BakeResult = {ok:true;glb:Uint8Array;gate:'PASS_FLOAT32_PREFLIGHT_ONLY'} |
 {ok:false;reason:BakeFailure;detail:string;triangle?:number;vertex?:number};
export function checkedBake(mesh:Pick<IsoMesh,'positions'|'triangles'>,generator?:string):BakeResult {
 const n=mesh.positions.length/3;
 if(!Number.isInteger(n)||n===0||mesh.triangles.length===0) return {ok:false,reason:'NO_SURFACE',detail:'empty surface'};
 if(mesh.triangles.length%3!==0)return {ok:false,reason:'INVALID_MESH',detail:'invalid triangle count'};
 if(n>100_000||mesh.triangles.length/3>100_000)return {ok:false,reason:'INVALID_MESH',detail:'float32 validator resource budget exceeded'};
 const points:[number,number,number][]=[];
 const seen=new Map<string,number>();
 for(let i=0;i<n;i++){
  const x=mesh.positions[3*i]??Number.NaN;
  const y=mesh.positions[3*i+1]??Number.NaN;
  const z=mesh.positions[3*i+2]??Number.NaN;
  const v:[number,number,number]=[Math.fround(x),Math.fround(z),Math.fround(-y)];
  if(!v.every(Number.isFinite))return {ok:false,reason:'INVALID_MESH',detail:'position not float32 finite',vertex:i};
  const key=v.join(',');
  if(seen.has(key))return {ok:false,reason:'FLOAT32_COLLISION',detail:`vertex ${i} collides after export rounding with vertex ${seen.get(key)}`,vertex:i};
  seen.set(key,i);points.push(v);
 }
 const diff=(a:readonly number[],b:readonly number[]):[number,number,number]=>[(a[0]??0)-(b[0]??0),(a[1]??0)-(b[1]??0),(a[2]??0)-(b[2]??0)];
 const dot=(a:readonly number[],b:readonly number[]):number=>(a[0]??0)*(b[0]??0)+(a[1]??0)*(b[1]??0)+(a[2]??0)*(b[2]??0);
 for(let t=0;t<mesh.triangles.length/3;t++){
  const ia=mesh.triangles[3*t],ib=mesh.triangles[3*t+1],ic=mesh.triangles[3*t+2];
  if(ia===undefined||ib===undefined||ic===undefined||ia>=n||ib>=n||ic>=n||ia===ib||ib===ic||ic===ia)
   return {ok:false,reason:'INVALID_MESH',detail:'invalid triangle index',triangle:t};
  const a=points[ia]??[],b=points[ib]??[],c=points[ic]??[];
  const ab=diff(b,a),ac=diff(c,a),bc=diff(c,b);
  const cross:[number,number,number]=[
   ab[1]*ac[2]-ab[2]*ac[1],ab[2]*ac[0]-ab[0]*ac[2],ab[0]*ac[1]-ab[1]*ac[0]];
  const area2=Math.hypot(...cross);
  const scale2=Math.max(dot(ab,ab),dot(ac,ac),dot(bc,bc));
  if(!Number.isFinite(area2)||!Number.isFinite(scale2)||area2<=1e-12*scale2)
   return {ok:false,reason:'FLOAT32_DEGENERATE_TRIANGLE',detail:'zero or near-zero triangle area in exported coordinates',triangle:t};
 }
 const topology=inspectF32Topology(points,mesh.triangles);
 if(!topology.ok)return {ok:false,reason:'FLOAT32_TOPOLOGY',detail:topology.reason};
 // Exact test on the coordinates that will be written (float32 values are exact doubles).
 const crossing=findSelfIntersections(Float64Array.from(points.flat()),mesh.triangles);
 if(crossing.intersectingPairs>0){
  const [first]=crossing.examples;
  return {ok:false,reason:'FLOAT32_SELF_INTERSECTION',detail:`${crossing.intersectingPairs} triangle pairs intersect in exported coordinates`,...(first?{triangle:first[0]}:{})};
 }
 try{return {ok:true,gate:'PASS_FLOAT32_PREFLIGHT_ONLY',glb:generator===undefined?encodeGlb(mesh):encodeGlb(mesh,generator)};}
 catch(error){return {ok:false,reason:'INVALID_MESH',detail:String(error)};}
}
