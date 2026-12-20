/* In-memory stand-in for Supabase: same API surface the app uses, same permission rules as schema.sql */
let N=0;const uid=()=>'00000000-0000-4000-8000-'+String(++N).padStart(12,'0');
const RD={owner:'*',manager:'*',cashier:['config','products','parties','sales','stock_movements','cashups']};
const W={cashier:['sales','stock_movements','parties','cashups','audit_log'],manager:'*',owner:'*'};
const BR=['sales','stock_movements','cashups'];
module.exports=function Server(){
 const S={T:{},users:{},members:{},biz:{},seq:0,t0:Date.now(),down:false,calls:0};
 const tab=n=>S.T[n]||(S.T[n]=new Map());
 S.client=(opts={})=>{
  const c={session:null,persist:opts.auth?.persistSession!==false};
  const net=()=>{if(S.down)return{message:'TypeError: Failed to fetch'}};
  const me=()=>c.session&&S.members[c.session.user.id];
  const auth={
   async getSession(){return{data:{session:c.session}}},
   async signUp({email,password}){if(S.down)return{error:net()};if(Object.values(S.users).some(u=>u.email==email))return{data:{user:{identities:[]}},error:null};const u={id:uid(),email,password,created:Date.now()};S.users[u.id]=u;const session={user:{id:u.id,email}};if(c.persist)c.session=session;return{data:{user:{id:u.id,email,identities:[1]},session:c.persist?session:null},error:null}},
   async signInWithPassword({email,password}){if(S.down)return{error:net()};const u=Object.values(S.users).find(x=>x.email==email&&x.password==password);if(!u)return{error:{message:'Invalid login credentials'}};c.session={user:{id:u.id,email}};return{data:{user:c.session.user,session:c.session},error:null}},
   async signOut(){c.session=null;return{}},onAuthStateChange(){return{data:{subscription:{}}}},async updateUser(){return{error:null}}};
  const rpc=async(fn,a)=>{if(S.down)return{error:net()};const m=me();
   if(fn=='create_business'){if(!c.session)return{error:{code:'P0001',message:'Not signed in'}};if(m)return{error:{code:'P0001',message:'already'}};const id=uid();S.biz[id]={name:a.p_name};S.members[c.session.user.id]={user_id:c.session.user.id,business_id:id,role:'owner',name:a.p_owner,email:c.session.user.email,active:true,branch_id:null};return{data:id,error:null}}
   if(fn=='add_member'){if(!m||m.role!='owner')return{error:{code:'P0001',message:'Only the owner can add staff'}};S.members[a.p_user]={user_id:a.p_user,business_id:m.business_id,role:a.p_role,name:a.p_name,email:S.users[a.p_user].email,active:true,branch_id:a.p_branch};return{data:null,error:null}}
   if(fn=='set_approval_pin'){m.pin=a.p_pin;return{data:null,error:null}}
   if(fn=='check_approval'){const ap=Object.values(S.members).find(x=>x.business_id==m.business_id&&x.pin==a.p_pin);return{data:ap?ap.name:null,error:null}}
   return{error:{message:'unknown rpc'}}};
  const from=table=>{
   const q={f:[],ord:null,lim:1e9,mode:'select',rows:null,opts:null,single:false,upd:null};
   const run=async()=>{S.calls++;if(S.down)return{error:net()};const m=me();if(!m||!m.active)return{data:[],error:null};
    if(table=='members'){let rows=Object.values(S.members).filter(x=>x.user_id==m.user_id||(x.business_id==m.business_id&&m.role!='cashier'));q.f.forEach(([k,o,v])=>{rows=rows.filter(r=>r[k]==v)});
     if(q.mode=='update'){if(m.role!='owner')return{data:null,error:{code:'42501',message:'denied'}};rows.forEach(r=>Object.assign(r,q.upd));return{data:null,error:null}}
     return{data:q.single?(rows[0]||null):rows.map(r=>({...r,pin:undefined})),error:null}}
    const t=tab(table),role=m.role,admin=role!='cashier';
    if(q.mode=='upsert'){const ig=q.opts&&q.opts.ignoreDuplicates;
     const can=W[role]=='*'||W[role].includes(table);if(!can)return{error:{code:'42501',message:'new row violates row-level security policy for table "'+table+'"'}};
     for(const r of q.rows){if(role=='cashier'&&BR.includes(table)&&r.branch_id!=m.branch_id)return{error:{code:'42501',message:'new row violates row-level security policy for table "'+table+'"'}}
      const key=m.business_id+'|'+r.id,ex=t.get(key);
      if(ex){if(ig)continue;if(role=='cashier')return{error:{code:'42501',message:'denied update'}};Object.assign(ex,{branch_id:r.branch_id,data:JSON.parse(JSON.stringify(r.data)),deleted:r.deleted,seq:++S.seq,updated_at:new Date(S.t0+S.seq*1000).toISOString()})}
      else t.set(key,{id:r.id,business_id:m.business_id,branch_id:r.branch_id,data:JSON.parse(JSON.stringify(r.data)),deleted:r.deleted,seq:++S.seq,updated_at:new Date(S.t0+S.seq*1000).toISOString()})}
     return{error:null}}
    const rd=RD[role];if(rd!='*'&&!rd.includes(table))return{data:[],error:null};
    let rows=[...t.values()].filter(r=>r.business_id==m.business_id);
    if(role=='cashier'&&BR.includes(table))rows=rows.filter(r=>r.branch_id==m.branch_id);
    q.f.forEach(([k,o,v])=>{rows=rows.filter(r=>o=='gte'?Date.parse(r[k])>=Date.parse(v):o=='gt'?r[k]>v:r[k]==v)});
    if(q.ord)rows.sort((a,b)=>a[q.ord]-b[q.ord]);rows=rows.slice(0,q.lim);
    return{data:JSON.parse(JSON.stringify(rows)),error:null}};
   const b={select(){return b},eq(k,v){q.f.push([k,'eq',v]);return b},gte(k,v){q.f.push([k,'gte',v]);return b},gt(k,v){q.f.push([k,'gt',v]);return b},order(k){q.ord=k;return b},limit(n){q.lim=n;return b},
    maybeSingle(){q.single=true;return b},update(o){q.mode='update';q.upd=o;return b},upsert(rows,opts){q.mode='upsert';q.rows=rows;q.opts=opts;return b},then(a,r){return run().then(a,r)}};return b};
  return{auth,from,rpc};};
 return S;};
