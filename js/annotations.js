/* Map-space annotations. Points are offsets in a flat array so shifting a sheet
   only translates the anchor. Pictures are small RGBA stamps for synchronous export. */
(function () {
  const M = window.MM;
  const shapes = {hex:'⬡', circle:'○', square:'□', triangle:'△', diamond:'◇', rectangle:'▭', star:'☆', none:'∅'};
  const contents = {text:'T', star:'★', cross:'✚', flag:'⚑', arrow:'➜', anchor:'⚓︎', image:'▧', empty:'∅'};
  const palettes = {
    watercolour: ['#34291f','#9e3829','#305c78','#586237','#b28a38'],
    imperial: ['#231e18','#943531','#304b60','#4f5941','#916432'],
    staff: ['#211f1a','#ad3026','#195286','#466646','#a57425'],
    operational: ['#15191c','#b92025','#174d82','#42633f','#be8325']
  };
  function palette(d) { return palettes[d.style.look] || palettes.watercolour; }
  function radius(d,m) { return d.hexSize * (m.size ?? 24 * (m.scale ?? 1)) / 100; }
  function path(d,m,r) {
    const p = new Path2D();
    if (m.points) {
      for (let i=0;i<m.points.length;i+=2) p.lineTo(m.points[i],m.points[i+1]);
      if (m.mode==='area') p.closePath();
      return p;
    }
    switch (m.shape) {
      case 'circle': p.arc(0,0,r,0,Math.PI*2); break;
      case 'rectangle': p.rect(-1.5*r,-.68*r,3*r,1.36*r); break;
      case 'square': p.rect(-.84*r,-.84*r,1.68*r,1.68*r); break;
      case 'none': p.rect(-r,-r,2*r,2*r); break;
      case 'star': case 'triangle': case 'diamond': {
        const n = m.shape==='star'?10:m.shape==='triangle'?3:4;
        for(let i=0;i<n;i++) {
          const a=i*2*Math.PI/n, h=n===10 && i%2 ? r*.5 : r;
          p.lineTo(h*Math.sin(a),-h*Math.cos(a));
        }
        break;
      }
      default: for(const pt of M.Hex.corners(0,0,r,d.orient)) p.lineTo(...pt);
    }
    p.closePath(); return p;
  }
  const stamps = new WeakMap();
  function picture(m) {
    if (stamps.has(m)) return stamps.get(m);
    const c=document.createElement('canvas'); c.width=c.height=128;
    const g=c.getContext('2d'), data=g.createImageData(128,128);
    const raw=atob(m.bitmap);
    for(let i=0;i<data.data.length;i++) data.data[i]=raw.charCodeAt(i);
    g.putImageData(data,0,0); stamps.set(m,c); return c;
  }
  async function importPicture(file) {
    if (!['image/svg+xml','image/png'].includes(file.type)) throw Error('Choose a PNG or SVG.');
    const img=new Image(), url=URL.createObjectURL(file);
    try {
      img.src=url; await img.decode();
      const c=document.createElement('canvas'); c.width=c.height=128;
      const g=c.getContext('2d'), k=128/Math.max(img.width,img.height);
      g.translate(64,64); g.scale(k,k); g.drawImage(img,-img.width/2,-img.height/2);
      let raw='';
      for(const b of g.getImageData(0,0,128,128).data) raw+=String.fromCharCode(b);
      return btoa(raw);
    } finally { URL.revokeObjectURL(url); }
  }
  function draw(g,d,m) {
    const s=d.style, engraved=s.look==='imperial', u=d.hexSize, r=radius(d,m);
    const ink=m.customInk || palette(d)[m.ink??0], edge=m.edge || ink;
    const line=m.mode==='line', area=m.mode==='area', p=path(d,m,r);
    const w=u*(m.weight??(engraved?1:1.55))/100;
    g.save();
    g.translate(m.x,m.y); g.rotate((m.turn||0)*Math.PI/180);
    g.lineJoin='round'; g.strokeStyle=edge; g.lineWidth=w;
    const fill=m.fill || (area?'wash':'paper');
    if (!line && m.shape!=='none' && fill!=='clear') {
      g.save();
      g.fillStyle=m.background || (fill==='paper' ? s.markerFill : ink);
      if (fill==='wash'||fill==='hatch') g.globalAlpha*=.22;
      g.fill(p); g.restore();
      if(fill==='hatch') {
        g.save(); g.clip(p); g.strokeStyle=m.background||ink; g.lineWidth=w*.55;
        const span=area?Math.hypot(d.width,d.height):r*3;
        g.beginPath();
        for(let i=-2*span;i<=2*span;i+=u*.09){g.moveTo(i-span,span);g.lineTo(i+span,-span);}
        g.stroke(); g.restore();
      }
    }
    const border=m.border || (engraved && !m.points?'double':'single');
    if (m.shape!=='none' && border!=='none') {
      if(m.dash) g.setLineDash([u*.15,u*.09]);
      g.stroke(p); g.setLineDash([]);
      if(border==='double' && !m.points && r>5*w) g.stroke(path(d,m,r-2.6*w));
    }
    if(line && m.arrow) {
      const a=m.points, n=a.length;
      g.translate(a[n-2],a[n-1]); g.rotate(Math.atan2(a[n-1]-a[n-3],a[n-2]-a[n-4]));
      const h=Math.max(5*w,.14*u);
      g.fillStyle=edge; g.beginPath(); g.moveTo(0,0); g.lineTo(-h,h*.48); g.lineTo(-h,-h*.48); g.fill();
    }
    if(!m.points && m.inside!=='empty') {
      const size=r*(m.factor??100)/100*(['star','triangle'].includes(m.shape)?.67:1);
      if(m.shape==='triangle') g.translate(0,r*.1);
      if(m.inside==='image' && m.bitmap) g.drawImage(picture(m),-size*.7,-size*.7,size*1.4,size*1.4);
      else {
        const value=!m.inside||m.inside==='text'?m.text:contents[m.inside];
        g.fillStyle=fill==='solid'&&!m.background&&m.shape!=='none'?s.markerFill:ink;
        g.textAlign='center'; g.textBaseline='middle';
        g.font='700 '+size+'px "'+M.Kinds.lookFor(d).labelFont(s)+'", Georgia, serif';
        const width=size*(m.shape==='rectangle'?2.63:1.42);
        const scale=Math.min(1,width/Math.max(.01,g.measureText(value||'').width));
        g.scale(scale,scale); g.fillText(value||'',0,size*.05);
      }
    }
    g.restore();
  }
  function trace(g,d,m) {
    const p=new Path2D(), t=new DOMMatrix().translate(m.x,m.y).rotate(m.turn||0);
    p.addPath(path(d,m,radius(d,m)),t); return p;
  }
  function hit(g,d,m,x,y,tol) {
    const p=trace(g,d,m);
    g.save(); g.resetTransform(); g.lineWidth=2*tol;
    const ok=(m.mode!=='line' && g.isPointInPath(p,x,y))||g.isPointInStroke(p,x,y);
    g.restore(); return ok;
  }
  M.Annotations={draw,trace,hit,shapes,contents,palette,importPicture,stamps};
})();
