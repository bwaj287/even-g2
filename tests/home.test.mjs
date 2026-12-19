import test from 'node:test'
import assert from 'node:assert/strict'
import { summarize } from '../scripts/home.mjs'
import { deck, frame } from '../src/cards.ts'

const now = Date.now()

function fixture() {
  const entries = [
    ['a', 'light.plug_indicator_light', 'off'],
    ['a', 'switch.plug_p_2_1', 'on'],
    ['a', 'sensor.hot', '41', 'temperature', '°C'],
    ['b', 'sensor.air', '21', 'temperature', '°C', 600000],
    ['b', 'sensor.pm', '9', 'pm25', 'μg/m³'],
    ['c', 'sensor.temp', '22', 'temperature', '°C'],
    ['c', 'sensor.gas', '500', 'carbon_dioxide', 'ppm'],
    ['c', 'sensor.rh', '120', 'humidity', '%'],
    ['d', 'light.desk', 'unavailable'],
    ['e', 'sensor.private_print_status', 'finish'],
    ['e', 'camera.private_image', 'private url'],
  ]
  return {
    devices: [
      { id: 'a', name: '插座', area_id: 'one' }, { id: 'b', name: '净化器', area_id: 'one' },
      { id: 'c', name: '检测仪', area_id: 'one' }, { id: 'd', name: '台灯', area_id: 'two' },
      { id: 'e', name: 'private-id', manufacturer: 'Bambu Lab', model: 'X2D' },
      { id: 'f', name: 'private software', entry_type: 'service' },
    ],
    areas: [{ area_id: 'one', name: '卧室' }, { area_id: 'two', name: '楼下' }],
    entities: entries.map(([device_id, entity_id]) => ({ device_id, entity_id })),
    states: entries.map(([,entity_id,state,device_class,unit_of_measurement,delay = 0]) => ({
      entity_id, state, last_reported: new Date(now - delay).toISOString(),
      attributes: { device_class, unit_of_measurement, extra: 'private metadata' },
    })),
    sensors: { temperature: 'sensor.air', co2: 'sensor.gas' },
  }
}

test('one entry per device, plus unbound inventory, without registry metadata or camera attributes', () => {
  const home = summarize(fixture(), now, [{ name: '卧室灯', room: '卧室' }, { name: '台灯', room: '楼下' }])
  assert.deepEqual(home.rooms.map(r => r.devices.length), [4, 1, 1])
  assert.equal(home.rooms[0].devices[0].state, '开')
  assert.equal(home.rooms[0].devices[3].state, '未接入 HA')
  assert.equal(home.rooms[1].devices[0].kind, 'unavailable')
  assert.equal(home.rooms[2].devices[0].state, '已完成')
  assert.doesNotMatch(JSON.stringify(home), /private|entity_id|device_id/)
})

test('ambient readings exclude plug temperature, validate humidity and preserve source times', () => {
  const home = summarize(fixture(), now)
  assert.equal(home.readings.find(r => r.label === '湿度').value, '暂无读数')
  assert.deepEqual(home.readings.filter(r => r.label === '温度').map(r => r.value), ['21°C','22°C'])
  const cards = deck([], { checkedAt: now, home, device: [] })
  assert.match(cards[0].body, /22°C/)
  assert.match(cards[1].sheets[0], /21°C.*10分前/)
  const error = deck([], { checkedAt: now, device: [], home: { ...home, error: '失去连接' } })
  assert.doesNotMatch(JSON.stringify(error), /500ppm|21°C|台灯/)
})

test('room pages show each item once and wrap to the first page', () => {
  const extra = Array.from({ length: 18 }, (_, i) => ({ room: '卧室', name: '测试' + i }))
  const home = summarize(fixture(), now, extra)
  const cards = deck([], { checkedAt: now, home, device: [] })
  const index = cards.findIndex(c => c.topic === '房间')
  let step = 0, count = 0
  do {
    const page = frame(cards, index, step, false)
    assert.ok(page.text.split('\n').length <= 8)
    count += page.text.match(/测试/g)?.length ?? 0
    step = page.nextStep
  } while (step)
  assert.equal(count, 18)
})
