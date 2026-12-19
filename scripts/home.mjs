import { readRegistry } from './ha-client.mjs'

const modes = new Map(Object.entries({
  on: '开', off: '关', heat: '制热', cool: '制冷', heat_cool: '冷暖', dry: '除湿',
  fan_only: '送风', auto: '自动', idle: '空闲', playing: '播放中', paused: '暂停',
  docked: '已回充', cleaning: '清扫中', returning: '回充中', running: '运行中',
  finish: '已完成', failed: '失败', error: '异常', standby: '待机', prepare: '准备中',
  unavailable: '不可用', unknown: '未知',
}))

const label = value => String(value || '').replace(/[\x00-\x1f]/g, ' ')
  .replace(/\b[a-z0-9]{12,}\b/gi, '').trim().slice(0, 40)

function report(state, now) {
  const ms = Date.parse(state?.last_reported ?? state?.last_updated)
  return Number.isFinite(ms) && ms <= now + 5000 ? ms : null
}

function deviceState(device, states, now) {
  const byDomain = name => states.find(s => s.entity_id.startsWith(name + '.'))
  const suffix = end => states.find(s => s.entity_id.endsWith(end))
  let name = label(device.name_by_user || device.name || device.manufacturer) || '未命名设备'
  let main, display
  if (device.manufacturer === 'Bambu Lab') {
    // HA uses serial numbers in default names and reverses some AMS entity numbers.
    const slot = device.name?.match(/_(AMS_|ExternalSpool)(\d*)$/i)
    if (slot) {
      const spool = slot[1].toLowerCase() === 'externalspool'
      name = (spool ? '外置料盘 ' : 'AMS ') + (slot[2] || '1')
      main = spool ? suffix('_active') : suffix('_status')
      if (spool && ['on', 'off'].includes(main?.state)) display = main.state === 'on' ? '使用中' : '未使用'
    } else {
      name = '拓竹 ' + label(device.model)
      main = suffix('_print_status')
      const percent = Number(suffix('_print_progress')?.state)
      if (main?.state === 'running' && percent >= 0 && percent <= 100) display = '打印 ' + Math.round(percent) + '%'
    }
  } else {
    // Use the primary function, never an indicator LED, timer, alarm or child lock.
    const power = states.find(s => s.entity_id.startsWith('switch.') && s.entity_id.endsWith('_p_2_1'))
    main = byDomain('climate') ?? byDomain('humidifier') ?? byDomain('vacuum') ?? byDomain('media_player') ??
      byDomain('fan') ?? power ?? states.find(s => s.entity_id.startsWith('light.') && !s.entity_id.endsWith('_indicator_light'))
    const gas = states.find(s => s.attributes.device_class === 'carbon_dioxide')
    if (!main && gas) {
      main = gas
      if (validNumber(gas, 'ppm', 1, 100000)) display = Number(gas.state) + ' ppm'
    }
    if (power && /排插/.test(name)) {
      const outlets = states.filter(s => /^switch\..*_p_(2|6|7)_1$/.test(s.entity_id))
      if (outlets.length > 1 && outlets.every(s => ['on','off'].includes(s.state))) {
        display = outlets.filter(s => s.state === 'on').length + '/' + outlets.length + ' 路开'
      }
    }
  }
  const raw = main?.state ?? (states.length && states.every(s => s.state === 'unavailable') ? 'unavailable' : 'unknown')
  const state = display ?? modes.get(raw) ?? '未知'
  const kind = raw === 'unavailable' ? 'unavailable' : state === '未知' ? 'unknown' : raw === 'off' ? 'off' : 'normal'
  return { name, state, kind, reportedAt: report(main, now) }
}

function validNumber(sensor, unit, min, max) {
  const value = Number(sensor.state)
  return sensor.state != null && String(sensor.state).trim() !== '' &&
    sensor.attributes.unit_of_measurement === unit && Number.isFinite(value) && value >= min && value <= max
}

// Only room sensors. A plug's temperature, a heated print bed and an AMS dryer
// can also have temperature/humidity device classes.
const fields = {
  temperature: ['温度', '°C', -50, 100],
  humidity: ['湿度', '%', 0, 100],
  carbon_dioxide: ['CO2', 'ppm', 1, 100000],
  pm25: ['PM2.5', 'μg/m³', 0, 10000],
  aqi: ['AQI', undefined, 0, 1000],
}

export function summarize({ devices, entities, areas, states, sensors }, now, extras = []) {
  const rooms = new Map()
  const readings = []
  const byId = new Map(states.map(s => [s.entity_id, s]))
  const groups = new Map()
  for (const e of entities) {
    if (!e.device_id || e.disabled_by || !byId.has(e.entity_id)) continue
    if (!groups.has(e.device_id)) groups.set(e.device_id, [])
    groups.get(e.device_id).push(byId.get(e.entity_id))
  }
  function add(room, device) {
    if (!rooms.has(room)) rooms.set(room, [])
    rooms.get(room).push(device)
  }

  const areaNames = new Map(areas.map(a => [a.area_id, label(a.name)]))
  const bound = Object.values(sensors)
  for (const device of devices) {
    if (device.entry_type === 'service') continue
    const room = areaNames.get(device.area_id) || (device.manufacturer === 'Bambu Lab' ? '3D 打印' : '未分区')
    const rows = groups.get(device.id) ?? []
    const item = deviceState(device, rows, now)
    add(room, item)
    const station = rows.some(s => ['carbon_dioxide', 'pm25'].includes(s.attributes.device_class))
    for (const row of rows) {
      if (!row.entity_id.startsWith('sensor.') || (!station && !bound.includes(row.entity_id))) continue
      const key = row.attributes.device_class
      if (!Object.hasOwn(fields, key)) continue
      const [title, unit, min, max] = fields[key]
      const ok = validNumber(row, unit, min, max)
      const value = ok ? Number(Number(row.state).toFixed(1)) + (unit || '') : '暂无读数'
      readings.push({ room, label: title, value, reportedAt: ok ? report(row, now) : null,
        source: item.name, priority: (bound.includes(row.entity_id) ? 0 : 10) + Object.keys(fields).indexOf(key) })
    }
  }
  // Local, manually verified inventory for devices that have no HA entity.
  for (const extra of extras) {
    const room = label(extra.room)
    const name = label(extra.name)
    if (room && name && !rooms.get(room)?.some(d => d.name === name)) {
      add(room, { name, state: '未接入 HA', kind: 'unknown', reportedAt: null })
    }
  }
  return {
    checkedAt: now,
    readings: readings.sort((a,b) => a.priority - b.priority).map(({ priority, ...reading }) => reading),
    rooms: [...rooms].map(([name, devices]) => ({ name, devices })),
  }
}

export async function readHome() {
  if (!process.env.G2_JARVIS_DIR || !process.env.G2_HA_ORIGIN) return undefined
  try {
    const registry = await readRegistry()
    return summarize(registry, registry.checkedAt, JSON.parse(process.env.G2_EXTRA_DEVICES || '[]'))
  } catch {
    return { checkedAt: Date.now(), readings: [], rooms: [], error: '家庭服务未连接，请检查家庭网络和 Jarvis 登录。' }
  }
}
