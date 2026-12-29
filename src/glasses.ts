import {
  CreateStartUpPageContainer, OsEventTypeList as Event, StartUpPageCreateResult,
  TextContainerProperty, TextContainerUpgrade, waitForEvenAppBridge,
} from '@evenrealities/even_hub_sdk'

const container = { containerID: 1, containerName: 'main' }

export async function connect(screen: {
  text: () => string
  key?: () => string
  didShow?: () => void
  move: (delta: number) => void
  tap: () => void
  active: (value: boolean) => void
  message: (message: string) => void
}, ready = waitForEvenAppBridge()) {
  const bridge = await ready
  let shown = screen.text()
  let key = screen.key?.()
  let valid = true
  const result = await bridge.createStartUpPageContainer(new CreateStartUpPageContainer({
    containerTotalNum: 1,
    textObject: [new TextContainerProperty({
      ...container, xPosition: 0, yPosition: 0, width: 576, height: 288,
      borderWidth: 0, paddingLength: 20, content: shown, isEventCapture: 1,
    })],
  }))
  if (result !== StartUpPageCreateResult.success) throw Error('Page creation failed')
  screen.message('眼镜显示已就绪')

  let busy = false
  let active = true
  let foreground = true
  let linked = true
  let ended = false
  let displayReady = true
  function reconcile() {
    const next = foreground && linked && !ended && displayReady
    if (active === next) return
    active = next
    screen.active(active)
    if (active) void update()
  }
  const unsubscribeDevice = bridge.onDeviceStatusChanged?.(status => {
    linked = status.connectType === 'connected'
    reconcile()
  })
  // Coalesce rapid gestures while the phone is still sending the previous text.
  async function update() {
    if (busy) return
    busy = true
    try {
      while (foreground && linked && !ended && (!valid || shown !== screen.text() || key !== screen.key?.())) {
        const content = screen.text()
        const nextKey = screen.key?.()
        valid = false
        const watchdog = setTimeout(() => { displayReady = false; reconcile() }, 3000)
        try {
          if (!await bridge.textContainerUpgrade(new TextContainerUpgrade({ ...container, content }))) throw Error()
        } finally { clearTimeout(watchdog) }
        shown = content
        key = nextKey
        valid = true
        displayReady = true
        reconcile()
        if (active && shown === screen.text() && key === screen.key?.()) screen.didShow?.()
        screen.message('眼镜显示已就绪')
      }
    } catch {
      displayReady = false
      reconcile()
      screen.message('眼镜更新失败，请重试')
    } finally {
      busy = false
    }
  }

  const unsubscribe = bridge.onEvenHubEvent(({ sysEvent, textEvent, jsonData }) => {
    // Protobuf may omit a zero-valued click. The SDK also drops unknown
    // enum values, so allow this fallback only on a source-only payload.
    const sourceOnly = (data: object) => Object.entries(data).every(([k,v]) =>
      v === undefined || k.replaceAll('_', '').toLowerCase() === 'eventsource')
    const touch = sysEvent?.eventSource && [1,2,3].includes(sysEvent.eventSource)
      && !textEvent && sourceOnly(sysEvent) && sourceOnly(jsonData ?? {})
    const type = sysEvent?.eventType ?? textEvent?.eventType ?? (touch ? Event.CLICK_EVENT : undefined)
    if ((type === Event.CLICK_EVENT || type === Event.SCROLL_TOP_EVENT || type === Event.SCROLL_BOTTOM_EVENT)
      && (!active || busy || !valid || shown !== screen.text() || key !== screen.key?.()
        || (textEvent?.containerID !== undefined && textEvent.containerID !== container.containerID)
        || (textEvent?.containerName && textEvent.containerName !== container.containerName))) return
    switch (type) {
      case Event.DOUBLE_CLICK_EVENT:
      case Event.SYSTEM_EXIT_EVENT:
      case Event.ABNORMAL_EXIT_EVENT:
        ended = true
        unsubscribe()
        unsubscribeDevice?.()
        reconcile()
        if (type === Event.DOUBLE_CLICK_EVENT) void bridge.shutDownPageContainer(1)
        break
      case Event.FOREGROUND_EXIT_EVENT:
      case Event.FOREGROUND_ENTER_EVENT:
        foreground = type === Event.FOREGROUND_ENTER_EVENT
        reconcile()
        if (foreground && !displayReady) void update()
        break
      case Event.SCROLL_TOP_EVENT: screen.move(-1); break
      case Event.SCROLL_BOTTOM_EVENT: screen.move(1); break
      case Event.CLICK_EVENT: screen.tap(); break
    }
  })
  return update
}
