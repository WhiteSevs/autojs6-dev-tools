/**
 * 设备剪贴板（服务端 / ADB 命令引擎）。
 *
 * 读：`service call clipboard` 直接调 IClipboard 的 binder 事务（Android 10 起
 *     `cmd clipboard` / `dumpsys clipboard` 都不给内容了，这是唯一不装辅助 App 的读法）。
 * 写：adb 拼不出 setPrimaryClip 需要的 ClipData，所以只能把文本当按键注入当前输入框。
 * 命令拼装与 Parcel 解析放在 src/utils/deviceClipboard.js，和 USB 直连引擎共用一份。
 */
import { clipboardReadCommands, isAsciiText, parseClipboardDump, pasteChunks } from '../src/utils/deviceClipboard.js'

/** 读取设备剪贴板文本（没有内容时返回空串） */
export async function readClipboard(engine, serial) {
  // 事务号随 Android 版本变，先用设备自报的 SDK 挑命令，解析报错再往前退
  const info = await engine.info(serial).catch(() => null)
  const commands = clipboardReadCommands(info?.sdk)
  let failure = null
  for (const command of commands) {
    const { text } = await engine.shellText(serial, command, { timeout: 10000 })
    try {
      return { ok: true, text: parseClipboardDump(text).text }
    } catch (err) {
      failure = err
    }
  }
  throw failure || new Error('读取设备剪贴板失败')
}

/** 把文本注入设备当前输入框（等价于「粘贴」，但只对 ASCII 有效） */
export async function writeClipboard(engine, serial, text) {
  // `input text` 走 KeyCharacterMap，非 ASCII 直接抛 NullPointerException，
  // 与其把那段堆栈丢给用户，不如在这里就拦住并说清楚
  if (!isAsciiText(text)) throw new Error('设备只接受 ASCII 注入：中文 / emoji 请在设备上手动粘贴')
  const chunks = pasteChunks(text)
  for (const command of chunks) {
    const { code, text: out } = await engine.shellText(serial, command, { timeout: 20000 })
    const message = String(out || '').trim()
    // input 出错时多数 ROM 仍然返回 0，只在 stderr 里写一句 Error: ...
    if (code !== 0 || /^Error:/im.test(message)) {
      throw new Error(firstLine(message) || '注入文本失败')
    }
  }
  return { ok: true, mode: 'input', ascii: true, chunks: chunks.length }
}

/** 设备抛的异常自带一坨堆栈，只留第一行给用户看 */
function firstLine(message) {
  const line = String(message || '')
    .split('\n')
    .map((s) => s.trim())
    .find((s) => s && !/^at\s/.test(s))
  return (line || '').slice(0, 160)
}
