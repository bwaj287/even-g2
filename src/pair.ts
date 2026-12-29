type Pairing = { choices: { host: string; name: string }[]; qr?: string; until?: number; ready: boolean; approval?: boolean }

export function desktopPairing() {
  const open = document.querySelector<HTMLButtonElement>('#pair')!
  const dialog = document.querySelector<HTMLDialogElement>('dialog')!
  const select = dialog.querySelector('select')!
  const submit = dialog.querySelector<HTMLButtonElement>('button[type="button"]')!
  const notice = dialog.querySelector('p')!
  const img = dialog.querySelector('img')!
  const mode = dialog.querySelector<HTMLElement>('#secure-mode')!
  const approve = mode.querySelector('input')!
  const note = dialog.querySelector('small')!
  let expiry: number | undefined
  let sharing = false

  async function sync(host?: string) {
    submit.disabled = true
    try {
      const response = await fetch(host ? 'pair.json?host=' + encodeURIComponent(host) + (approve.checked ? '&secure=1' : '') : 'pair.json',
        host ? { method: 'POST', headers: { 'X-Glance': '1' } } : {})
      if (!response.ok) throw Error()
      const data: Pairing = await response.json()
      sharing = !!data.qr
      mode.hidden = sharing
      approve.disabled = !data.ready
      if (!data.ready || host === 'stop') approve.checked = false
      note.textContent = sharing ? data.approval
        ? '一次性审批码，请勿转发。仅供本人扫描，停止共享将撤销权限。'
        : '当前仅可查看，不能批准操作。'
        : data.ready ? '审批仅在 Glance 前台有效。请先在 Codex 中信任本机 Hook。'
          : '当前仅支持只读扫码。审批需要配置手机信任的 HTTPS 证书和 Codex Hook。'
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
      notice.textContent = approve.checked ? '无法启动审批，请检查证书有效期、地址及私钥。' : '无法读取共享状态，请重新打开连接窗口。'
      submit.disabled = false
    }
  }

  open.hidden = false
  open.onclick = () => { dialog.showModal(); void sync() }
  submit.onclick = () => void sync(sharing ? 'stop' : select.value)
  void sync()
}
