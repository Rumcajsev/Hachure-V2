// Pass 01. Coordinates are print pixels at twice the document scale.
function engrave(canvas, doc, strength = 1, sculpt = 1, treatment = "original") {
  const W = canvas.width = doc.width * 2, H = canvas.height = doc.height * 2;
  const ctx = canvas.getContext('2d'), random = MM.rng(1797), noise = new MM.Perlin(7188);
  ctx.fillStyle = '#f2ebda';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#23201b';

  // Compact radial reconstruction including implicit zero cells.
  const S = doc.hexSize * 2, step = 4, nx = Math.ceil(W / step) + 2;
  const ny = Math.ceil(H / step) + 2, field = () => new Float32Array(nx * ny);
  const sum = field(), weights = field(), z = field();
  const cells = MM.Hex.cover(doc).map(([q,r]) => {
    const [x,y] = MM.Hex.center(q,r,doc).map(v => 2*v);
    const e = doc.hexes[MM.Hex.key(q,r)]?.e || 0;
    const radius = (treatment === "original" ? 2.85 : 2.62)*S;
    for (let j=Math.max(0,Math.floor((y-radius)/step)); j<ny && j*step<=y+radius; j++)
      for (let i=Math.max(0,Math.floor((x-radius)/step)); i<nx && i*step<=x+radius; i++) {
        const d = ((i*step-x)**2 + (j*step-y)**2) / radius**2;
        if (d>=1) continue;
        const w = (1-d)**5, k = j*nx+i;
        sum[k] += e*w;
        weights[k] += w;
      }
    return {x,y,e};
  });
  for (let k=0;k<sum.length;k++) sum[k] /= weights[k] || 1;
  function sample(a,x,y) {
    x = Math.max(0,Math.min(W,x))/step;
    y = Math.max(0,Math.min(H,y))/step;
    const i=Math.floor(x), j=Math.floor(y), k=j*nx+i, u=x-i, v=y-j;
    return (1-v)*(a[k]*(1-u)+a[k+1]*u)+v*(a[k+nx]*(1-u)+a[k+nx+1]*u);
  }
  // Warp the surface, never the individual strokes. Secondary folds run
  // longer along the local fall line than across it.
  for (let j=0;j<ny;j++) for (let i=0;i<nx;i++) {
    const x=i*step,y=j*step;
    const dx=sample(sum,x+70,y)-sample(sum,x-70,y);
    const dy=sample(sum,x,y+70)-sample(sum,x,y-70);
    const m=Math.hypot(dx,dy)+0.06;
    let fold=0;
    for (const t of [-1,0,1]) fold+=noise.noise((x+t*42*dx/m)/94,(y+t*42*dy/m)/94);
    const warp = (offset) => 83*noise.noise(x/248+offset,y/248)+8*noise.noise(x/66,y/66+offset);
    z[j*nx+i]=sample(sum,x+sculpt*(warp(13)+14*fold*dx/m),y+sculpt*(warp(32)+14*fold*dy/m));
  }
  function flow(x,y) {
    const a=sample(z,x-9,y)-sample(z,x+9,y), b=sample(z,x,y-9)-sample(z,x,y+9);
    const m=Math.hypot(a,b);
    if (m<0.006) return null;
    const light=(a+b)/(m*Math.SQRT2);
    const slope=Math.min(1,(m-0.006)*12);
    return [a/m,b/m,Math.min(.86,strength*slope*(.18+.86*((1+light)/2)**1.6))];
  }

  if (treatment !== "original") {
    // Sample each half-level crossing on the mesh. Thin by distance in
    // print space so diagonal slopes get the same pitch as axial slopes.
    const strong = treatment === "dufour", pitch = 8;
    const stride = Math.ceil(W/pitch)+2;
    const seeds = new Map();
    function course(x,y,level) {
      const key = Math.floor(y/pitch)*stride+Math.floor(x/pitch);
      for(let j=-1;j<=1;j++) for(let i=-1;i<=1;i++) {
        const p=seeds.get(key+j*stride+i);
        if(p && Math.hypot(x-p.x,y-p.y)<pitch*.93) return;
      }
      seeds.set(key,{x,y});
      const offset=(random()-.5)*.16;
      function half(sign) {
        const points=[];
        let u=x,v=y, spread=1;
        const limit=.40+sign*offset+.16*random();
        for(let i=0;i<76;i++) {
          const f=flow(u,v);
          if(!f || Math.abs(sample(z,u,v)-level)>limit || u<0 || v<0 || u>=W || v>=H) break;
          const [a,b]=f;
          const light=(1+(a+b)/Math.SQRT2)/2;
          const slope=Math.min(1,Math.hypot(sample(z,u-9,v)-sample(z,u+9,v),
            sample(z,u,v-9)-sample(z,u,v+9))*14);
          const width=(.85+light**1.5*(strong?2.45:.95))*(.48+.52*slope);
          // Reduce weight where neighbouring fall lines converge.
          const left=flow(u-4*b,v+4*a), right=flow(u+4*b,v-4*a);
          if(left && right) spread*=1+sign*((left[1]-right[1])*a-(left[0]-right[0])*b)/4;
          if(spread<.22) break;
          points.push([u,v,a,b,width*Math.min(1,spread**.72)]);
          u+=sign*a*2; v+=sign*b*2;
        }
        return points;
      }
      const line=half(-1).slice(1).reverse().concat(half(1));
      if(line.length<6) return;
      const back=[], gain=strength*(.95+.1*random());
      ctx.beginPath();
      for(let i=0;i<line.length;i++) {
        const [u,v,a,b,width]=line[i];
        const w=.5*width*gain*Math.min(1,Math.sqrt(Math.min(i,line.length-1-i)/9));
        const jitter=(random()-.5)*.45;
        ctx.lineTo(u-b*(w+jitter),v+a*(w+jitter));
        back.push([u+b*(w-jitter),v-a*(w-jitter)]);
      }
      for(const p of back.reverse()) ctx.lineTo(...p);
      ctx.fill();
    }
    for(let j=0;j<ny-2;j++) for(let i=0;i<nx-2;i++) {
      const k=j*nx+i, h=z[k], level=Math.floor(h)+.5;
      for(const delta of [1,nx]) {
        const t=(level-h)/(z[k+delta]-h);
        if(t>=0 && t<1) course((i+(delta===1?t:0))*step,(j+(delta===nx?t:0))*step,level);
      }
    }
    return cells;
  }
  // Grow neighbouring streamlines sideways. A shared distance mask lets
  // infill strokes start anywhere between diverging bundles.
  const used=new Uint8Array(W*H), queue=[];
  const free=(x,y)=>x>=0 && y>=0 && x<W && y<H && !used[Math.floor(y)*W+Math.floor(x)];
  function trace(x,y,sign,n) {
    const path=[];
    let prev;
    for(let i=0;i<n && free(x,y);i++) {
      const f=flow(x,y);
      if(!f || (prev && prev[0]*f[0]+prev[1]*f[1]<.7)) break;
      path.push([x,y,...f]);
      x+=sign*2*f[0]; y+=sign*2*f[1]; prev=f;
    }
    return path;
  }
  function stroke(x,y) {
    if(!free(x,y) || !flow(x,y)) return;
    const length=64+random()*64, split=.25+.5*random();
    const p=trace(x,y,-1,length*split).slice(1).reverse().concat(trace(x,y,1,length*(1-split)));
    if(p.length<8) return;
    const gain=3.13*(.9+.2*random()), right=[];
    ctx.beginPath();
    for(let i=0;i<p.length;i++) {
      const [u,v,a,b,ink]=p[i];
      const width=gain*ink*Math.min(1,Math.sqrt(Math.min(i,p.length-1-i)/4));
      const wobble=(random()-.5)*.49;
      ctx.lineTo(u-b*(width+wobble),v+a*(width+wobble));
      right.push([u+b*(width-wobble),v-a*(width-wobble)]);
      for(let j=-4;j<=4;j++) {
        const row=Math.floor(v)+j;
        if(row<0 || row>=H) continue;
        const r=Math.floor(Math.sqrt(23-j*j));
        used.fill(1,row*W+Math.max(0,Math.floor(u)-r),row*W+Math.min(W,Math.floor(u)+r+1));
      }
      if(i%20===9) for(const sign of [-1,1]) {
        const d=sign*(6.5+random()*.35);
        queue.push([u-b*d,v+a*d]);
      }
    }
    for(let i=right.length-1;i>=0;i--) ctx.lineTo(...right[i]);
    ctx.fill();
  }
  for(let i=0;i<130000;i++) {
    stroke(random()*W,random()*H);
    for(let head=0;head<queue.length;head++) stroke(...queue[head]);
    queue.length=0;
  }
  return cells;
}
if(typeof module!=='undefined') module.exports=engrave;
