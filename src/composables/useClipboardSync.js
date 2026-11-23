/**
 * 剪贴板共享：把本机和真机的剪贴板接成一根管子。
 *
 *  - 设备 → 本机：轮询读设备剪贴板（adb `service call clipboard`），有新内容就写进本机剪贴板。
 *  - 本机 → 设备：本机复制后把文本注入设备当前输入框。
 *    Android 10 起 adb 拼不出 setPrimaryClip 需要的 ClipData，所以「写设备剪贴板」这条路
 *    在系统层面就断了，只能用按键注入（和 scrcpy 的粘贴一个思路），代价是只对 ASCII 有效、
 *    并且要求设备上有一个拿到焦点的输入框。
 *
 * 两个方向共用一个 `seen` 哨兵做去重，否则「同步下来的内容」会被当成「用户刚复制的」再推回去，
 * 来回互推能把电量刷没。
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { api, copyText, onClipboardCopy } from '../api'
import { isAsciiText } from '../utils/deviceClipboard'

/** 设备端轮询间隔：1.5s 是「几乎同步」和「别把 adb 刷爆」之间的折中（一次往返约 300~500ms） */
const DEVICE_POLL_MS = 1500
/** 预览里最多留多少字：侧栏就那么点宽，留全量没有意义 */
const PREVIEW_CHARS = 240

export function useClipboardSync({ serial, enabled }) {
  const active = computed(() => !!enabled.value && !!serial.value)

  /** 最近一次同步的内容（截断后给侧栏显示） */
  const preview = ref('')
  const previewFull = ref('')
  /** 最近一次同步的方向：device（设备→本机）/ local（本机→设备） */
  const lastFrom = ref('')
  const lastAt = ref(0)
  const error = ref('')
  /** 一次性提示：中文不能注入、浏览器不给写剪贴板之类 */
  const notice = ref('')
  /** 浏览器不允许后台读本机剪贴板：此时只剩「页面内复制」和手动发送 */
  const localBlocked = ref(false)
  const pulling = ref(false)
  const pushing = ref(false)
  /** 侧栏用它显示「同步中」 */
  const busy = computed(() => pulling.value || pushing.value)

  let timer = null
  /** 设备端 / 本机端各自最后处理过的内容，用来去重 */
  let deviceSeen = ''
  let localSeen = ''
  let unsubscribe = null

  function remember(text, from) {
    previewFull.value = text
    preview.value = text.length > PREVIEW_CHARS ? `${text.slice(0, PREVIEW_CHARS)}…` : text
    lastFrom.value = from
    lastAt.value = Date.now()
  }

  /** 设备 → 本机 */
  async function pull({ force = false } = {}) {
    if (!active.value || pulling.value) return
    pulling.value = true
    try {
      const r = await api.clipboardRead(serial.value)
      error.value = ''
      const text = String(r?.text ?? '')
      if (!text) return
      if (!force && text === deviceSeen) return
      deviceSeen = text
      // 写进本机剪贴板后，本机这侧的内容就是它了，别再当成「用户新复制」推回去
      localSeen = text
      remember(text, 'device')
      notice.value = ''
      const ok = await copyText(text)
      if (!ok) notice.value = '浏览器不允许写本机剪贴板，点下面的「复制」手动取一下'
    } catch (err) {
      error.value = err.message || String(err)
    } finally {
      pulling.value = false
    }
  }

  /** 本机 → 设备 */
  async function push(text, { manual = false, force = false } = {}) {
    if (!active.value || pushing.value) return false
    const value = String(text ?? '')
    if (!value) return false
    if (!force && value === localSeen) return false
    localSeen = value
    remember(value, 'local')
    if (!isAsciiText(value)) {
      notice.value = '这段文本含中文 / emoji：Android 只允许把 ASCII 注入输入框，请在设备上手动粘贴'
      return false
    }
    pushing.value = true
    try {
      const r = await api.clipboardWrite(serial.value, value)
      error.value = ''
      notice.value = manual ? '已发送到设备当前输入框' : ''
      return !!r?.ok
    } catch (err) {
      error.value = err.message || String(err)
      if (manual) notice.value = ''
      return false
    } finally {
      pushing.value = false
    }
  }

  /** 轮询本机剪贴板：浏览器要「已授权 + 页面有焦点」才给读，读不到就退化成手动 */
  async function pollLocal() {
    if (!active.value || pushing.value || localBlocked.value) return
    if (!navigator.clipboard?.readText) {
      localBlocked.value = true
      return
    }
    // 没焦点时浏览器一定拒绝，别白白触发一次权限提示
    if (typeof document !== 'undefined' && !document.hasFocus()) return
    try {
      const text = await navigator.clipboard.readText()
      if (text) await push(text)
    } catch {
      // 用户没点「允许」/ 浏览器不给后台读：不再重试，改由页面内复制事件和手动按钮兜
      localBlocked.value = true
    }
  }

  /** 手动按钮：在用户手势里重新申请读剪贴板权限（内容没变也允许重发一次） */
  async function readLocalNow() {
    localBlocked.value = false
    if (!navigator.clipboard?.readText) throw new Error('当前浏览器不支持读取剪贴板')
    const text = await navigator.clipboard.readText()
    if (!text) throw new Error('本机剪贴板里没有文本')
    const sent = await push(text, { manual: true, force: true })
    if (!sent && notice.value) throw new Error(notice.value)
    if (!sent) throw new Error(error.value || '发送失败')
    return text
  }

  function tick() {
    // 页面在后台时不用同步：既看不到预览，写本机剪贴板也会因为没焦点而失败
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
    pull()
    pollLocal()
  }

  function start() {
    if (timer) return
    deviceSeen = ''
    localSeen = ''
    error.value = ''
    notice.value = ''
    // 页面内的复制（代码 / 坐标 / 颜色）不经过剪贴板权限，直接推给设备
    unsubscribe = onClipboardCopy((text) => push(text, { manual: false }))
    pull({ force: true })
    timer = setInterval(tick, DEVICE_POLL_MS)
  }

  function stop() {
    if (timer) clearInterval(timer)
    timer = null
    if (unsubscribe) unsubscribe()
    unsubscribe = null
  }

  function reset() {
    preview.value = ''
    previewFull.value = ''
    lastFrom.value = ''
    lastAt.value = 0
    error.value = ''
    notice.value = ''
  }

  watch(active, (on) => {
    stop()
    if (on) start()
    else reset()
  }, { immediate: true })

  onBeforeUnmount(stop)

  return {
    active,
    preview,
    previewFull,
    lastFrom,
    lastAt,
    error,
    notice,
    localBlocked,
    busy,
    pull,
    push,
    readLocalNow,
  }
}
