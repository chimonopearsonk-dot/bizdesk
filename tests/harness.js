const {JSDOM}=require('jsdom');const fs=require('fs');const Server=require('./mock');
const P=__dirname+'/../js/';const src=['sync.js','auth.js','app.js'].map(f=>fs.readFileSync(P+f,'utf8'));
const css='';
function device(server,name){
 const dev={online:true,name};
 const html=`<!doctype html><body><div id="app"></div><div id="modal" hidden></div><div id="dls"></div></body>`;
 const dom=new JSDOM(html,{runScripts:'dangerously',url:'https://shop.test/',pretendToBeVisual:true});
 const w=dom.window;dev.w=w;dev.errs=[];
 w.addEventListener('error',e=>dev.errs.push(e.message));
 Object.defineProperty(w.navigator,'onLine',{get:()=>dev.online});
 w.BIZDESK_CONFIG={SUPABASE_URL:'http://mock',SUPABASE_ANON_KEY:'k'};
 w.supabase={createClient:(u,k,o)=>server.client(o)};
 // run the three files as one script so their top-level let/const are shared, as in the browser
 const sc=w.document.createElement('script');sc.textContent=src.join('\n');w.document.body.appendChild(sc);
 dev.ev=s=>w.eval(s);return dev}
module.exports={device,Server};
