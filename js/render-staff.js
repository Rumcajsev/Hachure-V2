/* Staff Map. Loaded after render-kit.js for the shared terrain and path helpers. */
(function () {
const MM = window.MM;
const { makeGrid, rasterHexes, shapeField, closeField, sampleF, contours, boxSmooth, smoothstep, waterLayer, isBrook, townLayer, drawParcels, addRun, gridKey, hexKey } = MM._renderKit;

/* Caches, so an edit that leaves the terrain alone (a road, river, town, label, marker, area, the grid, the network)
   costs only the vector layers:
   - fieldCache: each terrain field (fields, marsh, forest, heights) by the grid and the hexes it reads, one entry each;
   - baseCache: the terrain drawn at one size (paper, fields, parcels, marsh, forest, relief, meadow marks) and the
     drawing state it left, keyed by everything it reads; two sizes at most, evicted canvases freed.
   opt.once (an export) reads the field cache but writes neither, and draws its terrain straight onto its own canvas. */
const fieldCache=new Map(),baseCache=[];
function cachedField(name,key,once,fn){
 const c=fieldCache.get(name);
 if(c&&c.key===key)return c.val;
 const val=fn();
 if(!once)fieldCache.set(name,{key,val});
 return val
}
const STATE_KEYS=['fillStyle','strokeStyle','lineWidth','lineCap','lineJoin','miterLimit','lineDashOffset','globalAlpha','globalCompositeOperation','imageSmoothingEnabled','imageSmoothingQuality','font','textAlign','textBaseline','direction','letterSpacing','filter','shadowBlur','shadowColor','shadowOffsetX','shadowOffsetY'];
function snapState(ctx){const st={dash:ctx.getLineDash(),m:ctx.getTransform()};for(const key of STATE_KEYS)st[key]=ctx[key];return st}
function blitBase(ctx,e){
 ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.globalCompositeOperation='copy';ctx.drawImage(e.canvas,0,0);ctx.restore();
 for(const key of STATE_KEYS)if(ctx[key]!==e.state[key])ctx[key]=e.state[key];
 ctx.setLineDash(e.state.dash);ctx.setTransform(e.state.m)
}
function baseGet(key){const i=baseCache.findIndex(e=>e.key===key);if(i<0)return null;const e=baseCache[i];baseCache.splice(i,1);baseCache.push(e);return e}
function basePut(e){baseCache.push(e);while(baseCache.length>2){const old=baseCache.shift();old.canvas.width=old.canvas.height=0}}
const STAFF_TERRAIN_STYLE=['staffPaper','staffRough','staffTrees','staffForest','staffMode','staffShade','staffTint','staffMinor','staffContour','staffMajor'];
MM.staffExample=function(){
 const d=MM.newDoc(), H=MM.Hex;
 d.hexSize=100;d.orient='flat';d.seed=759;
 Object.assign(d.style,{look:'staff',gridMode:'lines',gridWidth:.014,gridAlpha:.58,gridHand:0,gridColor:'#534e40',labelSize:.355,labelUpper:false,labelWeight:700,buildingScale:.51,roadWidth:.049});
 for(const [q,r] of H.cover(d,2)){
 const [x,y]=H.center(q,r,d),u=x/2000,v=y/1385;
 const peak=(cx,cy,rx,ry,h,slant=0)=>h*(1-Math.hypot((u-cx)/rx,(v-cy+(u-cx)*slant)/ry));
 const east=peak(.80,.812,.268,.30,4.55,.29);
 const spur=peak(.63,.865,.21,.21,2.98,.33);
 const ridge=peak(.63,.188,.31,.173,3.55,.325);
 const north=peak(.87,.194,.169,.226,3.4,-.23);
 const west=peak(.051,.106,.166,.231,3.55);
 const shelf=Math.min(2,peak(.364,.773,.169,.205,4.45,-.26));
 let e=Math.min(4,Math.max(0,Math.round(Math.max(east,spur,ridge,north,west,shelf)))),t;
 if((v<.35+.078*Math.sin(u*19)&&u>.464+.04*Math.sin(v*18)&&!(q===10&&r===-4))||Math.hypot((u-.32)/.2,(v-1.026)/.174)<1||u>.935&&v>.91)t='forest';
 if(q===1&&r===2||q===0&&r===2)t='marsh';
 if(e||t)d.hexes[H.key(q,r)]={e,t};
 }
 const add=(arr,pts,props)=>arr.push({id:MM.uid(),pts,...props});
 add(d.rivers,[[451,-80],[428,68],[355,162],[398,239],[469,293],[446,375],[391,445],[447,527],[438,632],[413,740],[466,843],[441,922],[341,1012],[392,1118],[375,1210],[346,1290],[366,1440]],{size:.123});
 add(d.rivers,[[-20,1164],[114,1117],[158,1082],[228,1091],[284,1055],[341,1012]],{size:.026});
 const town=(q,r,name,count,dx,dy)=>{const [x,y]=H.center(q,r,d);d.towns.push(MM.makeTown(d,x,y,name,{count,seed:q*113+315,labelDx:dx,labelDy:dy,spread:.82}));return [x,y]};
 const a=town(5,1,'Lipki',26,91,-69),b=town(1,6,'Borki',12,58,-62),c=town(12,-2,'Ruda',15,-50,-88);
 const road=(p,cls='track')=>add(d.roads,p,{cls,w:cls==='main'?1.65:1});
 road([[-30,740],[110,727],[261,752],[531,728],[659,695],a,[1040,690],[1180,724],[1370,747],[1596,705],c,[2050,758]],'main');
 road([[1009,-10],[984,144],[879,485],a,[875,850],[843,956],[682,1059],[563,1246],[548,1420]],'road');
 road([[-20,1200],b,[317,1244],[474,1221],[563,1246],[775,1230],[923,1296],[1126,1231]]);
 road([[659,695],[627,532],[532,432],[515,255],[693,86],[679,-30]]);
 road([[879,485],[1097,387],[1265,326],[1446,339],[1720,226],[2026,232]]);
 road([[1370,747],[1394,620],[1577,465],[1720,226],[1764,-25]]);
 road([c,[1760,619],[1695,529],[1577,465]]);
 road([[110,727],[117,914],[207,1014],b,[280,1410]]);
 road([[875,850],[1082,847],[1171,820],[1180,724]]);
 road([[659,695],[608,826],[515,913],[563,1246]]);
 road([[317,1244],[442,1272],[563,1246]]);
 road([[1009,144],[1200,161],[1265,326],[1190,508],[1180,724]]);
 d.roads.at(-1).pts[0]=[984,144];
 for(const [text,x,y,size,spacing] of [['LASY LIPSKIE',1430,245,26,4],['193,4',1657,1111,22,.2],['151,8',169,171,18,.2],['178,6',718,1082,18,.2]])d.labels.push({id:MM.uid(),text,x,y,size,spacing,weight:500,italic:true});
 return d
};
function renderStaff(doc,k,opt={}){
 const start=performance.now(),S=doc.hexSize,MS=MM.Kinds.markScale(doc),hidden=MM.Kinds.hiddenGrid(doc),H=MM.Hex,R=MM._render,s=doc.style,rand=MM.rng(doc.seed+619);
 const once=!!opt.once;
 const out=document.createElement('canvas');out.width=Math.round(doc.width*k);out.height=Math.round(doc.height*k);
 const octx=out.getContext('2d'),paper=s.staffPaper,black=s.staffBuilding||'#272620',dense=MM.densePaths(doc);
 let ctx=octx;
 const line=(p,c,w,d=[])=>{ctx.strokeStyle=c;ctx.lineWidth=w;ctx.setLineDash(d);ctx.stroke(p);ctx.setLineDash([])};
 const path=pts=>{const p=new Path2D();addRun(p,pts);return p};
 const fill=(p,c)=>{ctx.fillStyle=c;ctx.fill(p,'evenodd')};
 const g=makeGrid(doc,hidden?Math.max(S*.14,Math.sqrt(doc.width*doc.height/700000)):Math.max(S*.028,Math.sqrt(doc.width*doc.height/4300000)));
 const noise=new MM.Perlin(doc.seed+84), shift=H.texShift(doc);
 const cells=H.cover(doc,1).map(([q,r])=>[...H.center(q,r,doc),doc.hexes[H.key(q,r)]||{},q,r]);
 const geom=[gridKey(doc),hidden,g.step,g.gw,g.gh,MS].join('|');
 const baseKey=once?null:JSON.stringify([out.width,out.height,k,geom,hexKey(doc,h=>(h.t||'')+'/'+(h.e??'')),doc.parcels||[],STAFF_TERRAIN_STYLE.map(key=>s[key])]);
 let base=once?null:baseGet(baseKey),terrainMs=0;const hit=!!base;
 if(base)blitBase(octx,base);
 else{
 const t0=performance.now();
 // the terrain goes on its own canvas, kept for the next render (an export draws it straight onto its own)
 const tc=once?out:document.createElement('canvas');
 if(!once){tc.width=out.width;tc.height=out.height}
 ctx=tc.getContext('2d');
 ctx.scale(k,k);ctx.fillStyle=paper;ctx.fillRect(0,0,doc.width,doc.height);
 ctx.lineCap=ctx.lineJoin='round';
 // Fix the central disc to each hex's classification on hex maps, blending out to continuous edges.
 function field(test,blur,rough){
  const f=rasterHexes(doc,g,test);if(!f)return null;
  shapeField(doc,g,f,S*blur,rough,doc.seed+15);
  if(!hidden)for(const [x,y,h] of cells){
   const inCell=test(h),rad=S*.78;
   for(let j=Math.max(0,Math.floor((y-rad-g.oy)/g.step));j<g.gh&&j*g.step+g.oy<y+rad;j++)
   for(let i=Math.max(0,Math.floor((x-rad-g.ox)/g.step));i<g.gw&&i*g.step+g.ox<x+rad;i++){
    const D=Math.hypot(g.ox+i*g.step-x,g.oy+j*g.step-y)/S;
    if(D>=.78)continue;
    const a=1-smoothstep(.43,.78,D),z=j*g.gw+i;f[z]=f[z]*(1-a)+(inCell?a:0)
   }
  }
  return closeField(doc,g,f)
 }
 const shape=(F,t,r=1)=>{const p=new Path2D();for(const l of contours(F,g,t,5)){addRun(p,boxSmooth(l,r));p.closePath()}return p};
 const inside=(p,fn)=>{ctx.save();ctx.clip(p,'evenodd');fn();ctx.restore()};
 const fields=cachedField('fields',geom+'#'+hexKey(doc,h=>h.t==='field'),once,()=>field(h=>h.t==='field',.31,.2));
 if(fields){const p=shape(fields,.51);fill(p,'#eae5cc');inside(p,()=>{const l=new Path2D();for(let x=-doc.height;x<doc.width;x+=14){l.moveTo(x,0);l.lineTo(x+doc.height*.45,doc.height)}line(l,'#afa580',.7)})}
 drawParcels(ctx,doc,{tints:['#f3edda','#e1e4c4','#d4ddad','#bbc993'],edge:'#939475',pale:paper,orchard:'#465938'});
 const marsh=cachedField('marsh',geom+'#'+hexKey(doc,h=>h.t==='marsh'),once,()=>field(h=>h.t==='marsh',.4,.74));
 if(marsh){const p=shape(marsh,.52);inside(p,()=>{let m=new Path2D();for(let y=0;y<doc.height;y+=7)for(let x=0;x<doc.width;x+=21){let X=x+rand()*12,Y=y+rand()*3;m.moveTo(X,Y);m.lineTo(X+5+rand()*10,Y)}line(m,'#5396b1',1.15)})}
 const forest=cachedField('forest',geom+'#'+s.staffRough+'#'+hexKey(doc,h=>h.t==='forest'),once,()=>field(h=>h.t==='forest',.435,.86*s.staffRough));
 if(forest){
  const edge=shape(forest,.53,1);fill(edge,s.staffForest);
  inside(edge,()=>{
   const marks=new Path2D(),stipple=new Path2D();
   for(let i=0;i<doc.width*doc.height/400;i++){
    const x=rand()*doc.width,y=rand()*doc.height;
    if(sampleF(forest,g,x,y)<.48)continue;
    stipple.rect(x,y,1,1);
   }
   for(let y=0;y<doc.height;y+=47)for(let x=0;x<doc.width;x+=50){
    let u=x+rand()*33,v=y+rand()*30;
    if(rand()>s.staffTrees||sampleF(forest,g,u,v)<.7)continue;
    marks.moveTo(u,v+6);marks.lineTo(u,v+2);
    if(rand()<.5){for(let j=0;j<3;j++){const w=2+j,Y=v-5+3*j;marks.moveTo(u-w,Y+3);marks.lineTo(u,Y-1);marks.lineTo(u+w,Y+3)}}
    else{marks.moveTo(u,v+3);marks.bezierCurveTo(u-7,v+3,u-4,v-3,u-2,v-3);marks.bezierCurveTo(u-1,v-8,u+3,v-6,u+3,v-2);marks.bezierCurveTo(u+7,v+1,u+3,v+4,u,v+3)}
   }
   fill(stipple,'#61724555');line(marks,'#465938',.99)
  });line(edge,'#506442',1.45,[2,3.4])
 }

 // Compact radial interpolation for isolines on hex maps; fast blurred level stack on hidden-grid maps.
 let high=0;
 for(const k in doc.hexes)high=Math.max(high,doc.hexes[k].e||0);
 if(high){
  const heights=cachedField('heights',geom+'#'+hexKey(doc,h=>h.e),once,()=>{
  const heights=new Float32Array(g.gw*g.gh);
  if(hidden){
   for(let L=1;L<=high;L++){
    const m=rasterHexes(doc,g,h=>(h.e|0)>=L);
    if(!m)break;
    shapeField(doc,g,m,S*.85,.18,doc.seed+15);
    for(let i=0;i<heights.length;i++)heights[i]+=Math.max(0,Math.min(1,m[i]));
   }
   MM.blur(heights,g.gw,g.gh,Math.max(1,.45*S/g.step),3);
  }else{
   const weights=new Float32Array(heights.length);
   for(const [cx,cy,h] of cells){
    const rad=S*2.85;
    for(let j=Math.max(0,Math.floor((cy-rad-g.oy)/g.step));j<g.gh&&j*g.step+g.oy<cy+rad;j++)
    for(let i=Math.max(0,Math.floor((cx-rad-g.ox)/g.step));i<g.gw&&i*g.step+g.ox<cx+rad;i++){
     const dx=(g.ox+i*g.step-cx)/S,dy=(g.oy+j*g.step-cy)/S,D=dx*dx+dy*dy;
     if(D>8.1)continue;
     const w=Math.exp(-.98*D),z=j*g.gw+i;
     weights[z]+=w; heights[z]+=w*(h.e||0)
    }
   }
   for(let j=0,z=0;j<g.gh;j++)for(let i=0;i<g.gw;i++,z++){
    const x=g.ox+i*g.step,y=g.oy+j*g.step,a=(x-shift.x)/S,b=(y-shift.y)/S;
    const [q,r]=H.fromPixel(x,y,doc),[cx,cy]=H.center(q,r,doc),D=Math.hypot(x-cx,y-cy)/S;
    const f=smoothstep(.04,.59,D),local=doc.hexes[H.key(q,r)]?.e||0;
    let v=heights[z]/(weights[z]||1)+.17*noise.noise(a*1.25,b*1.25)+.045*noise.noise(a*3,b*3);
    heights[z]=v+(1-f)*(local-v)*Math.max(0,1-.23/(Math.abs(local-v)+.0001))
   }
   MM.blur(heights,g.gw,g.gh,.09*S/g.step,3);
  }
  return closeField(doc,g,heights)
  });
  const mode=s.staffMode||'D',reliefS=hidden?MS*.55:S;
  if(mode==='D'||mode==='C'){
   const hill=document.createElement('canvas'),gw=g.gw,gh=g.gh;
   hill.width=gw;hill.height=gh;
   const hc=hill.getContext('2d'),im=hc.createImageData(gw,gh),data=im.data;
   const radius=Math.max(1,Math.round(.17*reliefS/g.step));
   for(let j=g.pad;j<gh-g.pad;j++)for(let i=g.pad;i<gw-g.pad;i++){
    const z=j*gw+i;
    const dx=heights[j*gw+Math.min(gw-1-g.pad,i+radius)]-heights[j*gw+Math.max(g.pad,i-radius)];
    const dy=heights[Math.min(gh-1-g.pad,j+radius)*gw+i]-heights[Math.max(g.pad,j-radius)*gw+i];
    const slope=(dx+dy)*reliefS/(2.828*radius*g.step);
    const v=Math.tanh(slope*1.12)*smoothstep(.17,.61,Math.hypot(dx,dy)*reliefS/(2*radius*g.step))*smoothstep(.11,.34,heights[z]);
    const light=v>0;
    data[4*z]=light?255:76;data[4*z+1]=light?254:64;data[4*z+2]=light?235:52;
    data[4*z+3]=255*Math.abs(v)*s.staffShade*(light?1.38:1);
   }
   hc.putImageData(im,0,0);ctx.drawImage(hill,g.ox,g.oy,gw*g.step,gh*g.step);
  }
  for(let n=0;n<high;n++){
   const major=shape(heights,n+.5,2);
   if(mode==='D'||mode==='B')fill(major,'rgba(161,99,36,'+s.staffTint+')');
   if(s.staffMinor){
    ctx.save();ctx.globalAlpha=.66;
    for(const a of [.2,.8])line(shape(heights,n+a,2),s.staffContour,1.05);
    ctx.restore()
   }
   if(s.staffMajor!==false)line(major,s.staffContour,hidden?1.5:2.25)
  }
 }
 // Sparse meadow and survey marks, scaled to paper density on hidden-grid maps.
 const grass=new Path2D(),grassProb=.48*Math.min(1,(S/MS)*(S/MS));
 for(const [x,y,h] of cells)if(!h.t&&!h.e&&rand()<grassProb){
   for(let i=0;i<3;i++){const X=x+MS*(rand()-.5)*1.25,Y=y+MS*(rand()-.5)*1.15;
   for(let j=-1;j<=1;j++){grass.moveTo(X+j*2,Y);grass.lineTo(X+j*4,Y-4+Math.abs(j))}}
 }
 line(grass,'#798753',1.08);
 if(!once){base={key:baseKey,canvas:tc,state:snapState(ctx)};basePut(base);ctx=octx;blitBase(octx,base)}
 terrainMs=performance.now()-t0;
 }
 const brookMax=.058*(MS/S);
 const naturalRivers=dense.rivers.filter(rv=>!rv.ref.canal);
 const water=waterLayer({...doc,rivers:doc.rivers.filter(r=>!r.canal),style:{...s,brookMax}},{...dense,rivers:naturalRivers});
 fill(water.fill,s.staffWater);line(water.fill,'#306888',1.45);
 for(const rv of naturalRivers)if(isBrook(rv,{...s,brookMax})){
  ctx.save();if(MM.Coast)MM.Coast.clipLand(ctx,doc);ctx.strokeStyle='#4389ad';ctx.lineCap=ctx.lineJoin='round';
  for(let i=0;i+1<rv.pts.length;i++){
   const w=Math.max(1.2,(rv.widths[i]+rv.widths[i+1])/2);
   ctx.lineWidth=w;ctx.beginPath();ctx.moveTo(rv.pts[i][0],rv.pts[i][1]);ctx.lineTo(rv.pts[i+1][0],rv.pts[i+1][1]);ctx.stroke();
  }
  ctx.restore();
 }
 const canals=dense.rivers.filter(rv=>rv.ref.canal&&rv.pts.length>=2);
 if(canals.length){
  const runs=[];
  for(const rv of canals)for(let i=0;i+1<rv.pts.length;){
   const w=Math.max(1.6,(rv.widths[i]+rv.widths[i+1])/2),p=new Path2D();p.moveTo(...rv.pts[i]);
   do{p.lineTo(...rv.pts[++i])}while(i+1<rv.pts.length&&rv.widths[i]===w&&rv.widths[i+1]===w);
   runs.push({p,w});
  }
  ctx.save();ctx.lineCap='butt';ctx.lineJoin='miter';ctx.miterLimit=2;
  ctx.strokeStyle='#224a64';for(const {p,w} of runs){ctx.lineWidth=w+Math.max(2.6,Math.min(4.2,w*.32));ctx.stroke(p)}
  ctx.strokeStyle=s.staffWater;for(const {p,w} of runs){ctx.lineWidth=w;ctx.stroke(p)}
  ctx.restore();
 }
 R.drawGrid(ctx,doc);
 R.drawFortGrounds(ctx,doc);
 const towns=townLayer(doc,dense);
 const staffGround={pale:'#efe6c4',grey:'#c8c8bf',rose:'#e2b2b2'};
 for(const {town,tw} of towns){
  if(!town)continue;
  const walled=tw.walls!=='none'&&tw.poly,g=town.ground||'none';
  if(walled&&g!=='none'&&staffGround[g]){
   const p=path(tw.poly);p.closePath();
   ctx.save();
   if(g==='grey'){ctx.strokeStyle='#deddd4';ctx.lineWidth=S*(tw.walls==='bastion'?.24:.14);ctx.globalAlpha=.55;ctx.stroke(p)}
   ctx.globalAlpha=.72;fill(p,staffGround[g]);ctx.restore();
  }else if(MM.settlementTier(town)==='city'&&tw.buildings.length>1){
   const block=tw.poly||R.townCurtain(tw.buildings,S);
   if(block){const p=path(block);p.closePath();ctx.save();ctx.globalAlpha=.7;fill(p,s.staffCity||'#dfd2b8');ctx.globalAlpha=.45;line(p,'#8d806b',1.1);ctx.restore()}
  }
 }
 for(const {town,tw,gm} of towns){
  if(town)for(const b of tw.buildings){
   ctx.save();ctx.translate(b.x,b.y);ctx.rotate(b.ang);ctx.fillStyle=black;ctx.fillRect(-b.w/2,-b.h/2,b.w,b.h);if(b.L)ctx.fillRect(b.L.dx-b.L.w/2,b.L.dy-b.L.h/2,b.L.w,b.L.h);ctx.restore()
  }else if(gm){ctx.save();ctx.translate(gm.x,gm.y);ctx.rotate(gm.ang);ctx.scale(1,gm.flip);ctx.fillStyle=black;for(const r of gm.rects)ctx.fillRect(...r);ctx.restore()}
 }
 const roads=dense.roads.map(r=>({p:path(r.pts),pts:r.pts,cls:r.ref.cls||'road',w:Math.max(2.6,S*s.roadWidth*(r.ref.w??1))}));
 for(const a of roads)if(a.cls==='track')line(a.p,'#413e32',1.52,[8,5]);
 for(const a of roads)if(a.cls==='road'||a.cls==='main')line(a.p,black,a.w+2.7);
 for(const a of roads)if(a.cls==='road'||a.cls==='main')line(a.p,a.cls==='main'?s.staffRoad:paper,a.w);
 for(const a of roads)if(a.cls==='railroad'){
  const spine=Math.max(2.0,a.w*.44),tieHalf=Math.max(3.6,a.w*.72),tieStep=Math.max(7.5,a.w*1.75),tieW=Math.max(1.3,a.w*.28);
  line(a.p,paper,a.w+2.4);
  line(a.p,black,spine);
  const ties=new Path2D();
  MM.walkAlong(a.pts,tieStep,(x,y,nx,ny)=>{ties.moveTo(x-nx*tieHalf,y-ny*tieHalf);ties.lineTo(x+nx*tieHalf,y+ny*tieHalf)});
  ctx.save();ctx.lineCap='butt';line(ties,black,tieW);ctx.restore();
 }
 for(const b of MM.bridges(doc,dense)){
  const x=b.w/2+5,y=Math.max(5,S*s.roadWidth*b.rw*.5+2);
  ctx.save();ctx.translate(b.x,b.y);ctx.rotate(b.ang);
  if(b.kind==='railroad'){
   const ry=Math.max(y+1.5,6.5);
   ctx.fillStyle='#dfd7c2';ctx.fillRect(-x,-ry,x*2,ry*2);
   const ties=new Path2D(),step=Math.max(4.5,ry*.65);
   for(let tx=-x+step*.5;tx<=x-step*.4;tx+=step){ties.moveTo(tx,-ry+1.5);ties.lineTo(tx,ry-1.5)}
   line(ties,black,1.4);
   for(const z of [-1,1])line(path([[-x-4,z*(ry+4.5)],[-x,z*ry],[x,z*ry],[x+4,z*(ry+4.5)]]),black,2.8);
  }else{
   if(b.kind!=='ford'){ctx.fillStyle=paper;ctx.fillRect(-x,-y,x*2,y*2)}
   for(const z of [-1,1])line(path([[-x-3,z*(y+4)],[-x,z*y],[x,z*y],[x+3,z*(y+4)]]),black,2.4,b.kind==='ford'?[3,3]:[]);
  }
  ctx.restore()
 }
 R.drawWorks(ctx,doc,dense);
 const staffFortDoc={...doc,style:{...s,townDark:black,townRed:black,bridgeColor:paper,bridgeEdge:black}};
 R.drawForts(ctx,staffFortDoc,dense);
 const staffDoc={...doc,style:{...s,wallColor:black,worksColor:black,worksEarth:'#b59d6c',townRampart:'#a2a198',bridgeColor:paper,bridgeEdge:black}};
 for(const {town,tw} of towns){
  if(!town||!tw.poly||tw.walls==='none')continue;
  if(tw.walls==='bastion'&&town.rampart==='stone')R.stoneRampart(ctx,staffDoc,dense,tw.poly,(town.seed>>>0)+101);
  else if(tw.walls==='bastion')R.handWork(ctx,staffDoc,dense,R.closedDense(tw.poly,S*.04),true,{seed:(town.seed>>>0)+101,mid:.04,band:.12,inner:true,bridges:true});
  else R.drawCurtain(ctx,staffDoc,dense,tw.poly,(town.seed>>>0)+202);
 }
 R.drawMarkers(ctx,doc);
 R.drawAreas(ctx,doc,dense);
 R.drawNetwork(ctx,doc,dense,{fill:s.staffRoad,edge:black,ink:s.labelColor||black,badge:paper,halo:paper,haloAlpha:.88,text:null});
 function text(l,isTown){
  if(!l.text)return;
  ctx.save();ctx.translate(l.x,l.y);ctx.rotate((l.rot||0)*Math.PI/180);
  const height=Math.max(9,l.size),city=isTown&&l.tier==='city';
  const font=l.font||s.labelFont||'Arial';
  ctx.font=((isTown&&!city)||l.italic?'italic ':'')+(l.weight||500)+' '+height+'px "'+font+'", Arial, sans-serif';
  ctx.textBaseline='middle';ctx.textAlign=l.align||'center';
  ctx.scale(.86,1);ctx.letterSpacing=((l.spacing||0)*height*.1)+'px';
  if(/^\d+,/.test(l.text)){ctx.beginPath();ctx.arc(-ctx.measureText(l.text).width/2-9,1,3,0,Math.PI*2);ctx.fillStyle=black;ctx.fill()}ctx.lineWidth=height*.19;ctx.strokeStyle=paper;ctx.strokeText(l.text,0,0);
  ctx.fillStyle=l.color||s.labelColor||'#211f1a';ctx.fillText(l.text,0,0);ctx.restore()
 }
 for(const t of doc.towns)text(MM.townLabel(t,doc),true);
 for(const l of doc.labels)text(l,false);
 if(!hidden&&s.staffNumbers&&!s.staffCheck){
  ctx.save();ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='bold '+Math.min(21,S*.29)+'px Arial';ctx.fillStyle='#653a21';ctx.strokeStyle=paper;ctx.lineWidth=Math.min(5,S*.08);
  for(const [x,y,h] of cells)if(h.e>0){const Y=y+.45*S;ctx.strokeText(h.e,x,Y);ctx.fillText(h.e,x,Y)}
  ctx.restore()
 }
 if(!hidden&&s.staffCheck)for(const [x,y,h] of cells){
  ctx.fillStyle='#fffcf2';ctx.strokeStyle='#33362e';ctx.lineWidth=1.6;ctx.beginPath();ctx.arc(x,y,Math.min(17,S*.37),0,Math.PI*2);ctx.fill();ctx.stroke();
  ctx.fillStyle='#222';ctx.textAlign='center';ctx.textBaseline='middle';ctx.font='bold '+Math.min(15,S*.32)+'px Arial';ctx.fillText(({forest:'W',water:'L',marsh:'M',field:'F'}[h.t]||'C')+(h.e||0),x,y)
 }
 out.stats={mode:'staff',total:performance.now()-start,terrain:terrainMs,cached:hit};return out
}

/* Colours are the Polish survey sheet's. staffMode keeps the elevation choice of the first version as one letter:
   A plain, B level tint, C relief shading, D both. Shared keys it
   reads: roadWidth, buildingScale, gridMode and the label settings. */
function staffSwatches(st){
 const a=MM.hexToRgb(st.staffPaper||'#faf8ef'),b=MM.hexToRgb(st.staffContour||'#ae7043');
 const mix=t=>'#'+[0,1,2].map(i=>Math.round((a[i]+(b[i]-a[i])*t)*255).toString(16).padStart(2,'0')).join('');
 return {
  levels:[0,.1,.22,.35,.48,.62].map(mix),
  terrain:{clear:st.staffPaper,forest:st.staffForest,field:'#eae5cc',water:st.staffWater,marsh:'#5396b1'},
  parcels:['#f3edda','#e1e4c4','#d4ddad','#bbc993'],
 };
}
MM.defineLook('staff',{
 label:'Staff map',tip:'Polish topographic survey: green woods, brown contours, orange roads',render:renderStaff,drawsAreas:true,drawsNetwork:true,
 prefix:'staff',ignores:['worksColor','worksEarth'],straightRoads:(st)=>st.staffGeometry==='straight',swatches:staffSwatches,
 defaults:{staffForest:'#c4d9a8',staffPaper:'#faf8ef',staffRoad:'#e8a355',staffWater:'#a4d5e7',staffContour:'#ae7043',staffBuilding:'#272620',staffCity:'#dfd2b8',staffMajor:true,staffMinor:true,staffRough:1,staffTrees:.6,staffTint:.106,staffShade:.29,staffNumbers:false,staffMode:'D',staffGeometry:'straight',staffCheck:false},
});


})();
