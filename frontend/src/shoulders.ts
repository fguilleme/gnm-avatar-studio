import * as T from 'three';
import {rigMaterial} from './lipGuard.ts';
// Extend the actual open boundary in neck space. No index changes to the head.
export function shoulders(body:T.SkinnedMesh,neck:T.Object3D,shirt:T.Mesh,portraitExposure=100,volume=0){
 const g=body.geometry,idx=g.index,ids=g.getAttribute('_gnm_id'),p=g.getAttribute('position'),n=g.getAttribute('normal'),uv=g.getAttribute('uv');
 if(!idx||!ids||!uv||!n||p.count!==12608)return;
 const edge=new Map<number,number>(),rep=new Map<number,number>();
 for(let k=0;k<idx.count;k+=3)for(let j=0;j<3;j++){
   const i=idx.getX(k+j),a=ids.getX(i),b=ids.getX(idx.getX(k+(j+1)%3));rep.set(a,i);
   const key=Math.min(a,b)*65536+Math.max(a,b);edge.set(key,(edge.get(key)||0)+1);
 }
 const boundary=new Set<number>();for(const [key,c] of edge)if(c===1){boundary.add(key>>16);boundary.add(key&65535)}
 const N=boundary.size;if(N!==110)return;
 const origin=neck.position,vec=new T.Vector3(),v=(i:number)=>new T.Vector3().fromBufferAttribute(p,i).sub(origin);
 const angle=(a:T.Vector3)=>Math.atan2(a.x,a.z);
 const rim=Array.from(boundary,x=>rep.get(x)!).sort((a,b)=>angle(v(a))-angle(v(b)));
 for(let i=0;i<N;i++){const a=ids.getX(rim[i]),b=ids.getX(rim[(i+1)%N]);if(edge.get(Math.min(a,b)*65536+Math.max(a,b))!==1)return}
 // Soft bilateral clavicle ridge, central notch and deltoid cap in bind metres.
 // Calibrate once from the saved portrait, never from the moving light or pose.
 const lift=.00018+.00066*T.MathUtils.smoothstep(portraitExposure,105,176);
 const gauss=(x:number)=>Math.exp(-x*x);
 function relief(a:T.Vector3){
   const x=Math.abs(a.x),y=a.y,front=smooth(a.z,.002,.034);
   const arch=-.041+.22*x+.003*Math.sin(57*x);
   const line=(y-arch)/.0125;
   const ridge=front*smooth(x,.006,.027)*(1-smooth(x,.092,.146))*(.0036*gauss(line)-.0016*gauss((line-1.6)/1.35));
   const hollow=.0027*front*gauss(x/.014)*gauss((y+.033)/.016);
   const cap=.003*gauss((x-.151)/.033)*gauss((a.z+.009)/.051)*gauss((y+.024)/.043);
   const crest=lift*front*smooth(x,.011,.031)*(1-smooth(x,.088,.127))
     *(1-smooth(y,-.012,-.002))*gauss(line*1.12);
   // Broad bind-space planes, shared by the neck and its extension. Keep
   // vertical ordering intact; normals are rebuilt after each deformation.
   if(volume>0){
     const span=smooth(x,.012,.046)*(1-smooth(x,.089,.139));
     const h=y-arch-.004*smooth(x,.054,.11);
     const bone=.0058*span*gauss(h/.017);
     const fossa=.0068*gauss((x-.071)/.042)*gauss((h-.026)/.021);
     const sternum=.0014*gauss(x/.038)*gauss((y+.069)/.039)
                  -.0011*gauss(x/.022)*gauss((y+.034)/.020);
     const shoulder=.0035*gauss((x-.136)/.029)*gauss((y+.046)/.039);
     const envelope=front*(1-smooth(y,-.005,.014))*smooth(y,-.125,-.085)
                    *(1-smooth(x,.145,.174))*smooth(Math.hypot(x,a.z),.043,.061);
     a.z+=volume*envelope*(bone-fossa+sternum+shoulder);
   }
   a.z+=ridge-hollow+crest;a.y+=cap+.48*(ridge+crest);
 }
 const positions:number[]=[],tex:number[]=[],indices:number[]=[],bindings:number[]=[],weight:number[]=[];
 const steps=17,driver=shirt.geometry.getAttribute('position'),base=driver.array.slice();
 const smooth=T.MathUtils.smoothstep;
 for(let row=0;row<=steps;row++)for(let j=0;j<N;j++){
   const i=rim[j],a=v(i),u=row/steps,theta=angle(a),sn=Math.sin(theta),cs=Math.cos(theta);
   const side=Math.abs(sn),front=Math.max(cs,0);
   // Broad shoulder shelf rolls down over the deltoid. Ease away from the seam tangent.
   const out=new T.Vector3(.213*sn,-.175,.107*cs-.009);
   const tangent=new T.Vector3().fromBufferAttribute(n,i);
   const across=new T.Vector3(sn,-.42,cs*.45);across.addScaledVector(tangent,-across.dot(tangent)).normalize();
   const b=a.clone().addScaledVector(across,.036+.028*side);
   const c=new T.Vector3(.211*sn,-.028-.089*front-.043*Math.max(-cs,0),.098*cs-.01);
   const x=a.clone().multiplyScalar((1-u)**3).addScaledVector(b,3*u*(1-u)**2).addScaledVector(c,3*u*u*(1-u)).addScaledVector(out,u**3);
   relief(x);positions.push(...x.toArray());tex.push(uv.getX(i),uv.getY(i)-.012*u);
   const k=row*N+j,l=row*N+(j+1)%N;
   if(row)indices.push(k-N,k,l,k-N,l,l-N);
   bindings.push(80*Math.round(8+6*u)+(Math.round(theta*40/Math.PI)+80)%80);
   weight.push(smooth(u,0,.37)*(1-smooth(u,.68,1)));
 }
 const geom=new T.BufferGeometry();geom.setAttribute('position',new T.Float32BufferAttribute(positions,3));geom.setAttribute('uv',new T.Float32BufferAttribute(tex,2));geom.setIndex(indices);
 const mesh=new T.Mesh(geom,rigMaterial(body));mesh.frustumCulled=false;mesh.name='Shoulders';neck.add(mesh);
 // Same tissue shader, map, normal map and lighting as the head. Reference
 // the avatar's own neck texel; no directional colour or shadows baked in.
 const mat=rigMaterial(body),previous=mat.onBeforeCompile;
 mat.onBeforeCompile=function(shader,renderer){
   previous.call(this,shader,renderer);
   shader.uniforms.neckOrigin={value:origin};
   shader.vertexShader='uniform vec3 neckOrigin; varying vec3 localBust;\n'+shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
     localBust=position;
     #ifdef USE_SKINNING
       localBust-=neckOrigin;
     #endif`);
   shader.fragmentShader='varying vec3 localBust;\n'+shader.fragmentShader.replace('#include <roughnessmap_fragment>',`#include <roughnessmap_fragment>
     float shoulderBlend=1.-smoothstep(-.046,.029,localBust.y);
     if(shoulderBlend>0.){
       vec3 neckPigment=textureLod(map,vec2(.5,.947),1.).rgb*diffuse;
       float warmth=clamp(1.-neckPigment.g,.15,.9);
       diffuseColor.rgb=mix(diffuseColor.rgb,neckPigment*vec3(1.,.978,.966),.38*shoulderBlend);
       roughnessFactor=mix(roughnessFactor,.58+.095*warmth,shoulderBlend);
     }`).replace('#include <opaque_fragment>',`
     // High-exposure portrait lights compress contrast near the highlight knee.
     // Reduce only the indirect fill, never bake an occlusion into the albedo.
     float fillTrim=0.;
     #ifdef TONE_MAPPING
       fillTrim=shoulderBlend*smoothstep(1.05,1.8,toneMappingExposure);
     #endif
     outgoingLight=max(vec3(0.),outgoingLight-.58*fillTrim*reflectedLight.indirectDiffuse);
     #include <opaque_fragment>`);
 };
 const pos=geom.getAttribute('position'),rest=pos.array.slice();const inv=new T.Matrix4();
 const attached=()=>{neck.updateWorldMatrix(true,false);body.updateWorldMatrix(true,false);inv.copy(neck.matrixWorld).invert().multiply(body.matrixWorld)};
 function actual(j:number){return body.getVertexPosition(rim[j],vec).applyMatrix4(inv)}
 // Limited lower-neck band only, in the preview's own decoded copy.
 const band:{i:number,x:number,y:number,z:number,h:number,w:number}[]=[];
 for(let i=0;i<p.count;i++){
   const a=v(i),w=(1-smooth(a.y,-.014,.042))*smooth(Math.hypot(a.x,a.z),.041,.079);
   if(w>0){const h=3*(8*80+(Math.round(angle(a)*40/Math.PI)+80)%80);relief(a);a.add(origin);band.push({i,x:a.x,y:a.y,z:a.z,w,h})}
 }
 // Sum oriented areas by canonical ID, including both sides of UV seams.
 const originalNormals=n.array.slice(),mask=new Uint8Array(p.count),faces:number[]=[];
 for(const a of band)mask[a.i]=1;
 for(let t=0;t<idx.count;t+=3){const i=idx.getX(t),j=idx.getX(t+1),k=idx.getX(t+2);if(mask[i]||mask[j]||mask[k])faces.push(i,j,k)}
 const accum=new Float32Array(3*17821),normal=new T.Vector3(),e1=new T.Vector3(),e2=new T.Vector3();
 function normalsAtJoin(){
   const m=geom.getAttribute('normal');accum.fill(0);
   for(let t=0;t<faces.length;t+=3){
     const i=faces[t],j=faces[t+1],k=faces[t+2];
     vec.fromBufferAttribute(p,i);e1.fromBufferAttribute(p,j).sub(vec);e2.fromBufferAttribute(p,k).sub(vec);e1.cross(e2);
     for(let q=t;q<t+3;q++){const h=3*ids.getX(faces[q]);accum[h]+=e1.x;accum[h+1]+=e1.y;accum[h+2]+=e1.z}
   }
   for(const a of band){const i=a.i;normal.fromArray(accum,3*ids.getX(i)).normalize();
     vec.fromArray(originalNormals,i*3).lerp(normal,1-smooth(a.y-origin.y,.009,.042)).normalize();n.setXYZ(i,vec.x,vec.y,vec.z)}
   for(let j=0;j<N;j++){
     vec.fromBufferAttribute(n,rim[j]);normal.fromBufferAttribute(m,j);
     if(normal.dot(vec)>0)vec.lerp(normal,.38).normalize();
     n.setXYZ(rim[j],vec.x,vec.y,vec.z);m.setXYZ(j,vec.x,vec.y,vec.z);
   }
   n.needsUpdate=true;m.needsUpdate=true;
 }
 // Replace the raised collar proxy with a fitted neck/trapezius profile.
 // Rows encode half-width, front/back depth, crest, front drop, in mm.
 const contour=[[36,40,36,49,1],[42,43,38,46,3],[48,46,40,40,5],[52,48,44,32,8],[55,49,47,25,11],[60,51,50,19,17],[69,53,55,14,24],[86,56,63,8,35],[108,62,70,3,44],[124,68,79,1,55],[141,74,84,-3,62],[155,80,89,-10,66],[170,85,96,-17,68],[184,90,100,-29,70],[196,95,108,-49,66],[206,98,115,-83,49],[213,98,116,-175,0]];
 function profile(){
   const {rings,drops}=shirt.userData.bust;
   for(let j=0;j<contour.length;j++){
     const [w,f,b,y,d]=contour[j];const i=j*80*3;
     const lift=Math.max(driver.array[i+61]-base[i+61],driver.array[i+181]-base[i+181]);
     rings[j*4]=.001*w/shirt.scale.x+(driver.array[i+60]-base[i+60]-driver.array[i+180]+base[i+180])*.5;
     rings[j*4+1]=.001*f/shirt.scale.z+driver.array[i+2]-base[i+2];
     rings[j*4+2]=.001*b/shirt.scale.z-driver.array[i+122]+base[i+122];
     rings[j*4+3]=y+lift;drops[j]=d+lift-driver.array[i+1]+base[i+1];
   }
 }
 function normalGap(){let max=0;for(let j=0;j<N;j++)max=Math.max(max,vec.fromBufferAttribute(n,rim[j]).distanceTo(normal.fromBufferAttribute(geom.getAttribute('normal'),j)));return max}
 function update(){
   for(const {i,x,y,z,h,w} of band)p.setXYZ(i,x+w*(driver.array[h]-base[h])*shirt.scale.x,
     y+w*(driver.array[h+1]-base[h+1])*shirt.scale.y,z+w*(driver.array[h+2]-base[h+2])*shirt.scale.z);
   p.needsUpdate=true;
   attached();
   for(let j=0;j<N;j++){
     const a=actual(j),dx=a.x-rest[j*3],dy=a.y-rest[j*3+1],dz=a.z-rest[j*3+2];
     for(let row=0;row<=steps;row++){
       const i=row*N+j,k=3*i,h=3*bindings[i],w=weight[i],s=1-w;
       pos.setXYZ(i,rest[k]+dx*s+w*(driver.array[h]-base[h])*shirt.scale.x,
         rest[k+1]+dy*s+w*(driver.array[h+1]-base[h+1])*shirt.scale.y,
         rest[k+2]+dz*s+w*(driver.array[h+2]-base[h+2])*shirt.scale.z);
     }
   }
   pos.needsUpdate=true;geom.computeVertexNormals();normalsAtJoin();
 }
 function gap(){attached();let max=0;const tmp=new T.Vector3();for(let j=0;j<N;j++)max=Math.max(max,actual(j).distanceTo(tmp.fromBufferAttribute(pos,j)));return max*1000}
 return {mesh,update,gap,profile,normalGap,count:N,dispose(){mesh.removeFromParent();geom.dispose()}};
}
