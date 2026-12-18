// Fixed centres and marks for A/B. C adds a denser second cohort.
function woodland(plate, real, variant, showGrid=false, scale=1, stats=null) {
  const g=plate.getContext('2d',{willReadFrequently:!!stats}), origin=real?[1637,1170]:[1481,630];
  const cells=specimen(plate,5,false,false,origin);
  const doc=MM.generateMap(MM.newDoc(),1797), rng=MM.rng(1852), noise=new MM.Perlin(1838);
  const forest=cells.filter(({x,y})=>{
    if(real) {
      const key=MM.Hex.key(...MM.Hex.fromPixel(origin[0]+(x-340)*doc.hexSize/39,origin[1]+(y-195)*doc.hexSize/39,doc));
      return doc.hexes[key]?.t==='forest';
    }
    const u=x-330,v=y-192+.24*u+38*Math.sin(u/90);
    return Math.hypot(u/2.1,v)<122 && !(x>370&&x<480&&y>190);
  });
  const ink='#283126',paper='#fcfae9', trees=[];
  const mixed=variant===3;
  const bins=new Map();
  for(let i=0;i<13000;i++){
    const x=45+rng()*590,y=rng()*390;
    const density=noise.noise(x/54,y/54)+.45*noise.noise(x/19,y/19);
    const edge=35+13*noise.noise(x/40+17,y/36);
    if(!forest.some(p=>(x-p.x)**2+(y-p.y)**2<edge**2))continue;
    if(density<-.32 || rng()>.48+density)continue;
    const small=rng()<.17, size=(small?.47:1)*(.78+.46*rng());
    const key=Math.floor(x/20)+40*Math.floor(y/20);
    const spacing=i<6000?14:10;
    let blocked=false;
    for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++){
      const group=bins.get(key+j*40+k);
      if(group?.some(p=>Math.hypot(x-p.x,y-p.y)<spacing*(size+p.size)/2))blocked=true;
    }
    if(blocked)continue;
    const tree={x,y,size,small,seed:i+845,extra:i>=6000};
    trees.push(tree);
    if(!bins.has(key))bins.set(key,[]);
    bins.get(key).push(tree);
  }
  const visible=trees.filter(t=>{
    if(!mixed)return !t.extra||variant===2;
    const patch=noise.noise(t.x/41+6,t.y/41)+.45*noise.noise(t.x/22,t.y/22+3);
    return t.extra ? patch>=.30 : patch>=-.27 || MM.rng(t.seed*97)()>=.48;
  });
  const bases=visible.filter(t=>!t.small);
  const target=Math.round(bases.length*(scale===.75?1.65:scale===.6?2.3:1));
  // Grow around the original trees so the same clearings survive at each size.
  const add=MM.rng(18520);
  let count=bases.length;
  for(let i=0;i<20000 && count<target;i++){
    const parent=bases[Math.floor(add()*bases.length)],angle=add()*Math.PI*2;
    const distance=scale*(10+add()*10);
    const x=parent.x+distance*Math.cos(angle),y=parent.y+distance*Math.sin(angle);
    const size=.78+.46*add();
    if(y<0||y>=390||!forest.some(p=>Math.hypot(x-p.x,y-p.y)<35+13*noise.noise(x/40+17,y/36)))continue;
    if(visible.some(p=>Math.hypot(x-p.x,y-p.y)<5.9*scale*(p.size+size)))continue;
    visible.push({x,y,size,small:false,seed:i+20000});
    count++;
  }
  function darkness(){
    const pixels=g.getImageData(0,0,680,390).data;
    let sum=0;
    for(let i=1;i<pixels.length;i+=4)sum+=250-pixels[i];
    return sum/(250-49);
  }
  const before=stats?darkness():0;
  const weight=scale**-.36;
  g.lineCap='round';g.lineJoin='round';
  for(const t of visible.sort((a,b)=>a.y-b.y)){
    const variety=MM.rng(t.seed*97);
    if(mixed&&!t.extra&&noise.noise(t.x/41+6,t.y/41)+.45*noise.noise(t.x/22,t.y/22+3)<-.27)variety();
    const r=MM.rng(t.seed), pine=mixed
      ? !t.small && variety()<.095+.18*noise.noise(t.x/63,t.y/63+5)
      : variant===2&&r()<.32&&!t.small;
    g.save();g.translate(t.x,t.y);g.scale(t.size*scale,t.size*scale);
    g.strokeStyle=ink;g.fillStyle=ink;
    function line(x,y,u,v,w=.8){
      g.lineWidth=w*weight;g.beginPath();g.moveTo(x,y);g.lineTo(u,v);g.stroke();
    }
    if(mixed && t.small){
      // Low scrub along the margins.
      for(let j=0;j<3;j++){
        g.beginPath();g.lineWidth=1.35;
        g.arc((j-1)*3,1-r()*3,1.5+r()*1.7,2.7,6.6);g.stroke();
      }
      line(-3,3,5,3.3,1);
      g.restore();
      continue;
    }
    if(variant>0){
      for(let j=0;j<2;j++)line(-1+r(),6+j*1.35,(3+r()*4-j)*scale,6.1+j*1.35,.42+r()*.33);
      line(0,6,.45,-2,1.05*Math.sqrt(scale));line(0,5,-2,2,.75);
    }
    if(pine){
      if(mixed)g.scale(.78+.18*r(),.92+.25*r());
      line(0,-8,0,5,1.1);
      for(let i=0;i<8;i++)for(const s of [-1,1]){
        const y=-7+i*1.35;
        line(0,y,s*(.7+i*.56)*(.7+.5*r()),y+1.6+r(),(mixed?.67:.85)+r()*.55);
      }
    } else {
      g.translate(0,variant?-1.8:0);
      g.rotate((r()-.5)*.54);
      if(mixed)g.scale(.86+.38*r(),.78+.38*r());
      const n=mixed?4+Math.floor(5*r()):5+Math.floor(3*r()), phase=r()*6.28, R=variant===0?4.6:5.25;
      const pts=[];
      for(let i=0;i<n;i++){
        const a=i*2*Math.PI/n+phase,d=R*(mixed?.61+.36*r():.65+.24*r());
        pts.push([d*Math.cos(a),d*Math.sin(a)*.87]);
      }
      g.beginPath();g.moveTo(...pts[0]);
      for(let i=0;i<n;i++){
        const a=(i+.5)*2*Math.PI/n+phase,d=R*(1.34+.42*r());
        g.quadraticCurveTo(d*Math.cos(a),d*Math.sin(a)*.91,...pts[(i+1)%n]);
      }
      g.fillStyle=paper;g.fill();g.lineWidth=variant===0?.81:1.04*weight;g.stroke();
      g.fillStyle=ink;
      if(variant===0){
        for(let i=0;i<3;i++){
          const a=r()*6.28;
          g.beginPath();g.arc(2*Math.cos(a),2*Math.sin(a),1+r(),a,a+1.7);g.stroke();
        }
      } else {
        for(let i=0;i<7;i++){
          const a=-.55+i*.45,d=3.45+r()*.8;
          const x=d*Math.cos(a),y=d*Math.sin(a)*.84;
          line(x,y,x-1.4,y-1.5*r(),variant===2?1.55:mixed?.76+.48*variety():.93);
        }
        for(let i=0;i<3;i++)line(r()*4-3,r()*3-3,r()*3-1,r()*2-1,.62);
      }
    }
    g.restore();
  }
  if(stats)Object.assign(stats,{count,ink:darkness()-before});
  if(showGrid)for(const {x,y} of forest){
    g.beginPath();for(const p of MM.Hex.corners(x,y,39))g.lineTo(...p);
    g.closePath();g.lineWidth=1;g.strokeStyle='#a3442e99';g.stroke();
  }
  return forest.length;
}
if(typeof module!=='undefined')module.exports=woodland;
