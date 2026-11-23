/**
 * 设备剪贴板：读 / 写都只能落在 adb shell 上，所以命令拼装与返回结果解析放在这里，
 * 服务端（ADB 命令引擎）和浏览器端（USB 直连）共用同一份 ——
 * 否则同一段文本在两条引擎下会解析出不同结果，更别说互相校验了。
 *
 * 为什么读要走 `service call`：Android 从 10 起裁剪了剪贴板的后门，
 * `cmd clipboard` 在绝大多数 ROM 上是 "No shell command implementation"，
 * `dumpsys clipboard` 也只剩空壳。真正还能用的只有直接调 IClipboard 的 binder 事务，
 * 而 shell（uid 2000）恰好保有读权限 —— 这是目前唯一不装辅助 App 的读法。
 *
 * 为什么写不能走 `service call`：setPrimaryClip 的第一个参数是 ClipData（一个复杂的 Parcelable），
 * `service call` 只能塞 i32 / i64 / s16 这类标量，拼不出 ClipData。所以「本机 → 设备」
 * 只能退化成把文本当按键注入当前输入框（见 pasteChunks），和 scrcpy 的粘贴是同一套思路。
 */

/** 单条 shell 命令里塞多少字符：太长会被设备 shell 截断，太短又会把往返次数堆起来 */
const CHUNK_CHARS = 1200

/**
 * IClipboard 的事务号（getPrimaryClip）随 Android 版本变，而且没有稳定 API。
 * 这里按 SDK 由新到旧给一组候选，调用方拿到异常（拼错参数时 binder 会回异常）就试下一条。
 * 对应关系来自 frameworks/base/core/java/android/content/IClipboard.aidl 的历史版本。
 */
export function clipboardReadCommands(sdk) {
  const level = Number(sdk) || 0
  const caller = 'com.android.shell'
  const list = []
  // Android 12+：getPrimaryClip(String pkg, int userId)
  if (!level || level >= 31) list.push(`service call clipboard 4 s16 "${caller}" i32 0`)
  // Android 10 / 11：同一个方法，事务号往前挪了一位
  if (level >= 29) list.push(`service call clipboard 3 s16 "${caller}" i32 0`)
  // Android 9 / 8 / 7：没有 userId 参数
  list.push(`service call clipboard 3 s16 "${caller}"`)
  list.push(`service call clipboard 2 s16 "${caller}"`)
  return [...new Set(list)]
}

/**
 * 把 `service call` 打印的 Parcel 十六进制转回字节。
 * dump 里每个 8 位十六进制数是一个 int32 的「值」，而内存里是小端存放，
 * 所以要逐字反转字节序，否则中文（UTF-8 多字节）会解成乱码。
 */
function parcelBytes(raw) {
  const bytes = []
  for (const line of String(raw || '').split('\n')) {
    const m = line.match(/^0x([0-9a-f]{8}):((?:\s+[0-9a-f]{8})+)/i)
    if (!m) continue
    for (const word of m[2].trim().split(/\s+/)) {
      if (word.length !== 8) continue
      for (let i = 3; i >= 0; i--) bytes.push(parseInt(word.slice(i * 2, i * 2 + 2), 16))
    }
  }
  return Uint8Array.from(bytes)
}

const readInt = (bytes, at) =>
  bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)

/** 剪贴板文本里允许出现的控制字符只有换行 / 回车 / 制表符，其余一律当成「不是文本」 */
function printable(text) {
  if (!text) return false
  return !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\ufffd]/.test(text)
}

function decodeUtf8(bytes, start, length) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(start, start + length))
  } catch {
    return null
  }
}

function decodeUtf16(bytes, start, chars) {
  let out = ''
  for (let i = 0; i < chars; i++) {
    const unit = bytes[start + i * 2] | (bytes[start + i * 2 + 1] << 8)
    // 落单的代理项说明对齐错了，直接判失败
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = bytes[start + i * 2 + 2] | (bytes[start + i * 2 + 3] << 8)
      if (!(next >= 0xdc00 && next <= 0xdfff)) return null
      out += String.fromCharCode(unit)
      continue
    }
    if (unit >= 0xdc00 && unit <= 0xdfff) return null
    out += String.fromCharCode(unit)
  }
  return out
}

/**
 * 在 Parcel 里扫出所有「长度 + 字符」的字符串。
 *
 * ClipData 的字段顺序各版本都在变（Android 13 起 label / 文本还从 UTF-16 换成了 UTF-8 存储），
 * 照着某一版写死下标的话，换个系统版本就全错。所以这里不认字段，只认字符串：
 * 扫出候选后按「最后一个 MIME 类型之后的、最长的可读文本」挑，即 ClipData 的 item 正文。
 */
function scanStrings(bytes) {
  const found = []
  for (let at = 0; at + 4 <= bytes.length; at += 4) {
    const count = readInt(bytes, at)
    if (count <= 0) continue

    // 8 位字符（Android 13+ 的 label / 正文）：length 是字节数，末尾按 4 字节补齐
    if (count <= bytes.length && at + 4 + count <= bytes.length) {
      const text = decodeUtf8(bytes, at + 4, count)
      if (text && printable(text)) found.push({ at, text, kind: 'u8' })
    }
    // 16 位字符（MIME 类型、旧版本的正文）：length 是字符数
    if (count <= (bytes.length - at - 4) / 2) {
      const text = decodeUtf16(bytes, at + 4, count)
      if (text && printable(text)) found.push({ at, text, kind: 'u16' })
    }
  }
  return found
}

const MIME_RE = /^[a-z][a-z0-9.+-]*\/[a-z0-9.+-]+$/i

/**
 * 解析 `service call clipboard` 的输出。
 * 返回 { text }：没有剪贴板内容时 text 为空串；binder 抛异常时抛出可读的错误。
 */
export function parseClipboardDump(raw) {
  const text = String(raw || '')
  if (/No shell command implementation/i.test(text)) {
    throw new Error('这台设备没有开放剪贴板 shell 接口')
  }
  const bytes = parcelBytes(text)
  // 空剪贴板时 dump 只有一行 `Result: Parcel( 00000000 00000000 ... )`，没有偏移前缀
  if (!bytes.length) return { text: '' }

  const code = readInt(bytes, 0)
  if (code !== 0) {
    // 异常体：紧跟一个 string16 的错误信息
    const chars = bytes.length >= 8 ? readInt(bytes, 4) : 0
    const message =
      chars > 0 && chars < 4096 && bytes.length >= 8 + chars * 2
        ? decodeUtf16(bytes, 8, chars) || ''
        : ''
    throw new Error(message ? `读取设备剪贴板失败：${message}` : '读取设备剪贴板失败')
  }

  const found = scanStrings(bytes)
  if (!found.length) return { text: '' }

  // MIME 类型在 ClipDescription 里，正文在它后面；用第一个 MIME 当分界，
  // 这样 label（应用名 / 脚本名）和各种前缀字段都会被甩掉。
  // 取「第一个」而不是「最后一个」是防一种情况：用户复制的文本本身就是 "text/plain"。
  const firstMime = found.filter((s) => MIME_RE.test(s.text)).reduce((min, s) => Math.min(min, s.at), Infinity)
  const pool = found.filter((s) => s.at > firstMime && s.text.length)
  const candidates = pool.length ? pool : found.filter((s) => !MIME_RE.test(s.text))
  if (!candidates.length) return { text: '' }

  // 同一段文本常会被重复写在 htmlText / items 里，取最长的那份即可（它们内容相同）
  let best = candidates[0]
  for (const s of candidates) if (s.text.length > best.text.length) best = s
  return { text: best.text }
}

/** 单引号包起来交给设备 shell：只有 `'` 需要特殊处理 */
function quote(value) {
  return `'${String(value).split("'").join(`'\\''`)}'`
}

/** `input text` 只认 ASCII：中文 / emoji 会被 KeyCharacterMap 直接丢掉，调用方据此提前提示 */
export function isAsciiText(text) {
  return /^[^\u0080-\uffff]*$/.test(String(text || ''))
}

/**
 * 把文本变成「注入当前输入框」的 shell 命令（Android 没有 adb 写剪贴板的通路，这是唯一等价物）。
 * 换行拆成 KEYCODE_ENTER，空格保留在引号里，超长文本按 CHUNK_CHARS 切成多条命令，
 * 避免单条 adb shell 命令行过长被截断。
 */
export function pasteChunks(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n')
  const steps = []
  lines.forEach((line, index) => {
    if (index > 0) steps.push('input keyevent 66')
    if (!line) return
    // 空格不用换成 %s：整段已经被单引号包住，设备 shell 不会按空格拆参数
    steps.push(`input text ${quote(line)}`)
  })

  const chunks = []
  let current = ''
  for (const step of steps) {
    if (current && current.length + step.length + 2 > CHUNK_CHARS) {
      chunks.push(current)
      current = ''
    }
    current = current ? `${current}; ${step}` : step
  }
  if (current) chunks.push(current)
  return chunks
}
