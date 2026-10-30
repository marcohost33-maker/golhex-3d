/** Independent TypeScript structural preflight over the ACTUAL rounded GLB positions.
 * Fail closed for mesh combinatorial defects; no self-intersection or printability claim.
 * This is a separate M3 candidate, not a change to PR #26.
 */
export interface TopologyWitness {
  readonly ok: boolean;
  readonly reason: string;
  readonly vertices: number;
  readonly triangles: number;
  readonly edges: number;
  readonly components: number;
}
const LIMIT_VERTICES=100_000;
const LIMIT_TRIANGLES=100_000;
type Edge = {faces:number[];dirs:number[];a:number;b:number};
export function inspectF32Topology(points:readonly (readonly [number,number,number])[], indices:Uint32Array):TopologyWitness {
  const vertices=points.length, triangles=indices.length/3;
  const fail=(reason:string,edges=0,components=0):TopologyWitness=>({ok:false,reason,vertices,triangles,edges,components});
  if (!Number.isInteger(triangles) || vertices < 4 || triangles < 4 || vertices>LIMIT_VERTICES || triangles>LIMIT_TRIANGLES) return fail('RESOURCE_OR_MINIMAL_COMPLEXITY_LIMIT');
  const used=new Uint32Array(vertices), incidence:number[][]=Array.from({length:vertices},()=>[]);
  const edges=new Map<string,Edge>(), faces=new Set<string>();
  for (let face=0;face<triangles;face++){
    const a=indices[3*face],b=indices[3*face+1],c=indices[3*face+2];
    if (a===undefined||b===undefined||c===undefined||a>=vertices||b>=vertices||c>=vertices||a===b||b===c||c===a) return fail('INVALID_TRIANGLE_INDEX',edges.size);
    const faceKey=[a,b,c].sort((x,y)=>x-y).join('/');
    if(faces.has(faceKey))return fail('DUPLICATE_FACE',edges.size);
    faces.add(faceKey);
    for(const v of [a,b,c]){used[v]=(used[v]??0)+1;incidence[v]?.push(face);}
    for(const [u,v] of [[a,b],[b,c],[c,a]]){
      if(u===undefined||v===undefined)return fail('INVALID_TRIANGLE_INDEX',edges.size);
      const lo=Math.min(u,v),hi=Math.max(u,v),key=`${lo}:${hi}`;
      let item=edges.get(key);
      if(item===undefined){item={faces:[],dirs:[],a:lo,b:hi};edges.set(key,item);}
      item.faces.push(face);item.dirs.push(u===lo?1:-1);
      if(item.faces.length>2)return fail('NONMANIFOLD_EDGE',edges.size);
    }
  }
  if(used.some(x=>x===0))return fail('UNREFERENCED_VERTEX',edges.size);
  const adjacent: number[][]=Array.from({length:triangles},()=>[]);
  const vertexNeighbors: Array<Map<number,Set<number>>> = Array.from({length:vertices},()=>new Map());
  for(const edge of edges.values()){
    if(edge.faces.length!==2)return fail('BOUNDARY_EDGE',edges.size);
    if((edge.dirs[0]??0)+(edge.dirs[1]??0)!==0)return fail('INCONSISTENT_WINDING',edges.size);
    const f=edge.faces[0],g=edge.faces[1];
    if(f===undefined||g===undefined)return fail('INVALID_ADJACENCY',edges.size);
    adjacent[f]?.push(g);adjacent[g]?.push(f);
    for(const v of [edge.a,edge.b]){
      let a=vertexNeighbors[v]?.get(f);if(a===undefined){a=new Set();vertexNeighbors[v]?.set(f,a);}
      a.add(g);
      let b=vertexNeighbors[v]?.get(g);if(b===undefined){b=new Set();vertexNeighbors[v]?.set(g,b);}
      b.add(f);
    }
  }
  // Closed 2-manifold iff each vertex link is one connected cycle. Since each
  // adjacent edge is exactly in two triangles, connectivity is the missing gate.
  for(let vertex=0;vertex<vertices;vertex++){
    const incident=incidence[vertex]??[];
    if(incident.length<3)return fail('VERTEX_STAR_TOO_SMALL',edges.size);
    const neighbors=vertexNeighbors[vertex];
    if(neighbors===undefined)return fail('VERTEX_LINK_MISSING',edges.size);
    const seen=new Set<number>(),stack=[incident[0]!];
    while(stack.length){const u=stack.pop()!;if(seen.has(u))continue;seen.add(u);
      const nb=neighbors.get(u);
      if(nb===undefined || nb.size!==2)return fail('VERTEX_LINK_NOT_CYCLE',edges.size);
      for(const next of nb)if(!seen.has(next))stack.push(next);
    }
    if(seen.size!==incident.length)return fail('NONMANIFOLD_VERTEX',edges.size);
  }
  // Record closed edge-connected shell count (allows separate interior cavities).
  const seen=new Uint8Array(triangles);let components=0;
  for(let i=0;i<triangles;i++)if(!seen[i]){
    components++;const pending=[i];seen[i]=1;
    while(pending.length){const face=pending.pop()!;
      for(const nb of adjacent[face]??[])if(!seen[nb]){seen[nb]=1;pending.push(nb);}
    }
  }
  return {ok:true,reason:'PASS_COMBINATORIAL_MANIFOLD_ONLY',vertices,triangles,edges:edges.size,components};
}
