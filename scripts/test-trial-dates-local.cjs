// No real DB connector, mail, filesystem database or calendar. All fixtures are synthetic.
const {PGlite}=require('@electric-sql/pglite')
const assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const migration=fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261228113000_trial_dates_from_reservations.sql'),'utf8')
const decision=fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261228120000_trial_manual_outcome.sql'),'utf8')
const id=i=>'00000000-0000-4000-8000-'+String(i).padStart(12,'0')
const [A,B,x,y,z]=[1,2,3,4,5].map(id)
const day=i=>new Date(Date.now()+9*3600000+i*86400000).toISOString().slice(0,10)
const time=(i,hour=17)=>day(i)+'T'+hour+':00:00Z'
async function main(){
 const db=new PGlite()
 try{
  await db.exec(`create role anon; create role authenticated; create role service_role;
   create table public.stores (id uuid primary key,calendar_id text);
   create table public.users (id uuid primary key,store_id uuid,full_name text,role text default 'CLIENT',
     customer_stage text default 'trial', trial_state text, trial_applied_on date, plan text default '未契約',
     registration_source text, trial_attended_on date);
   create table public.marketing_trial_receipts (receipt text primary key,user_id uuid unique,store_id uuid,applied_on date,
     outcome text, decided_on date, source text, applicant text, linked_at timestamptz, check ((outcome is null)=(decided_on is null)));
   create table public.membership_history (user_id uuid,store_id uuid,start_date date,plan text,created_at timestamptz);
   create table public.reservations(id uuid primary key,calendar_id text,client_id uuid,title text,start_time timestamptz);
   insert into public.stores values ('${A}','A'),('${B}','B');
   insert into public.users(id,store_id,full_name) values ('${x}','${A}','同姓同名'),('${y}','${A}','同姓同名'),('${z}','${B}','同姓同名');
   update public.users set registration_source='trial_web' where id='${x}';
   insert into public.users(id,store_id,full_name,customer_stage) values ('${id(6)}','${A}','通常会員','member');
   insert into public.marketing_trial_receipts values ('M-001','${x}','${A}',current_date,null,null,'maps');
   `)
  await db.exec(migration)
  await db.exec(decision)
  await db.exec(fs.readFileSync(path.join(__dirname,'../supabase/migrations/20261229010500_verified_trial_time.sql'),'utf8'))
  const scalar=async(q,p=[])=>Object.values((await db.query(q,p)).rows[0])[0]
  const info=(person=x,store=A)=>scalar('select public.trial_dates_for_store($1,$2)->0',[store,person])
  const listing=()=>scalar('select public.trial_dates_for_store($1)',[A])
  const roster=(store=A)=>scalar('select public.trial_member_roster($1)',[store])
  const decide=(user,outcome,previous=null,store=A)=>scalar('select public.marketing_trial_decide($1,$2,$3,$4)',[user,store,outcome,previous])
  const set=(value,user=x,store=A)=>scalar('select public.set_manual_trial_date($1,$2,$3)',[store,user,value])
  async function add(n,person,receipt,t,calendar='A',title='体験'){
   await db.query('insert into public.reservations (id,trial_user_id,public_trial_receipt,start_time,calendar_id,title) values ($1,$2,$3,$4,$5,$6)',[id(n),person,receipt,t,calendar,title])
  }
  assert.equal((await listing()).length,2)
  assert.ok((await listing()).every(item=>item.trialDate===null && !('source' in item)))
  assert.equal((await info()).source,'maps')
  assert.equal((await info(y)).source,null)
  assert.equal(await set(day(1),x,B),false)
  assert.equal(await set(day(1)),true)
  await add(11,null,null,time(0),'A','体験 - 同姓同名')
  await add(12,null,'M-001',time(1),'B')
  await add(13,null,'M-001',time(1),'A','体験申込（日時調整中）')
  assert.equal((await info()).booked,false)
  assert.equal((await info()).trialDate,day(1))
  assert.equal((await info()).trialTime,null)
  assert.equal((await info()).reservationId,null)
  await db.query("update users set trial_manual_time='10:45' where id=$1",[x])
  assert.equal((await roster()).trials.find(t=>t.memberId===x).trialTime,'10:45')
  assert.equal((await info()).booked,false)
  assert.equal(await set(day(2)),true)
  assert.equal((await info()).trialTime,null)
  await db.query("update users set trial_manual_time='10:00' where id=$1",[x])
  await add(14,x,'M-001',time(2))
  assert.equal((await info()).trialDate,day(3))
  assert.equal((await info()).trialTime,'02:00')
  assert.equal((await info()).reservationId,id(14))
  assert.equal(await scalar('select trial_manual_time from users where id=$1',[x]),null)
  assert.deepEqual((await roster()).trials,await listing())
  assert.equal((await info()).booked,true)
  assert.equal((await info(y)).booked,false)
  assert.equal(await set(day(0)),false)
  await db.query('update reservations set start_time=$1 where id=$2',[time(3).replace(':00:00Z',':30:00Z'),id(14)])
  assert.equal((await info()).trialDate,day(4))
  assert.equal((await roster()).trials[0].trialTime,'02:30')
  assert.equal((await info()).trialTime,'02:30')
  await add(15,x,null,time(3,18))
  assert.equal((await listing()).length,2)
  await db.query('delete from reservations where id=$1',[id(14)])
  assert.equal((await info()).booked,true)
  assert.equal((await info()).trialTime,'03:00')
  assert.equal((await info()).reservationId,id(15))
  await db.query('delete from reservations where id=$1',[id(15)])
  assert.equal((await info()).trialDate,null)
  assert.equal((await info()).trialTime,null)
  assert.equal((await info()).reservationId,null)
  assert.ok((await listing()).every(item=>item.trialDate===null))
  assert.equal(await set(day(-1)),true)
  assert.deepEqual((await listing()).map(item=>item.memberId),[x,y])
  assert.equal((await info()).trialDate,day(-1))
  assert.equal(await set(day(0)),true)
  assert.equal((await listing()).length,2)
  await add(16,null,'M-001',time(-3))
  assert.equal((await info()).trialDate,day(-2))
  assert.deepEqual((await listing()).map(item=>item.trialDate),[day(-2),null])
  await add(17,null,'M-001',time(0))
  assert.equal((await info()).trialDate,day(1))
  await add(18,null,'M-002',time(2))
  assert.equal(await set(day(1),y),true)
  await db.query("insert into marketing_trial_receipts(receipt,user_id,store_id,applied_on) values ('M-002',$1,$2,current_date)",[y,A])
  assert.equal((await info(y)).trialDate,day(3))
  assert.equal(await set(null,y),false)
  await db.query('delete from reservations where id=$1',[id(18)])
  assert.equal((await info(y)).trialDate,null)
  await assert.rejects(decide(x,'enrolled',null,B))
  await assert.rejects(decide(id(6),'enrolled'),/profile unavailable/)
  await assert.rejects(decide(x,'invalid'),/invalid outcome/)
  let previous=null
  for (const result of ['considering','declined','enrolled']) {
   assert.equal(await decide(x,result,previous),true)
   assert.deepEqual((await listing()).map(item=>item.memberId),[y])
   assert.equal((await info()).outcome,result)
   previous=result
  }
  assert.equal(await scalar('select trial_state from users where id=$1',[x]),'attended')
  assert.deepEqual((await roster()).enrolled,[x])
  assert.deepEqual((await roster(B)).enrolled,[])

  // A manual intake remains editable after completion. Linking its receipt later
  // preserves the original decision date, and subsequent changes use the receipt.
  const manual=id(7)
  await db.query('insert into users(id,store_id,full_name,plan) values ($1,$2,$3,null)',[manual,A,'手入力'])
  assert.equal(await set(day(-3),manual),true)
  assert.deepEqual((await listing()).map(item=>item.memberId),[manual,y])
  previous=null
  for (const result of ['considering','enrolled','declined']) {
   assert.equal(await decide(manual,result,previous),true)
   assert.deepEqual((await listing()).map(item=>item.memberId),[y])
   assert.equal((await info(manual)).outcome,result)
   assert.deepEqual((await roster()).enrolled,result==='enrolled'?[x,manual]:[x])
   assert.equal(await scalar('select trial_manual_decided_on::text from users where id=$1',[manual]),day(0))
   previous=result
  }
  await assert.rejects(decide(manual,'enrolled',null),/decision changed/)
  await db.query('update users set trial_manual_decided_on=$1 where id=$2',[day(-3),manual])
  await db.query("insert into marketing_trial_receipts(receipt,store_id,applied_on,source) values ('M-003',$1,$2,'ads')",[A,day(-4)])
  await db.query("update marketing_trial_receipts set user_id=$1 where receipt='M-003'",[manual])
  assert.equal((await info(manual)).source,'ads')
  assert.equal((await info(manual)).outcome,'declined')
  assert.equal(await scalar("select decided_on::text from marketing_trial_receipts where receipt='M-003'"),day(-3))
  assert.equal(await decide(manual,'enrolled','declined'),true)
  assert.equal((await info(manual)).outcome,'enrolled')
  assert.deepEqual((await roster()).enrolled,[x,manual])
  assert.equal(await scalar("select has_function_privilege('authenticated','public.trial_member_roster(uuid)','execute')"),false)
  assert.deepEqual((await listing()).map(item=>item.memberId),[y])
  assert.equal(await scalar("select has_function_privilege('anon','public.trial_dates_for_store(uuid,uuid)','execute')"),false)
  assert.equal(await scalar("select has_function_privilege('authenticated','public.set_manual_trial_date(uuid,uuid,date)','execute')"),false)
  assert.equal(await scalar("select has_function_privilege('authenticated','public.marketing_trial_decide(uuid,uuid,text,text)','execute')"),false)
  console.log('local SQL passed: manual, same-name, store isolation, temporary, JST, create, reschedule, split, cancel, past, after-link, conflicts, outcomes, permissions')
 }finally{await db.close()}
}
main().catch(e=>{ console.error(e.message,e.position,e.stack.split('\n').filter(l=>l.includes('test-trial-dates')).slice(0,2));process.exitCode=1 })
