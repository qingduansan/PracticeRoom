// 用法: node shot.js <out.png> [js表达式在页面执行] [width] [height]
const puppeteer=require(process.env.PPT||'puppeteer-core');
(async()=>{
  const [out,expr,w,h]=process.argv.slice(2);
  const b=await puppeteer.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:'new',args:['--allow-file-access-from-files']});
  const p=await b.newPage();
  const errs=[]; p.on('pageerror',e=>errs.push('PAGEERR '+e.message)); p.on('console',m=>{if(m.type()==='error'||m.type()==='warning')errs.push(m.type()+': '+m.text())});
  await p.setViewport({width:+(w||1400),height:+(h||900)});
  await p.goto('file:///G:/BangDream/SightReading/desktop/lib/index.html');
  await new Promise(r=>setTimeout(r,500));
  if(expr){ const r=await p.evaluate(expr); if(r!==undefined) console.log('RESULT',typeof r==='string'?r:JSON.stringify(r)); await new Promise(r=>setTimeout(r,400)); }
  await p.screenshot({path:out,fullPage:false,type:out.endsWith('.jpg')?'jpeg':'png'});
  console.log(errs.join('\n')||'no errors');
  await b.close();
})();
