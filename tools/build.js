const fs=require('fs'),path=require('path');
const R=(p)=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
let t=R('src/template.html');
const rep={PLATFORM:R('src/platform.js'),VEXFLOW:R('vendor/vexflow-bravura.js').replace(/\/\/# sourceMappingURL=.*$/m,''),GEN:R('src/gen.js'),RENDER:R('src/render.js'),AUDIO:R('src/audio.js'),STATS:R('src/stats.js'),RSAMPLES:R('src/rhythm_samples.js'),RCORE:R('src/rhythm_core.js'),RAUDIO:R('src/rhythm_audio.js'),RAPP:R('src/rhythm_app.js'),BSAMPLES:R('src/band_samples.js'),BCORE:R('src/band_core.js'),BAUDIO:R('src/band_audio.js'),BAPP:R('src/band_app.js'),IREAL:R('src/ireal.js'),PAGER:R('src/pager.js'),LIBAPP:R('src/library_app.js'),FOLK:R('src/folk_tunes.js'),MXL:R('src/mxl.js'),ABC:R('src/abc.js'),PLAYCORE:R('src/play_core.js'),PERFAPP:R('src/perform_app.js'),TRANSAPP:R('src/trans_app.js'),PITCHAPP:R('src/pitch_app.js'),APP:R('src/app.js')};
for(const k in rep){ if(rep[k].includes('</script')) throw new Error(k+' contains </script'); t=t.replace('/*@@'+k+'@@*/',()=>rep[k]); }
const out=path.join(__dirname,'..','desktop','lib','index.html'); fs.writeFileSync(out,t);
console.log('ok',(t.length/1024|0)+'KB');
