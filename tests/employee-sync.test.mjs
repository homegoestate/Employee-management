import {test} from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const page=readFileSync(new URL('../index.html',import.meta.url),'utf8').replace(/\r\n/g,'\n');
const segment=(a,b)=>{const p=page.indexOf(a),q=page.indexOf(b,p);assert.ok(q>p&&p>=0);return page.slice(p,q)};
const program=segment('let rootStreamReady','// ---- Phase 2 privacy')+segment('const startScopedSync =','</script>');
const flush=()=>new Promise(done=>setImmediate(done));
const snap=x=>({val:()=>x,exists:()=>x!==null});
async function fixture(access={admin:true}){
  const seen=[],states=[],reads=[],jobs=[],watch={},alerts=[];
  const db={ref:path=>{
    const q={orderByChild(k){assert.equal(k,'empId');return this},equalTo(id){assert.equal(id,access.empId);this.filtered=true;return this},
      on(event,fn){assert.equal(event,'value');watch[path+(this.filtered?':own':'')]=fn}};
    return q;
  }};
  const context={window:{HGEAuthGate:Promise.resolve(access),HGE_DATA_MODE:'firebase',HGEReadiness:{snapshotError(){alerts.push('error')}}},
    document:{getElementById:()=>null},db,ref:()=>{reads.push('root');return 'root'},get:()=>new Promise((resolve,reject)=>jobs.push({resolve,reject})),
    onValue:(_,fn,bad)=>{watch.live=fn;watch.bad=bad},applyRootData:(d,src)=>seen.push([src,d]),
    setSystemBadges:v=>states.push(v.modeText),schedulePublicSync(){},AbortController,setTimeout,clearTimeout};
  vm.runInNewContext(program,context);await flush();return {seen,states,reads,jobs,watch,alerts};
}
test('late initial read cannot replace newer live data',async()=>{
 const {watch,jobs,seen}=await fixture();watch.live(snap({n:2}));jobs[0].resolve(snap({n:1}));await flush();
 assert.deepEqual(seen,[['stream',{n:2}]]);
});
test('late initial error cannot invalidate a successful live callback',async()=>{
 const {watch,jobs,seen,alerts}=await fixture();watch.live(snap({n:2}));jobs[0].reject(Error('initial'));await flush();
 assert.deepEqual(seen,[['stream',{n:2}]]);assert.equal(alerts.length,0);
});
test('one-off first read is pending synchronization until the live event',async()=>{
 const {watch,jobs,seen}=await fixture();jobs[0].resolve(snap({n:1}));await flush();watch.live(snap({n:2}));
 assert.deepEqual(seen,[['initial',{n:1}],['stream',{n:2}]]);
});
test('stream failure keeps an in-flight fallback usable',async()=>{
 const {watch,jobs,seen}=await fixture();watch.bad(Error('offline'));jobs[0].resolve(snap({n:1}));await flush();
 assert.deepEqual(seen,[['bootstrap',{n:1}]]);
});
test('read failure after losing live updates remains visible',async()=>{
 const {watch,jobs,states,alerts}=await fixture();jobs[0].resolve(snap({}));await flush();watch.live(snap({n:2}));watch.bad(Error('offline'));jobs[1].reject(Error('no data'));await flush();
 assert.equal(alerts.length,1);assert.equal(states.at(-1),'初始化失敗');
});
for(const hrRole of ['staff','supervisor'])test(hrRole+' uses scoped reads after login and receives own record only for attendance',async()=>{
 const {watch,seen,reads}=await fixture({admin:false,empKey:'demo',empId:'A123'});assert.deepEqual(reads,[]);
 watch['employees/demo'](snap({name:'example',id:'A123',hrRole}));
 assert.equal(!!watch.requests,hrRole==='supervisor');assert.equal(!!watch.employees,hrRole==='supervisor');
 assert.ok(!watch.attendance&&watch['attendance:own']);assert.ok(watch['requests:own']);
 for(const k of Object.keys(watch).filter(k=>k!=='employees/demo'))watch[k](snap({}));
 assert.equal(seen.length,1);assert.equal(seen[0][0],'stream');assert.equal(seen[0][1].employees.demo.id,'A123');
});
