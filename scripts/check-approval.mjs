// Offline Windows integration exercise. No account, remote model or physical
// glasses required. Uses a fresh CODEX_HOME and a fixed Get-Date tool call.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { X509Certificate } from 'node:crypto'
import { setDefaultCACertificates } from 'node:tls'
import { setTimeout as wait } from 'node:timers/promises'
import { secureOptions } from './desktop.mjs'
import { start } from './serve.mjs'
import { listenHook } from './approvals.mjs'
import { Approval, secureClient } from '../src/approval.ts'
import { connect } from '../src/glasses.ts'

const cert = process.argv[2]
if (!cert || process.platform !== 'win32') throw Error('Pass a test certificate directory for 127.0.0.1 on Windows')
const home = await mkdtemp(join(tmpdir(),'g2-test-'))
const command = "& '" + [process.execPath, fileURLToPath(new URL('./approvals.mjs',import.meta.url))]
  .map(s=>s.replaceAll("'","''")).join("' '") + "'"
const hook = {type:'command',command,commandWindows:command,timeout:55}
await writeFile(join(home,'hooks.json'),JSON.stringify({hooks:{PermissionRequest:[{matcher:'Bash',hooks:[hook]}]}}))
const https = await secureOptions('127.0.0.1',{G2_TLS_CERT:join(cert,'server.pem'),G2_TLS_KEY:join(cert,'server.key')})
setDefaultCACertificates([new X509Certificate(await readFile(join(cert,'Glance-Pairing.cer'))).toString()])
const {server,url} = await start({port:0,secure:https})
const revoke = await listenHook(https.queue,join(home,'EvenG2','active-approval.json'))
const fetchNative = globalThis.fetch
globalThis.fetch = (path, opts) => fetchNative(new URL(path,url),{...opts,headers:{...opts?.headers, origin:new URL(url).origin}})
let turn = 0, outcome = ''
const model = createServer(async (req,res)=>{
  let body=''
  for await (const part of req) body+=part
  if (!req.url.endsWith('/responses')) return res.writeHead(404).end()
  const data=JSON.parse(body)
  res.writeHead(200,{'Content-Type':'text/event-stream'})
  const send=(type,o)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,...o})+'\n\n')
  const response={id:'resp_'+(++turn),object:'response',status:'in_progress',model:'gpt-5.4',output:[]}
  send('response.created',{response})
  if(turn===2) outcome=data.input.at(-1)?.output ?? ''
  const item=turn===1 ? {
    type:'function_call',call_id:'call_g2',id:'fc_1',name:'exec_command',
    arguments:JSON.stringify({cmd:'Get-Date',sandbox_permissions:'require_escalated',justification:'Glance test only'}),
  } : {type:'message',role:'assistant',id:'msg_2',content:[{type:'output_text',text:'Done.'}]}
  send('response.output_item.added',{output_index:0,item})
  send('response.output_item.done',{output_index:0,item})
  send('response.completed',{response:{...response,status:'completed',output:[item]}})
  res.end()
})
await new Promise(ok=>model.listen(0,'127.0.0.1',ok))
await writeFile(join(home,'config.toml'), [
  'model_provider="glance"', 'model="gpt-5.4"', 'approval_policy="on-request"', 'sandbox_mode="read-only"',
  '[model_providers.glance]', 'name="glance"', 'wire_api="responses"',
  'base_url="http://127.0.0.1:'+model.address().port+'/v1"',
].join('\n'))
let update, emit, display='', timer
const call = secureClient(https.queue.ticket)
const ui = new Approval(call,()=>void update())
try {
  await call('claim')
  await assert.rejects(secureClient(https.queue.ticket)('claim'))
  update = await connect({
    text:()=>ui.view()?.text ?? 'Glance', key:()=>ui.key, didShow:()=>ui.didShow(), message(){},
    active:v=>ui.setActive(v), tap:()=>void ui.tap(), move:d=>ui.move(d),
  },Promise.resolve({
    createStartUpPageContainer:async()=>0,
    onEvenHubEvent(fn){ emit=fn; return ()=>{} },
    textContainerUpgrade:async e=>{display=e.content;return true},
  }))
  ui.setActive(true)
  await ui.poll()
  timer=setInterval(()=>void ui.poll(),250)
  for (const [swipe,expected] of [[2,'允许'],[1,'拒绝'],[null,'电脑']]) {
    turn=0
    outcome=''
    // For this single subprocess the only hook is the reviewed Glance command
    // written above in an empty temporary home. Never use this flag for setup.
    const child=spawn('codex',['--disable','plugins','--disable','remote_plugin','-a','on-request','exec','--dangerously-bypass-hook-trust',
      '--skip-git-repo-check','--ephemeral','--json','Check local clock'],{
      cwd:home,env:{...process.env,GIT_ALLOW_PROTOCOL:'file',CODEX_HOME:home,LOCALAPPDATA:home,OPENAI_API_KEY:'',CODEX_API_KEY:''},
      stdio:['ignore','pipe','pipe'],timeout:20000,
    })
    let log=''
    child.stdout.on('data',d=>{log+=d})
    child.stderr.resume()
    const done=new Promise((ok,fail)=>{child.on('exit',ok);child.on('error',fail)})
    const until=async re=>{
      for(let i=0;i<160;i++){
        if(re.test(display)){await wait(20);return}
        await wait(50)
      }
      throw Error('No frame '+re+'; last '+display+'; CLI result '+outcome.slice(0,180))
    }
    const gesture=async eventType=>{
      emit(eventType === 0 ? {sysEvent:{eventSource:1}} : {textEvent:{containerID:1,eventType}})
      await wait(40)
    }
    await until(/Get-Date/)
    await gesture(0)
    if(swipe!==null){
      await gesture(swipe)
      await gesture(0)
      await until(/单击确认/)
      await wait(950)
    }
    await gesture(0)
    await until(new RegExp('已.*'+expected))
    assert.equal(await done,0)
    if(swipe===2) {
      assert.match(log,/"exit_code":0/)
      assert.match(outcome,/exited with code 0/i)
    } else if(swipe===1) {
      assert.match(outcome,/denied|blocked|reject/i)
      assert.doesNotMatch(outcome,/approval request failed/i)
    } else assert.match(outcome,/approval request failed/i)
    console.log('PASS: Codex CLI → PermissionRequest → TLS → simulated G2 → '+expected+' → '+outcome.slice(0,130))
    await until(/^Glance$/)
  }
} finally {
  clearInterval(timer)
  model.closeAllConnections()
  model.close()
  server.closeAllConnections()
  server.close()
  await revoke()
  await rm(home,{recursive:true,force:true,maxRetries:10,retryDelay:250})
}
