type Pairing = { choices: { host: string; name: string }[]; qr?: string; until?: number }

export function desktopPairing() {
  const open = document.querySelector<HTMLButtonElement>('#pair')!
  const dialog = document.querySelector<HTMLDialogElement>('dialog')!
  const select = dialog.querySelector('select')!
  const submit = dialog.querySelector<HTMLButtonElement>('button[type="button"]')!
  const notice = dialog.querySelector('p')!
  const img = dialog.querySelector('img')!
  let expiry: number | undefined
  let sharing = false

  async function sync(host?: string) {
    submit.disabled = true
    try {
      const response = await fetch(host ? 'pair.json?host=' + encodeURIComponent(host) : 'pair.json',
        host ? { method: 'POST', headers: { 'X-Glance': '1' } } : {})
      if (!response.ok) throw Error()
      const data: Pairing = await response.json()
      sharing = !!data.qr
      open.textContent = sharing ? '查看二维码' : '连接眼镜'
      select.replaceChildren(...data.choices.map(({ host, name }) => new Option(name + ' · ' + host, host)))
      select.hidden = sharing || !select.length
      img.hidden = !sharing
      if (data.qr) img.src = data.qr
      else img.removeAttribute('src')
      submit.textContent = sharing ? '停止共享' : '生成二维码'
      submit.disabled = !sharing && !select.length
      clearTimeout(expiry)
      if (data.until) {
        const end = new Date(data.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        notice.textContent = '手机接入同一网络，在 Even App 开发者模式里扫码。共享到 ' + end + '。'
        expiry = window.setTimeout(() => void sync(), Math.max(1000, data.until - Date.now() + 300))
      } else {
        notice.textContent = select.length
          ? '仅在可信网络中开启。30 分钟内，拿到链接的人可以查看 Codex 任务名称和进度、家庭设备、环境读数、电脑状态和复习卡。'
          : '未找到局域网地址，请连接 Wi-Fi 或网线后重试。'
      }
    } catch {
      notice.textContent = '无法读取共享状态，请重新打开连接窗口。'
    }
  }

  open.hidden = false
  open.onclick = () => { dialog.showModal(); void sync() }
  submit.onclick = () => void sync(sharing ? 'stop' : select.value)
  void sync()
}
