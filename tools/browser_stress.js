const puppeteer=require(process.env.PPT);
(async()=>{
  const b=await puppeteer.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:'new'});
  const p=await b.newPage();
  const errs=[]; p.on('pageerror',e=>errs.push('PAGEERR '+e.message)); p.on('console',m=>{if(m.type()==='error'||m.type()==='warning')errs.push(m.type()+': '+m.text().slice(0,200))});
  await p.setViewport({width:+(process.argv[2]||1300),height:900});
  await p.goto('file:///G:/BangDream/SightReading/desktop/lib/index.html');
  await p.evaluate(()=>window.__sr.show('practice'));
  const res=await p.evaluate((N)=>{
    const G=SRGen, out={runs:0,renderErr:[],overflowX:0,overlapHeads:0,maxOverlap:[],warn:{}};
    const rnd=a=>a[Math.floor(Math.random()*a.length)];
    const R=G.RHYTHMS.map(r=>r.id), RS=G.RESTS.map(r=>r.id);
    const el=document.getElementById('score');
    for(let i=0;i<N;i++){
      const rh={}; for(let k=0;k<1+Math.random()*5;k++) rh[rnd(R)]=1;
      const rs={}; if(Math.random()<.7) for(let k=0;k<3;k++) rs[rnd(RS)]=1;
      const s=Object.assign({},window.__sr.S,{instrument:rnd(Object.keys(G.INSTRUMENTS)),rhythms:rh,rests:rs,difficulty:rnd(['easy','medium','hard']),
        timeSigs:[rnd(G.TIME_SIGS)],keySigs:[rnd(Object.keys(G.KEYS))],measures:4+Math.floor(Math.random()*14),maxLeap:2+Math.floor(Math.random()*7),
        chordFreq:[0,0.25,0.7][i%3],chordSize:2+(i%3),chordTypes:['seventh','secdom','borrow','dim7','sus','add','power'].filter(()=>Math.random()<.5),accidentals:Math.random()<.5,dynamics:Math.random()<.5,tieFreq:Math.random()<.5?-1:0.35, ranges:{}});
      const sc=G.generate(s); if(sc.error) continue;
      sc.warnings.forEach(w=>out.warn[w]=(out.warn[w]||0)+1);
      let v;
      try{ v=SRRender.render(el,sc,{zoom:[0.6,1,2.5][i%3],ink:'#ddd',chordSymbols:i%2===0}); }catch(e){ out.renderErr.push(e.message+' | '+sc.meter.id+' '+sc.key.id+' '+JSON.stringify(rh)); continue; }
      out.runs++;
      const svg=el.querySelector('svg'); const vb=svg.viewBox.baseVal; const bb=svg.getBBox();
      if(bb.x+bb.width>vb.width+2||bb.x<-2) { out.overflowX++; }
      if(bb.y<-2||bb.y+bb.height>vb.height+2) out.overflowY=(out.overflowY||0)+1;
      // 同一声部相邻音符的符头重叠检测
      sc.voices.forEach((vo)=>{
        const ns=[]; vo.events.forEach(e=>{ if(e.kind==='tuplet') ns.push(...e.children); else ns.push(e); });
        for(let j=0;j+1<ns.length;j++){
          const a=ns[j]._vf,b2=ns[j+1]._vf; if(!a||!b2) continue;
          if(ns[j]._line!==ns[j+1]._line) continue;
          const d=b2.getAbsoluteX()-a.getAbsoluteX();
          if(d<9){ out.overlapHeads++; if(out.maxOverlap.length<5) out.maxOverlap.push([d.toFixed(1),sc.meter.id,ns[j].vex,ns[j+1].vex]); }
        }
      });
    }
    return out;
  }, +(process.argv[3]||300));
  console.log(JSON.stringify(res,null,1)); console.log(errs.slice(0,10).join('\n')||'no console errors');
  await b.close();
})();
