import {
  CreateStartUpPageContainer, OsEventTypeList as Event, StartUpPageCreateResult,
  TextContainerProperty, TextContainerUpgrade, waitForEvenAppBridge,
} from '@evenrealities/even_hub_sdk'

const container = { containerID: 1, containerName: 'main' }

export async function connect(screen: {
  text: () => string
  move: (delta: number) => void
  tap: () => void
  active: (value: boolean) => void
  message: (message: string) => void
}, ready = waitForEvenAppBridge()) {
  const bridge = await ready
  let shown = screen.text()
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
  // Coalesce rapid gestures while the phone is still sending the previous text.
  async function update() {
    if (busy) return
    busy = true
    try {
      while (active && shown !== screen.text()) {
        const content = screen.text()
        if (!await bridge.textContainerUpgrade(new TextContainerUpgrade({ ...container, content }))) throw Error()
        shown = content
        screen.message('眼镜显示已就绪')
      }
    } catch {
      screen.message('眼镜更新失败，请重试')
    } finally {
      busy = false
    }
  }

  const unsubscribe = bridge.onEvenHubEvent(({ sysEvent, textEvent }) => {
    // The protobuf default (click = 0) can be absent from a touch event.
    const touch = textEvent || sysEvent?.eventSource
    const type = sysEvent?.eventType ?? textEvent?.eventType ?? (touch ? Event.CLICK_EVENT : undefined)
    switch (type) {
      case Event.DOUBLE_CLICK_EVENT:
      case Event.SYSTEM_EXIT_EVENT:
      case Event.ABNORMAL_EXIT_EVENT:
        active = false
        unsubscribe()
        screen.active(false)
        if (type === Event.DOUBLE_CLICK_EVENT) void bridge.shutDownPageContainer(1)
        break
      case Event.FOREGROUND_EXIT_EVENT:
      case Event.FOREGROUND_ENTER_EVENT:
        active = type === Event.FOREGROUND_ENTER_EVENT
        screen.active(active)
        if (active) void update()
        break
      case Event.SCROLL_TOP_EVENT: screen.move(-1); break
      case Event.SCROLL_BOTTOM_EVENT: screen.move(1); break
      case Event.CLICK_EVENT: screen.tap(); break
    }
  })
  return update
}
