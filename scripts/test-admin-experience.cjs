const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const base = path.resolve(__dirname, '..');
const { runV2 } = require(base + '/cloudfunctions/assignReward/batch-v2');
const { runBatch, batchDocId } = require(base + '/cloudfunctions/assignReward/batch-reward');
const { verifyAdmin } = require(base + '/cloudfunctions/_shared/auth');
const clone = x => structuredClone(x);
function matches(row, where) {
  if (where && where.$and) return where.$and.every(x => matches(row,x));
  if (where && where.$or) return where.$or.some(x => matches(row,x));
  return Object.entries(where || {}).every(([k,v]) => v instanceof RegExp ? v.test(row[k]) : v && v.$in ? v.$in.includes(row[k]) : v && v.$gt !== undefined ? row[k] > v.$gt : v && v.$neq !== undefined ? row[k] !== v.$neq : row[k] === v);
}
function database(seed = {}) {
  const db = { tables: clone(seed), fail: null, tail: Promise.resolve(), command: { in: x => ({ $in:x }), gt: x => ({ $gt:x }), neq: x => ({ $neq:x }), and: x => ({ $and:x }), or: x => ({ $or:x }) }, RegExp: x => { if (typeof x.regexp !== 'string' || !x.regexp) throw new TypeError('regexp must be a string'); return new RegExp(x.regexp,x.options); } };
  function collection(name, tables) {
    const table = () => tables[name] || (tables[name] = {});
    const query = (filter={},offset=0,limit=1000,sort=[]) => ({
      where: w => query(w,offset,limit,sort), skip: n => query(filter,n,limit,sort), limit: n => query(filter,offset,n,sort), field(){return this;}, orderBy: (k,d) => query(filter,offset,limit,[...sort,[k,d]]),
      async count(){return {total:Object.values(table()).filter(x=>matches(x,filter)).length};},
      async get(){let rows=Object.entries(table()).map(([id,x])=>({_id:id,...clone(x)})).filter(x=>matches(x,filter)); rows.sort((a,b)=>{for(const [k,d] of sort){if(a[k]<b[k])return d==='asc'?-1:1;if(a[k]>b[k])return d==='asc'?1:-1;}return 0;});return {data:rows.slice(offset,offset+limit)};},
      doc(id){ return { async get(){ return {data: table()[id] ? {_id:id,...clone(table()[id])} : null}; }, async set({data}){ if(db.fail) db.fail(name,id,data,'set'); table()[id]=clone(data); }, async update({data}){ if(db.fail) db.fail(name,id,data,'update'); if(!table()[id])throw Error('not found');Object.assign(table()[id],clone(data)); } }; }
    }); return query();
  }
  db.collection = n => collection(n,db.tables);
  db.runTransaction = fn => {
    const run = db.tail.then(async()=>{const snapshot=clone(db.tables); const result=await fn({collection:n=>collection(n,snapshot)}); db.tables=snapshot; return result;});
    db.tail=run.catch(()=>{}); return run;
  }; return db;
}
const admin={email:'100000@school.example'};
const event = (ids=['100001'],suffix='test')=>({targetType:'localBatchV2',batchId:'batch_1234567890_'+suffix,studentIds:ids,awardType:'stars',awardValue:3,reason:'测试'});
const users = ids => Object.fromEntries(ids.map(id=>['u'+id,{studentId:id,_openid:'o'+id,stars:0,currentStars:0,badges:[]} ]));
const call=(db,e,action,extra={})=>runV2(db,{batchId:e.batchId,action,...extra},admin);
function load(file, mocks={},globals={}) { const module={exports:{}};const absolute=path.join(base,file);vm.runInNewContext(fs.readFileSync(absolute,'utf8'),{module,exports:module.exports,require:n=>Object.hasOwn(mocks,n)?mocks[n]:require(path.resolve(path.dirname(absolute),n)),console,Date,Promise,Map,Set,process:{env:{SCHOOL_EMAIL_DOMAIN:'school.example'}},setTimeout,clearTimeout,...globals},{filename:absolute});return module.exports; }
function page(file,app,wx,mocks={}) { let p; const state=load('miniprogram/utils/page-state.js',{}, {getApp:()=>app}); const depth=file.includes('subpkg/')?'../../../':'../../';load(file,{[depth+'utils/page-state']:state,...mocks},{getApp:()=>app,wx,Page:x=>p=x,Behavior:x=>x});p.data=clone(p.data);p.setData=function(x,cb){Object.assign(this.data,x);if(cb)cb();};return p; }
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
test('V2 创建和查询不发奖，重复创建保持不可变名单',async()=>{
 const db=database({users:users(['100001'])}),e=event();
 assert.equal((await runV2(db,{...e,action:'create'},admin)).state,'ready');
 await runV2(db,{...e,action:'create'},admin);await call(db,e,'status');
 assert.equal(db.tables.users.u100001.stars,0);assert.equal(Object.keys(db.tables.operation_logs).length,1);
 await assert.rejects(runV2(db,{...e,awardValue:4,action:'create'},admin),/不能修改/);
});
test('1000 人每段最多 25，资产、流水和收据一致，重复推进不重复发奖',async()=>{
 const ids=Array.from({length:1000},(_,i)=>String(100000+i)),db=database({users:users(ids)}),e=event(ids,'thousand');
 await runV2(db,{...e,action:'create'},admin);let status;
 for(let i=0;i<40;i++){status=await call(db,e,'process');assert.equal(status.processed,(i+1)*25);}
 assert.equal(status.state,'complete');await call(db,e,'process');
 assert.equal(Object.values(db.tables.users).reduce((a,x)=>a+x.stars,0),3000);
 assert.equal(Object.keys(db.tables.points_history).length,1000);
 assert.equal(Object.values(db.tables.operation_logs).filter(x=>x.type==='batchRewardItem').length,1000);
});
test('部分失败只重试失败和未注册项，重试响应丢失沿用轮次',async()=>{
 const db=database({users:users(['100001','100002'])}),e=event(['100001','100002','100003'],'partial');
 let fail=true;db.fail=(n,id)=>{if(fail&&n==='users'&&id==='u100002')throw Error('transaction failure');};
 await runV2(db,{...e,action:'create'},admin);let s=await call(db,e,'process');
 assert.equal(s.updated,1);assert.equal(s.failed.length,1);assert.equal(s.unmatched.length,1);assert.equal(db.tables.users.u100002.stars,0);
 fail=false;db.tables.users.u100003=users(['100003']).u100003;
 await call(db,e,'retry',{expectedAttempt:0});await call(db,e,'retry',{expectedAttempt:0});s=await call(db,e,'process');
 assert.equal(s.attempt,1);assert.equal(s.updated,3);assert.equal(db.tables.users.u100001.stars,3);
 await call(db,e,'close');assert.equal(db.tables.users.u100001.stars,3);
});
test('进度写入失败但个人事务成功，恢复后不重复发放',async()=>{
 const db=database({users:users(['100001'])}),e=event(undefined,'lost');await runV2(db,{...e,action:'create'},admin);
 let once=true;db.fail=(n,id,data)=>{if(once&&n==='operation_logs'&&Object.hasOwn(data,'results')&&data.cursor===1){once=false;throw Error('lost progress');}};
 await assert.rejects(call(db,e,'process'),/lost progress/);assert.equal(db.tables.users.u100001.stars,3);
 assert.equal((await call(db,e,'process')).state,'complete');assert.equal(db.tables.users.u100001.stars,3);
});
test('并发推进仅一个请求取得租约',async()=>{
 const ids=Array.from({length:30},(_,i)=>String(100000+i)),db=database({users:users(ids)}),e=event(ids,'parallel');await runV2(db,{...e,action:'create'},admin);
 const s=await Promise.all([call(db,e,'process'),call(db,e,'process')]);assert.ok(s.some(x=>x.busy));assert.equal((await call(db,e,'status')).processed,25);
});
test('旧 localBatch 沿用原批次 ID 与收据，拒绝混用 V2',async()=>{
 const db=database({users:users(['100001'])}),e=event(undefined,'legacy');
 await runBatch(db,{...e,cursor:0},admin);await runBatch(db,{...e,cursor:0},admin);assert.equal(db.tables.users.u100001.stars,3);
 await assert.rejects(runV2(db,{...e,action:'create'},admin),/不能修改/);
});
test('徽章重试保持单人收据和仓库计数一致',async()=>{
 const db=database({users:users(['100001','100002']),warehouse:{badge:{badgeId:'badge_custom_test',source:'custom',totalIssued:0,isArchived:false}}});
 const e={...event(['100001','100002'],'badge'),awardType:'badges',awardValue:'badge_custom_test'};
 await runV2(db,{...e,action:'create'},admin);await call(db,e,'process');await call(db,e,'process');
 assert.equal(db.tables.warehouse.badge.totalIssued,2);assert.equal(db.tables.users.u100001.badges.length,1);
});
function authDb(){return database({admins:{boss:{email:admin.email,role:'super',name:'主管'},worker:{email:'100001@school.example',role:'activity',name:'旧名'}},admin_sessions:{boss:{token:'boss-token',email:admin.email,expireAt:new Date(Date.now()+999999)},worker:{token:'old-token',email:'100001@school.example',expireAt:new Date(Date.now()+999999)}},users:users(['100001'])});}
test('旧授权版本按 0，撤权与重新授权复用记录，旧 token 永久失效',async()=>{
 const db=authDb();const manage=load('cloudfunctions/manageAdmin/index.js',{'wx-server-sdk':{init(){},database:()=>db},crypto:require('node:crypto')});
 assert.ok((await verifyAdmin(db,'old-token')).admin);
 let result=await manage.main({adminToken:'boss-token',action:'remove',email:'100001@school.example',requestId:'remove_12345'});assert.equal(result.code,0);
 assert.equal((await verifyAdmin(db,'old-token')).error.code,-401);assert.equal(db.tables.admins.worker.authVersion,1);
 result=await manage.main({adminToken:'boss-token',action:'add',email:'100001@school.example',name:'新名',requestId:'add_12345678'});assert.equal(result.code,0);
 assert.equal(db.tables.admins.worker.authVersion,2);assert.equal(Object.keys(db.tables.admins).length,2);
 assert.equal((await verifyAdmin(db,'old-token')).error.code,-401);
 db.tables.admin_sessions.new={token:'new-token',email:'100001@school.example',adminId:'worker',authVersion:2,expireAt:new Date(Date.now()+999999)};
 assert.ok((await verifyAdmin(db,'new-token')).admin);
 await manage.main({adminToken:'boss-token',action:'update',email:'100001@school.example',name:'姓名修改',requestId:'name_12345678'});
 assert.ok((await verifyAdmin(db,'new-token')).admin);
 await manage.main({adminToken:'boss-token',action:'update',email:'100001@school.example',role:'super',requestId:'role_12345678'});
 assert.equal((await verifyAdmin(db,'new-token')).error.code,-401);
});
test('撤权重复请求幂等，管理员列表保留 data 并提供分页和搜索',async()=>{
 const db=authDb();for(let i=0;i<35;i++)db.tables.admins['w'+i]={email:String(200000+i)+'@school.example',role:'activity',name:'测试'+i,createdAt:new Date()};
 const manage=load('cloudfunctions/manageAdmin/index.js',{'wx-server-sdk':{init(){},database:()=>db},crypto:require('node:crypto')});
 const r=await manage.main({adminToken:'boss-token',action:'list',limit:10,search:'测试'});assert.equal(r.data.length,10);assert.equal(r.total,35);assert.equal(r.hasMore,true);
 const e={adminToken:'boss-token',action:'remove',email:'100001@school.example',requestId:'remove_same_1234'};await manage.main(e);await manage.main(e);assert.equal(db.tables.admins.worker.authVersion,1);
});
test('身份重复或授权读取失败时拒绝鉴权',async()=>{const db=authDb();db.tables.admins.duplicate={...db.tables.admins.worker};assert.equal((await verifyAdmin(db,'old-token')).error.code,-1);});
test('相同读取请求合并，离页旧响应不回填，换账号旧响应被拒绝',async()=>{
 const app={globalData:{adminToken:'one'},invalidateWarehouseCache(){}};let calls=0;const d=deferred();const wx={getStorageSync:()=>'',cloud:{callFunction(){calls++;return d.promise;}}};
 const api=load('miniprogram/utils/request.js',{}, {wx,getApp:()=>app});const p={_visible:true};
 const a=api.callAdminFunction({name:'getWarehouse',page:p});const b=api.callAdminFunction({name:'getWarehouse'});assert.equal(calls,1);p._visible=false;d.resolve({result:{code:0}});await assert.rejects(a,e=>e.stale);await b;
 const d2=deferred();wx.cloud.callFunction=()=>d2.promise;const c=api.callAdminFunction({name:'getWarehouse'});app.globalData.adminToken='two';d2.resolve({result:{code:0}});await assert.rejects(c,e=>e.stale);
});
test('并发鉴权过期只弹一次登录提示',async()=>{
 let prompts=0;const app={globalData:{adminToken:'one'},invalidateWarehouseCache(){}};const wx={getStorageSync:()=>'',removeStorageSync(){},showModal(){prompts++;},cloud:{callFunction:async()=>({result:{code:-401}})}};
 const api=load('miniprogram/utils/request.js',{}, {wx,getApp:()=>app});await Promise.allSettled([api.callAdminFunction({name:'manageAdmin',data:{action:'remove'}}),api.callAdminFunction({name:'assignReward'})]);assert.equal(prompts,1);assert.equal(app.globalData.adminToken,null);
});
test('Excel 离页后当前段完成但不启动下一段，返回用 ID 恢复',async()=>{
 const app={globalData:{adminToken:'one'}};const storage={};const wx={setStorageSync:(k,v)=>storage[k]=clone(v),removeStorageSync:k=>delete storage[k]};const requests=[];let p;
 const status=(processed,state='ready')=>({version:2,batchId:'batch_1234567890_ui',attempt:0,state,total:50,processed,remaining:50-processed,updated:processed,skipped:0,unmatched:[],failed:[],busy:false});
 const request={callAdminFunction:async({data})=>{requests.push(clone(data));if(data.action==='create')return {result:{code:0,data:status(0)}};if(data.action==='status')return {result:{code:0,data:status(25)}};if(requests.filter(x=>x.action==='process').length===1){p.onHide();return {result:{code:0,data:status(25)}};}return {result:{code:0,data:status(50,'complete')}};}};
 p=page('miniprogram/subpkg/rewards/assign/assign.js',app,wx,{'../../../utils/request':request});p._visible=true;p._token='one';p._owner=admin.email;p._storageKey='pending';p._pending={version:2,fileName:'test.xlsx',payload:event(['100001'],'ui')};
 await p._runBatch();assert.equal(requests.filter(x=>x.action==='process').length,1);assert.ok(p._pending.batchId);assert.equal(p._pending.payload,undefined);
 p.onShow();await p._runBatch();assert.equal(p._pending,null);assert.equal(requests.filter(x=>x.studentIds).length,1);
});
test('Excel 创建响应丢失保留原 ID 和名单，不静默降级',async()=>{
 const app={globalData:{adminToken:'one'}};const wx={setStorageSync(){}};const requests=[];
 const p=page('miniprogram/subpkg/rewards/assign/assign.js',app,wx,{'../../../utils/request':{callAdminFunction:async({data})=>{requests.push(clone(data));throw Error('offline');}}});
 p._visible=true;p._token='one';p._owner=admin.email;p._storageKey='pending';p._pending={version:2,payload:event(undefined,'lostui')};await p._runBatch();await p._runBatch();assert.equal(requests[0].batchId,requests[1].batchId);assert.ok(p._pending.payload);assert.ok(requests.every(x=>x.targetType==='localBatchV2'&&x.action==='create'));
});

test('本地 XLSX/XLS/CSV 解析保留工作表选择、文本前导零、去重与错误行',()=>{
 const XLSX=require(base+'/miniprogram/subpkg/rewards/lib/xlsx.full.min');const parser=require(base+'/miniprogram/subpkg/rewards/lib/excel-import');
 for(const bookType of ['xlsx','xls','csv']){
  const book=XLSX.utils.book_new();const sheet=XLSX.utils.aoa_to_sheet([['姓名','学号'],['甲','00123456'],['重复','00123456'],['错','abc'],['乙','100001']]);XLSX.utils.book_append_sheet(book,sheet,'名单');
  const bytes=XLSX.write(book,{bookType,type:'array'});const parsed=parser.parseWorkbook(bytes);assert.equal(parser.describeSheet(parsed,0).selected.column,1);
  const result=parser.extractStudents(parsed,0,1);assert.deepEqual(result.studentIds,['00123456','100001']);assert.equal(result.duplicateCount,1);assert.equal(result.errorCount,1);
 }
 const book=XLSX.utils.book_new(),sheet=XLSX.utils.aoa_to_sheet([['学号'],['100001'],['100002']]);sheet.A2.f='1+100000';sheet.A3={t:'n',v:100002,w:'1.00002E+5'};XLSX.utils.book_append_sheet(book,sheet,'公式');assert.equal(parser.extractStudents(book,0,0).errorCount,2);
 assert.throws(()=>parser.parseWorkbook(new ArrayBuffer(5*1024*1024+1)),/5 MB/);
 const large=XLSX.utils.book_new();XLSX.utils.book_append_sheet(large,XLSX.utils.aoa_to_sheet([['学号'],...Array.from({length:1001},(_,i)=>[String(100000+i)])]),'过多');assert.throws(()=>parser.extractStudents(large,0,0),/1000/);
});
test('无 BOM 的 UTF-8 CSV 能识别中文学号表头并保留前导零',()=>{
 const parser=require(base+'/miniprogram/subpkg/rewards/lib/excel-import');
 const bytes=new TextEncoder().encode('姓名,学号\n甲,00123456\n重复,00123456\n错误,abc\n乙,100001');
 const book=parser.parseWorkbook(bytes,'名单.csv');assert.equal(parser.describeSheet(book,0).selected.column,1);
 const rows=parser.extractStudents(book,0,1);assert.deepEqual(rows.studentIds,['00123456','100001']);assert.equal(rows.duplicateCount,1);assert.equal(rows.errorCount,1);
});

test('透明 PNG 缩放输出 PNG，大小来自文件 API，压缩增大时保留原图',async()=>{
 let type,quality=0;const wx={getImageInfo:({success})=>success({width:800,height:800,type:'png'}),getFileSystemManager:()=>({getFileInfo:({filePath,success})=>success({size:filePath==='original'?1000:500})}),createOffscreenCanvas:()=>({getContext:()=>({drawImage(){}}),createImage:()=>({set src(x){this.onload();}})}),canvasToTempFilePath:o=>{type=o.fileType;o.success({tempFilePath:'resized'});},compressImage(){quality++;}};
 const compress=load('miniprogram/utils/image-compress.js',{}, {wx});const result=await compress.compressBadge('original');assert.equal(type,'png');assert.equal(quality,0);assert.equal(result.originalSize,1000);assert.equal(result.finalSize,500);assert.equal(result.path,'resized');
 wx.getFileSystemManager=()=>({getFileInfo:({filePath,success})=>success({size:filePath==='original'?1000:1500})});assert.equal((await compress.compressBadge('original')).path,'original');
});
test('锻造明确拒绝允许编辑，未知结果复用同一徽章 ID',async()=>{
 for(const code of [-2,-1]){
  const app={globalData:{adminToken:'one',adminInfo:admin}};const saved={};const ids=[];const wx={getStorageSync:()=>'',setStorageSync:(k,v)=>saved[k]=clone(v),removeStorageSync:k=>delete saved[k]};
  const p=page('miniprogram/pages/warehouse/warehouse.js',app,wx,{'../../utils/request':{callAdminFunction:async({data})=>{ids.push(data.badgeId);return {result:{code,msg:'test'}};}},'../../utils/tab-bar':{},'../../utils/image-compress':{}});
  p._visible=true;Object.assign(p.data,{forgeName:'徽章',forgeMotto:'测试',forgeRarity:1,forgeImgPath:'cloud://image'});p._forgeDraft={badgeId:'badge_custom_same',name:'徽章',motto:'测试',rarity:1,imgUrl:'cloud://image'};
  await p.onForgeSubmit();assert.equal(p.data.forgePending,code===-1);assert.equal(p.data.forgeBusy,false);
  if(code===-1){await p.onForgeSubmit();assert.equal(ids[0],ids[1]);assert.equal(Object.keys(saved).length,1);}else assert.equal(p._forgeDraft,null);
 }
});
test('仓库缓存 30 秒内复用，强刷使先前响应不能写回缓存',async()=>{
 let app;const queue=[],calls=[];const wx={getStorageSync:()=>''};const request={callAdminFunction:()=>{const d=deferred();queue.push(d);calls.push(d);return d.promise;}};
 load('miniprogram/app.js',{'./utils/request':request},{wx,App:x=>app=x,getApp:()=>app});app.globalData.adminToken='one';
 const row=n=>({badgeId:'badge_custom_'+n,source:'custom'});const a=app.getWarehouseCached();const b=app.getWarehouseCached();assert.equal(calls.length,1);queue.shift().resolve({result:{code:0,data:[row('old')],hasMore:false}});await a;await b;await app.getWarehouseCached();assert.equal(calls.length,1);
 app.globalData.warehouseCacheTime=Date.now()-31000;const old=app.getWarehouseCached();const fresh=app.getWarehouseCached(true);queue.shift().resolve({result:{code:0,data:[row('stale')],hasMore:false}});await old;await new Promise(r=>setImmediate(r));queue.shift().resolve({result:{code:0,data:[row('fresh')],hasMore:false}});await fresh;assert.equal(app.globalData.warehouseCache[0].badgeId,'badge_custom_fresh');
});

test('启动预加载正常取消不报警，真实网络错误仍保留日志',async()=>{
 let app;const warnings=[];let failure=Object.assign(Error('stale'),{stale:true});
 load('miniprogram/app.js',{'./utils/request':{callAdminFunction:async()=>{throw failure;}}},{wx:{},App:x=>app=x,console:{warn:(...args)=>warnings.push(args)}});
 app.globalData.adminToken='one';assert.equal(await app.preloadData('one'),null);assert.equal(warnings.length,0);assert.equal(app.globalData.launchData,null);
 failure=Error('offline');await app.preloadData('one');assert.equal(warnings.length,1);
});

test('撤权名单支持空搜索及空白搜索，不构造 SDK 拒绝的空正则',async()=>{
 const db=authDb();const manage=load('cloudfunctions/manageAdmin/index.js',{'wx-server-sdk':{init(){},database:()=>db},crypto:require('node:crypto')});
 for(const search of [undefined,'','   ']){const result=await manage.main({adminToken:'boss-token',action:'list',search});assert.equal(result.code,0);assert.equal(result.data.length,1);assert.equal(result.data[0]._id,'worker');}
 assert.equal((await manage.main({adminToken:'boss-token',action:'list',search:'100001'})).data.length,1);
 assert.equal((await manage.main({adminToken:'boss-token',action:'list',search:'.*'})).data.length,0);
});

test('验证码冷却每秒递减，冷却期不重复请求，离页清理定时器',async()=>{
 let p,tick,intervalMs,cleared=0,calls=0;
 const wx={cloud:{callFunction:async()=>{calls++;return {result:{code:0}};}},showLoading(){},hideLoading(){},showToast(){}};
 load('miniprogram/pages/login/login.js',{}, {wx,Page:x=>p=x,setInterval:(fn,ms)=>{tick=fn;intervalMs=ms;return 7;},clearInterval:id=>{assert.equal(id,7);cleared++;}});
 p.data=clone(p.data);p.data.email='test@example.com';p.setData=x=>Object.assign(p.data,x);
 await p.sendCode();assert.equal(intervalMs,1000);assert.equal(p.data.countdown,60);
 tick();assert.equal(p.data.countdown,59);await p.sendCode();assert.equal(calls,1);
 for(let i=0;i<59;i++)tick();assert.equal(p.data.countdown,0);assert.equal(cleared,1);
 p.onUnload();assert.equal(cleared,2);
});

test('恢复登录在首屏就绪后切页，同一跳转不重复启动',()=>{
 let p;const routes=[];const app={globalData:{adminToken:'session',adminRole:'super'}};
 load('miniprogram/pages/login/login.js',{}, {getApp:()=>app,wx:{getStorageSync(){},switchTab:x=>routes.push(x)},Page:x=>p=x});
 assert.equal(p.onLoad,undefined);p.onReady();p.onReady();assert.equal(routes.length,1);assert.equal(routes[0].url,'/pages/approve/approve');
 routes[0].complete();p._disposed=true;p.onReady();assert.equal(routes.length,1);
});

test('分页途中离页释放忙态，旧结果不覆盖返回后的列表',async()=>{
 for(const cfg of [
  {name:'admin',method:'fetchAdmins',busy:'isLoading',rows:'admins'},
  {name:'users',method:'searchUsers',busy:'isLoading',rows:'users'},
  {name:'publish',method:'fetchActivities',busy:'isLoadingList',rows:'activitiesList'},
  {name:'approve',method:'fetchQueue',busy:'isLoading',rows:'queueList'}
 ]){
  const app={globalData:{adminToken:'one',adminRole:'super'}},pending=[];
  const p=page('miniprogram/pages/'+cfg.name+'/'+cfg.name+'.js',app,{}, {'../../utils/tab-bar':{syncTabBar(){}},'../../utils/scroll-behavior':{},'../../utils/image-compress':{},'../../utils/request':{callAdminFunction(){const d=deferred();pending.push(d);return d.promise;}}});
  p._visible=true;p.data.filterValue='100';p.data[cfg.rows]=[{_id:'kept'}];p._loaded=Date.now();p._listLoaded=Date.now();
  const old=p[cfg.method](true);p.onHide();assert.equal(p.data[cfg.busy],false,cfg.name);
  p._visible=true;const fresh=p[cfg.method](true);
  pending[0].resolve({result:{code:0,data:[{_id:'stale'}],nextOffset:2}});await old;
  assert.equal(p.data[cfg.rows][0]._id,'kept',cfg.name);assert.equal(p.data[cfg.busy],cfg.name!=='approve',cfg.name);
  pending[1].resolve({result:{code:0,data:[{_id:'fresh'}],nextOffset:2}});await fresh;
  assert.ok(p.data[cfg.rows].some(x=>x._id==='fresh'),cfg.name);assert.ok(!p.data[cfg.rows].some(x=>x._id==='stale'),cfg.name);assert.equal(p.data[cfg.busy],false,cfg.name);
 }
});

test('发布页徽章慢请求离页后重读，旧请求不结束新请求的忙态',async()=>{
 const requests=[],app={globalData:{adminToken:'one'},getWarehouseCached(){const d=deferred();requests.push(d);return d.promise;}};
 const p=page('miniprogram/pages/publish/publish.js',app,{}, {'../../utils/tab-bar':{},'../../utils/image-compress':{},'../../utils/request':{}});
 p._visible=true;const old=p.fetchAvailableBadges();p.onHide();assert.equal(p.data.badgesLoading,false);
 p._visible=true;const fresh=p.fetchAvailableBadges();requests[0].resolve([{badgeId:'badge_custom_old',source:'custom'}]);await old;
 assert.equal(p.data.badgesLoading,true);assert.equal(p.data.availableBadges.length,0);
 requests[1].resolve([{badgeId:'badge_custom_new',source:'custom'}]);await fresh;
 assert.equal(p.data.badgesLoading,false);assert.equal(p.data.availableBadges[0].badgeId,'badge_custom_new');
});
