const {device,Server}=require('./harness');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
let pass=0,fail=0;const ck=(n,c,x='')=>{if(c){pass++;console.log('  ok  ',n)}else{fail++;console.log('  FAIL',n,x)}};
(async()=>{
 const srv=Server();
 const A=device(srv,'A');await sleep(50);
 ck('A boots to sign-in',A.ev("AS")=='signin',A.ev("AS"));
 A.ev("AS='signup';render()");A.ev("$('#a_biz').value='Acme Hardware';$('#a_own').value='Olive';$('#ae').value='o@a.test';$('#ap').value='secret1'");
 await A.ev("doSignup()");
 ck('owner signed up and entered',A.ev("user&&user.role")=='owner'&&A.ev("AS")=='ok',A.ev("AS"));
 ck('business name set',A.ev("S.set.name")=='Acme Hardware');
 // set up data on A
 A.ev(`S.br.push({id:'b2',name:'Town'});S.p.push({id:'p1',name:'Cement',cat:'General',unit:'bag',cost:100,price:150,min:5,st:{}});
  mv('p1','b1',50,'Opening stock','');mv('p1','b2',20,'Opening stock','');S.ex.unshift({id:'e1',d:Date.now(),b:'b1',cat:'Rent',note:'',amt:500});save()`);
 await A.ev("syncNow()");
 ck('A pushed products',srv.T.products&&srv.T.products.size==1);
 ck('A pushed 2 stock movements',srv.T.stock_movements.size==2);
 ck('A pushed config (branches)',[...srv.T.config.values()].some(r=>r.id=='br'&&r.data.length==2));
 ck('product stored without derived stock',![...srv.T.products.values()][0].data.st);
 ck('nothing left pending',A.ev("dirty().length")==0,A.ev("dirty().length"));
 // staff
 const r=await A.ev("addStaff('c@a.test','pw123456','Cathy','cashier','b1')");
 ck('cashier account created',r==''&&Object.values(srv.members).some(m=>m.role=='cashier'),r);
 // cashier on device B
 const B=device(srv,'B');await sleep(50);
 B.ev("AS='signin';render()");B.ev("$('#ae').value='c@a.test';$('#ap').value='pw123456'");await B.ev("doLogin()");await B.ev("syncNow()");
 ck('cashier signed in & redirected to POS',B.ev("user.role")=='cashier'&&B.w.location.hash=='#pos');
 ck('cashier pulled products',B.ev("S.p.length")==1);
 ck('cashier stock for own branch correct',B.ev("S.p[0].st.b1")==50,B.ev("JSON.stringify(S.p[0].st)"));
 ck('cashier did not receive other branch stock',B.ev("S.p[0].st.b2")===undefined);
 ck('cashier has no expenses',B.ev("S.ex.length")==0);
 ck('cashier pushes nothing for config/products',B.ev("dirty().length")==0,B.ev("JSON.stringify(dirty().map(d=>d.c))"));
 // offline sale on B
 B.online=false;srv.down=true;
 B.ev("PS.pm='Cash';cart=[];addCart('p1','b1');addCart('p1','b1');PS.cu='Mr Phiri'");
 await B.ev("posDone('b1')");
 ck('offline sale recorded locally',B.ev("S.s.length")==1&&B.ev("S.p[0].st.b1")==48,B.ev("S.p[0].st.b1"));
 await B.ev("syncNow()");B.ev("pendingNow()");
 ck('sale waits while offline',B.ev("SY.pending")>=3,B.ev("SY.pending"));
 ck('badge says offline',B.ev("badgeHTML()").includes('Offline'));
 // meanwhile owner sells 3 at b1 on A
 A.ev("makeSale([{p:'p1',q:3,pr:150}],{cu:'Walk-in',pm:'Cash',b:'b1',by:'Olive',tend:''});save()");
 srv.down=false;B.online=true;
 await B.ev("syncNow()");
 ck('offline sale reached the server',srv.T.sales.size==1);
 ck('receipt numbers carry a device code',/^S-[A-Z0-9]{3}-0001$/.test(B.ev("S.s[0].no")),B.ev("S.s[0].no"));
 await A.ev("syncNow()");await A.ev("syncNow()");await B.ev("syncNow()");
 const stA=A.ev("S.p[0].st.b1"),stB=B.ev("S.p[0].st.b1");
 ck('both devices agree on stock = 50-2-3',stA==45&&stB==45,stA+' / '+stB);
 ck('owner sees cashier sale',A.ev("S.s.length")==2,A.ev("S.s.length"));
 ck('new customer from POS reached owner',A.ev("S.dir.c.some(c=>c.name=='Mr Phiri')"));
 // second owner device, conflict + delete
 const A2=device(srv,'A2');await sleep(50);
 A2.ev("AS='signin';render()");A2.ev("$('#ae').value='o@a.test';$('#ap').value='secret1'");await A2.ev("doLogin()");await A2.ev("syncNow()");
 ck('second owner device has everything',A2.ev("S.p.length")==1&&A2.ev("S.s.length")==2&&A2.ev("S.ex.length")==1&&A2.ev("S.p[0].st.b1")==45,A2.ev("S.s.length+'/'+S.ex.length"));
 A.online=false;A2.online=false;
 A.ev("S.p[0].price=100;save()");A2.ev("S.p[0].price=200;save()");
 A.online=true;await A.ev("syncNow()");
 await A2.ev("syncNow()");     // pulls A's edit (skipped: A2 has its own unsent edit) then pushes its own
 A2.online=true;await A2.ev("syncNow()");await A.ev("syncNow()");
 ck('conflict resolves to the same value everywhere (last sender wins)',A.ev("S.p[0].price")==200&&A2.ev("S.p[0].price")==200,A.ev("S.p[0].price")+'/'+A2.ev("S.p[0].price"));
 A.ev("S.ex=S.ex.filter(x=>x.id!='e1');save()");await A.ev("syncNow()");await A2.ev("syncNow()");
 ck('deleted expense disappears on other device',A2.ev("S.ex.length")==0,A2.ev("S.ex.length"));
 // approval
 ck('manager PIN approval works through the server',(await B.ev("approve('0000')"))==null);
 await A.ev("sb.rpc('set_approval_pin',{p_pin:'7777'})");
 ck('approval returns approver name',(await B.ev("approve('7777')"))=='Olive');
 // staff off
 // import of an old single-device backup
 A.ev(`window._rs={set:{name:'Old Shop',type:'Hardware',logo:'',cur:'MK',cap:0},br:[{id:'b1',name:'Main Branch'},{id:'b2',name:'Town'}],cat:['Tools'],bud:{Rent:5},
   p:[{id:'q1',name:'Hammer',cat:'Tools',unit:'pc',cost:10,price:20,min:2,st:{b1:7,b2:3}}],s:[],pu:[],ex:[],q:[],rt:[],mv:[],cl:[],cx:[],au:[{d:1,u:'x',a:'a',t:''}],dir:{c:[],s:[]},u:[{id:'old'}],n:5}`);
 A.ev("doRestore()");await A.ev("syncNow()");await A2.ev("syncNow()");await A2.ev("syncNow()");
 ck('imported products reached the other device with correct stock',A2.ev("S.p.some(p=>p.id=='q1'&&p.st.b1==7&&p.st.b2==3)"),A2.ev("JSON.stringify(S.p.map(p=>[p.id,p.st]))"));
 ck('no JS errors on any device',[A,B,A2].every(d=>d.errs.length==0),JSON.stringify([A.errs,B.errs,A2.errs]));
 console.log(`\n${pass} passed, ${fail} failed`);process.exit(fail?1:0)
})().catch(e=>{console.error('CRASH',e);process.exit(2)});
