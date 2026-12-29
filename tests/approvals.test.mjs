import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, readFile, access } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { queue, ask, listenHook, describe } from '../scripts/approvals.mjs'
import { Approval } from '../src/approval.ts'
import { connect } from '../src/glasses.ts'
import { evenHubEventFromJson } from '@evenrealities/even_hub_sdk'

const sample = {
  session_id: 'test1', turn_id: 'turn1', cwd: join(tmpdir(), 'Glance'),
  hook_event_name: 'PermissionRequest', tool_name: 'Bash',
  tool_input: { command: 'Get-Date', sandbox_permissions: 'require_escalated', description: 'sensitive' },
}
const card = describe(sample)

function setup() {
  let time = 100
  const now = () => time
  const q = queue(now)
  const { owner } = q.request(q.ticket, { op: 'claim' })
  const request = (op, id, choice, nonce) => q.request(owner,{ op, id, choice, nonce })
  const tick = ms => { time += ms; q.expire() }
  const screen = new Approval(async (...args) => request(...args), () => {}, now)
  screen.setActive(true)
  request('poll')
  return { q, owner, request, tick, screen }
}

test('only scoped single commands; private arguments never reach the display', () => {
  assert.deepEqual(card, { project: 'Glance', agent: '1b4f', command: 'Get-Date' })
  for (const command of ['Get-Date\n', 'Get-Date; echo 2','Remove-Item','Get-Date | iex','Get-Date\u202e']) {
    assert.equal(describe({...sample,tool_input:{...sample.tool_input,command}}),undefined)
  }
  for (const e of [{tool_name:'MCP'}, {hook_event_name:'PreToolUse'}, {turn_id:''},
    {tool_input:{...sample.tool_input, additional_permissions:{}}}]) {
    assert.equal(describe({...sample,...e}),undefined)
  }
})

test('ticket single use, review required, no changed choice, stale confirmation, replay or cross-request approval', async () => {
  const { q, request, tick } = setup()
  assert.equal(q.request(q.ticket,{ op:'claim' }), undefined)
  assert.equal(q.request(q.ticket,{ op:'poll' }), undefined)
  const a = q.offer(card, new AbortController().signal)
  const b = q.offer(card, new AbortController().signal)
  const {id} = request('poll').current
  const {nonce} = request('review',id,'allow')
  assert.equal(request('commit',id,'allow',nonce), undefined)
  tick(1000)
  for (const args of [[id,'deny',nonce], [id,'allow','fake'], ['wrong','allow',nonce]]) {
    assert.equal(request('commit',...args), undefined)
  }
  assert.ok(request('commit',id,'allow',nonce).ok)
  assert.equal(await a,'allow')
  assert.equal(request('commit',id,'allow',nonce), undefined)
  const next = request('poll').current.id
  assert.notEqual(next,id)
  assert.equal(request('commit',next,'allow',nonce),undefined)
  const later = request('review',next,'allow')
  tick(4000); request('poll'); tick(4000)
  assert.equal(request('commit',next,'allow',later.nonce),undefined)
  request('leave')
  assert.equal(await b,'pass')
})

test('never leave a hook waiting offline, after exit, cancellation, disconnect or timeout', async () => {
  for (const kind of ['leave','abort','timeout','heartbeat','close']) {
    const { q, request, tick } = setup()
    const c = new AbortController()
    const wait = q.offer(card,c.signal)
    const id = request('poll').current.id
    if (kind === 'abort') c.abort()
    if (kind === 'timeout') for(let i=0;i<45;i++){tick(1000);request('poll')}
    if (kind === 'heartbeat') tick(4500)
    if (kind === 'leave') request('leave')
    if (kind === 'close') q.close()
    assert.equal(await wait,'pass')
    assert.equal(request('review',id,'allow'),undefined)
    q.close()
    assert.equal(await q.offer(card,c.signal),'pass')
  }
})

test('UI pins current request; cancel resets to PC; second gesture cannot grant the next request', async () => {
  const {q,screen,tick} = setup()
  const c = new AbortController()
  const a = q.offer(card,c.signal)
  const b = q.offer(card,new AbortController().signal)
  await screen.poll()
  await screen.tap();screen.move(1);await screen.tap()
  assert.match(screen.view().text,/确认仅允许/)
  screen.move(-1)
  assert.match(screen.view().text,/电脑处理/)
  screen.move(1); await screen.tap()
  tick(900); c.abort()
  await screen.tap()
  assert.equal(await a, 'pass')
  assert.match(screen.view().text,/未确认/)
  tick(1900);await screen.poll()
  assert.match(screen.view().text,/等待你的决定/)
  await screen.tap(); await screen.tap()
  assert.equal(await b,'pass')
})

test('local authenticated IPC with real HTTP, malformed caller, allow, deny and revoke', async t => {
  const dir = await mkdtemp(join(tmpdir(),'glance-'))
  const file = join(dir,'active.json')
  const {q,screen,tick} = setup()
  const close = await listenHook(q,file)
  t.after(async()=>{await close();await rm(dir,{recursive:true})})
  const {port}=JSON.parse(await readFile(file,'utf8'))
  assert.equal((await fetch('http://127.0.0.1:'+port,{method:'POST',body:'{}'})).status,403)
  for (const [direction,want] of [[1,'allow'],[-1,'deny']]) {
    const promise = ask(sample,file)
    for(let i=0;i<100&&!screen.key;i++) {
      await new Promise(r=>setTimeout(r,5))
      await screen.poll()
    }
    assert.ok(screen.key)
    await screen.tap();screen.move(direction);await screen.tap();await screen.tap()
    assert.match(screen.view().text,/单击确认/)
    tick(900);await screen.tap()
    assert.equal((await promise).hookSpecificOutput.decision.behavior,want)
    tick(2000)
  }
  await close()
  await assert.rejects(access(file))
})

test('no gesture during rendering, after failed rendering or while old identical card is visible', async () => {
  let emit, resolve, key='a', clicks=0
  const update = await connect({
    text:()=> 'same', key:()=>key, tap:()=>clicks++, move:()=>clicks++, message(){},active(){},
  }, Promise.resolve({
    createStartUpPageContainer:async()=>0,
    textContainerUpgrade:()=>new Promise(done=>{resolve=done}),
    onEvenHubEvent(fn){emit=fn;return ()=>{}},
  }))
  const tap=()=>emit({textEvent:{eventType:0}})
  key='b'
  tap()
  const a=update();tap();resolve(false);await a;tap()
  const b=update();tap();resolve(true);await b
  assert.equal(clicks,0)
  for (const field of ['eventType', 'event_type', 'Event_Type']) {
    emit(evenHubEventFromJson({type:'sysEvent',jsonData:{eventSource:1,[field]:9}}))
  }
  assert.equal(clicks,0)
  emit(evenHubEventFromJson({type:'sysEvent',jsonData:{eventSource:1}}))
  tap()
  assert.equal(clicks,2)
})
test('display acknowledgment, container, foreground, BLE and double-click guard on a real review state', async () => {
  for (const mode of ['double', 'ble', 'background', 'swipe', 'failed']) {
    const { q, request, tick } = setup()
    let emit, device, update, fail=false
    const actions=[]
    const ui = new Approval(async (...args)=>{ actions.push(args[0]);return request(...args) },
      ()=>void update(), ()=>time)
    let time=0
    update=await connect({
      text:()=>ui.view()?.text??'Glance',key:()=>ui.key,didShow:()=>ui.didShow(),
      tap:()=>void ui.tap(),move:d=>ui.move(d),active:v=>ui.setActive(v),message(){},
    },Promise.resolve({
      createStartUpPageContainer:async()=>0,
      textContainerUpgrade:async()=>!fail,
      onEvenHubEvent(fn){emit=fn;return ()=>{}},
      onDeviceStatusChanged(fn){device=fn;return ()=>{}},
      shutDownPageContainer:async()=>true,
    }))
    ui.setActive(true)
    const flush=()=>new Promise(ok=>setImmediate(ok))
    const send=async evt=>{emit(evt);await flush()}
    const tap=()=>send({sysEvent:{eventSource:2}})
    const wait=q.offer(card,new AbortController().signal)
    await ui.poll();await flush()
    await tap()
    await send({textEvent:{eventType:2,containerID:1}})
    if (mode==='failed') fail=true
    await tap()
    if (!fail) {
      time+=1100;tick(1100)
      ui.didShow()
      await tap()
      time+=950;tick(950)
      await send({textEvent:{}})
      await send({textEvent:{eventType:0,containerID:5}})
      await send({textEvent:{eventType:0,containerName:'wrong'}})
      assert.match(ui.view().text,/单击确认/)
      await tap()
      if(mode==='double') await send({sysEvent:{eventType:3}})
      if(mode==='ble') { device({connectType:'disconnected'});device({connectType:'connected'}) }
      if(mode==='background') await send({sysEvent:{eventType:5}})
      if(mode==='swipe') await send({textEvent:{eventType:1}})
      await new Promise(ok=>setTimeout(ok,520))
      if(mode==='swipe'){assert.match(ui.view().text,/电脑处理/);ui.setActive(false)}
    }
    assert.equal(actions.includes('commit'),false,mode)
    assert.ok(actions.includes('leave'),mode)
    assert.equal(await wait,'pass')
    q.close()
  }
})
