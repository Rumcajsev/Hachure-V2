// Fixed print scale. Synthetic fixtures are quantised at hex centres first.
function specimen(canvas, index, overlay=false, numerals=false, origin=[1481,630]) {
  const W=canvas.width=680, H=canvas.height=390, S=39;
  const g=canvas.getContext('2d'), rand=MM.rng(1815+index);
  const doc=MM.generateMap(MM.newDoc(),1797);
  const grid={width:W,height:H,hexSize:S,gridOffset:{x:340,y:195}};
  const cells=MM.Hex.cover(grid,4).map(([q,r])=>{
    const [x,y]=MM.Hex.center(q,r,grid);
    const u=x-340,v=y-195;
    const hill=Math.hypot(u/2.1,v+.19*u+19*Math.sin(u/83));
    const bend=v+62*Math.sin(u/104)+.17*u;
    const fork=Math.min(Math.abs(u-.22*v),v<0?Math.abs(u-.97*v):Infinity);
    const levels=[
      +(hill<105),
      +(hill<149)+ +(hill<76),
      v<33*Math.sin(u/94)-.21*u?3:0,
      +(Math.abs(bend)<106)+ +(Math.abs(bend)<39),
      +(fork>51)+ +(fork>126)
    ];
    const key=MM.Hex.key(...MM.Hex.fromPixel(origin[0]+u*doc.hexSize/S,origin[1]+v*doc.hexSize/S,doc));
    return {x,y,e:index===5?doc.hexes[key]?.e||0:levels[index]};
  });
  g.fillStyle='#fcfae9';g.fillRect(0,0,W,H);
  // A normalised kernel keeps terraces flat. Half-integer contours separate
  // coincident steps on a cliff while retaining one boundary per transition.
  const pad=48, step=3, cols=Math.ceil((W+2*pad)/step)+1, rows=Math.ceil((H+2*pad)/step)+1;
  const noise=new MM.Perlin(1815);
  const z=new Float64Array(cols*rows), weight=new Float64Array(z.length);
  for(const {x,y,e} of cells) {
    for(let j=Math.max(0,Math.floor((y+pad-125)/step));j<rows && j*step<y+pad+125;j++)
      for(let i=Math.max(0,Math.floor((x+pad-125)/step));i<cols && i*step<x+pad+125;i++){
        // Use a fixed oblique kernel to soften single-cell peaks.
        const u=i*step-pad-x,v=j*step-pad-y;
        const d=.66*(u+.46*v)**2+1.48*(v-.46*u)**2;
        const w=Math.exp(-d/(2*27**2)), k=j*cols+i;
        weight[k]+=w; z[k]+=w*e;
      }
  }
  for(let k=0;k<z.length;k++) z[k]/=weight[k];
  // Small coherent offsets break the hex rhythm without moving the samples.
  const raw=z.slice();
  for(let j=5;j<rows-5;j++)for(let i=5;i<cols-5;i++){
    const x=i*step-pad,y=j*step-pad;
    const u=i+3.6*noise.noise(x/88,y/88),v=j+3.6*noise.noise(x/88+18,y/88);
    const a=u%1,b=v%1,k=Math.floor(u)+Math.floor(v)*cols;
    z[j*cols+i]=(1-b)*((1-a)*raw[k]+a*raw[k+1])+b*((1-a)*raw[k+cols]+a*raw[k+cols+1]);
  }
  function height(x,y){
    x=(x+pad)/step;y=(y+pad)/step;
    const i=Math.floor(x),j=Math.floor(y),k=i+j*cols,a=x-i,b=y-j;
    return (1-b)*((1-a)*z[k]+a*z[k+1])+b*((1-a)*z[k+cols]+a*z[k+cols+1]);
  }
  for(const cell of cells) if(cell.x>=0&&cell.x<W&&cell.y>=0&&cell.y<H)
    cell.reconstructed=Math.round(height(cell.x,cell.y));
  function mark(x,y){
    if(x<-35||y<-35||x>W+35||y>H+35) return;
    const dx=height(x-9,y)-height(x+9,y),dy=height(x,y-9)-height(x,y+9);
    const m=Math.hypot(dx,dy);
    if(m<.01)return;
    const a=dx/m,b=dy/m, shade=.5+.354*(a+b);
    // Estimate radius of curvature from the transverse second derivative.
    // Stop before adjacent normals intersect on the inside of a bend.
    const h=height(x,y);
    const bend=height(x-14*b,y+14*a)+height(x+14*b,y-14*a)-2*h;
    const radius=196*m/(18*Math.abs(bend)+.001);
    const tight=Math.max(0,1-radius/65);
    const half=Math.min(39,8.2/m)*(.86+.26*rand())*(1-.37*tight);
    const lo=Math.min(half,bend<0?.46*radius:radius*.89);
    const hi=Math.min(half,bend>0?.46*radius:radius*.89);
    const gain=(.87+.84*shade)*(.92+.16*rand())*(1-.83*tight*(1-shade));
    // Feather each side independently. Fade and shorten the broken ends.
    const curve=5.5*noise.noise(x/54,y/54);
    for(const sign of [-1,1]){
      let length=(sign<0?lo:hi)*(.92+.16*rand());
      // Prevent a long tip from crossing the next course at a saddle.
      for(let d=3;d<length;d+=2){
        const level=height(x+a*sign*d,y+b*sign*d);
        if(Math.abs(level-h)>.47 || sign*(level-h)>.01){length=d;break}
      }
      for(let t=0;t<length;){
        const f=1-t/length;
        const end=Math.min(length,t+1.5+(3+rand()*7)*f);
        g.lineWidth=gain*(.34+.70*f**.72);
        g.strokeStyle='rgba(35,47,38,'+(.07+.89*f**.8)+')';
        g.beginPath();
        const n=Math.ceil((end-t)/1.4);
        for(let i=0;i<=n;i++){
          const s=sign*(t+(end-t)*i/n);
          const off=curve*(s/half)**2+(rand()-.5)*.51;
          g.lineTo(x+a*s-b*off,y+b*s+a*off);
        }
        g.stroke();
        t=end+.28+rand()*(1.55-f);
      }
    }
  }
  // Chain shared mesh edges, then walk each curve in equal arc increments.
  for(let level=.5;level<5;level++){
    const nodes=new Map();
    function edge(k,d){
      const id=k*2+(d===1?0:1);
      if(!nodes.has(id)){
        const t=(level-z[k])/(z[k+d]-z[k]);
        nodes.set(id,{x:(k%cols+(d===1?t:0))*step-pad,
          y:(Math.floor(k/cols)+(d===1?0:t))*step-pad,links:[]});
      }
      return nodes.get(id);
    }
    for(let j=0;j<rows-1;j++)for(let i=0;i<cols-1;i++){
      const k=j*cols+i, hits=[];
      for(const [p,d] of [[k,1],[k+1,cols],[k+cols,1],[k,cols]])
        if((z[p]<level)!==(z[p+d]<level)) hits.push(edge(p,d));
      for(let h=0;h<hits.length;h+=2){
        const a=hits[h],b=hits[h+1]; a.links.push(b);b.links.push(a);
      }
    }
    for(const degree of [1,2]) for(const start of nodes.values()){
      if(start.done||start.links.length!==degree) continue;
      let p=start,rest=rand()*4;
      while(p&&!p.done){
        p.done=true;
        const q=p.links.find(n=>!n.done)||p.links.find(n=>n===start);
        if(!q)break;
        const dx=q.x-p.x,dy=q.y-p.y,len=Math.hypot(dx,dy);
        while(rest<len){
          mark(p.x+dx*rest/len,p.y+dy*rest/len);
          rest+=4.65+.65*rand();
        }
        rest-=len;p=q;
      }
    }
  }
  if(numerals && !overlay){
    // Rank true cell centres by clear paper, then thin repeated values.
    const ink=g.getImageData(0,0,W,H).data;
    const candidates=cells.filter(p=>p.x>39&&p.y>32&&p.x<W-39&&p.y<H-32);
    for(const p of candidates){
      let cost=0;
      for(let j=-11;j<=11;j++)for(let i=-8;i<=8;i++)
        cost+=252-ink[4*((p.y+j)*W+Math.round(p.x)+i)];
      p.cost=cost+.3*Math.hypot(p.x-W/2,p.y-H/2);
    }
    const labels=[];
    g.font='italic bold 20px Georgia';
    g.textAlign='center';g.textBaseline='middle';g.lineJoin='round';
    g.lineWidth=4;g.strokeStyle='#fcfae9';g.fillStyle='#393629';
    for(const p of candidates.sort((a,b)=>a.cost-b.cost)){
      if(p.cost>1000 && labels.some(q=>q.e===p.e)) continue;
      if(labels.some(q=>q.e===p.e && Math.hypot(p.x-q.x,p.y-q.y)<(p.e?153:290))) continue;
      labels.push(p);
      g.strokeText(p.e,p.x,p.y);g.fillText(p.e,p.x,p.y);
    }
  }
  if(overlay) for(const {x,y,e} of cells){
    g.beginPath();
    for(const p of MM.Hex.corners(x,y,S))g.lineTo(...p);
    g.closePath();g.strokeStyle='#65492448';g.lineWidth=.6;g.stroke();
    g.fillStyle='#fffbeaef';g.beginPath();g.arc(x,y,11,0,7);g.fill();
    g.font='bold 15px Georgia';g.textAlign='center';g.textBaseline='middle';
    g.fillStyle='#7b321c';g.fillText(e,x,y);
  }
  return cells;
}
if(typeof module!=='undefined')module.exports=specimen;
