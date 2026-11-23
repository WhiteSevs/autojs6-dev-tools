/**
 * 设备剪贴板（USB 直连引擎）。
 *
 * 命令拼装与 Parcel 解析都在 src/utils/deviceClipboard.js，和服务端那份完全一致；
 * 这里只负责「把命令丢给 WebUSB 的 adb 通道，拿回文本」。
 */
import { clipboardReadCommands, isAsciiText, parseClipboardDump, pasteChunks } from '../../utils/deviceClipboard.js'
import { exec } from './adb.js'
import { getCachedInfo } from './info.js'

/** 读取设备剪贴板文本（没有内容时返回空串） */
export async function read(serial) {
  // 事务号随 Android 版本变：先按设备自报的 SDK 挑，解析报错再往前退
  const commands = clipboardReadCommands(getCachedInfo(serial)?.sdk)
  let failure = null
  for (const command of commands) {
    const { text } = await exec(serial, command, { timeout: 10000 })
    try {
      return { ok: true, text: parseClipboardDump(text).text }
    } catch (err) {
      failure = err
    }
  }
  throw failure || new Error('读取设备剪贴板失败')
}

/** 把文本注入设备当前输入框（等价于「粘贴」，但只对 ASCII 有效） */
export async function write(serial, text) {
  // `input text` 走 KeyCharacterMap，非 ASCII 直接抛 NullPointerException，不如提前拦住
  if (!isAsciiText(text)) throw new Error('设备只接受 ASCII 注入：中文 / emoji 请在设备上手动粘贴')
  const chunks = pasteChunks(text)
  for (const command of chunks) {
    const { code, text: out } = await exec(serial, command, { timeout: 20000 })
    const message = String(out || '').trim()
    if (code !== 0 || /^Error:/im.test(message)) throw new Error(firstLine(message) || '注入文本失败')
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
