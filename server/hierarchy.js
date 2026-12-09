/**
 * 控件树：一次 shell 往返把「界面层级 + 当前焦点窗口 + 窗口清单」一起拿回来。
 *
 * 只有 uiautomator dump 这一条现实可行的路：
 *  - dumpsys 只有窗口，没有控件；
 *  - AutoJs6 自己的无障碍服务在脚本进程里，浏览器侧拿不到；
 *  - `uiautomator help` 里只有 dump / events / runtest，**没有按窗口 dump 的参数** ——
 *    它内部取的是 getRootInActiveWindow()，永远只给「当前活跃窗口」。
 *    所以分屏 / 悬浮窗拿不到另一边的控件树，只能把窗口清单（dumpsys）标出来，
 *    让用户知道「这块画面属于另一个窗口，不在这一份树里」。
 *
 * 几个必须照顾到的设备脾气（都踩过）：
 *  - 输出前面混着 "UI hierchary dumped to: ..."，所以用 echo 打标记再分段切；
 *  - 上一次的文件可能还躺在 /data/local/tmp 里，dump 失败时 cat 出来的是旧树 —— 先删；
 *  - dump 要等界面静止，动画 / 视频页面上会拖到好几秒甚至报 "could not get idle state"，
 *    所以就地重试：第 2 次普通、第 3 次 --compressed（能甩掉不可访问的节点，通常就过了）。
 */
import { runAdb } from './adb.js'

const XML_FILE = '/data/local/tmp/aj6_ui.xml'
const LOG_FILE = '/data/local/tmp/aj6_dump.log'

/**
 * 用 `;` 串联而不是 `&&`：dump 失败也要把焦点和窗口信息带回来，好让前端解释原因。
 * 重试写在设备侧的 sh 里而不是在 Node 里循环：省两次 adb 往返，逻辑也短。
 * 前端按下面 4 个标记切段，改这里时两边要一起改。
 */
export const DUMP_CMD = [
  `F=${XML_FILE}; L=${LOG_FILE}`,
  'rm -f $F $L',
  'uiautomator dump $F >>$L 2>&1',
  'if [ ! -s $F ]; then sleep 1; echo AJ6_RETRY_1 >>$L; uiautomator dump $F >>$L 2>&1; fi',
  'if [ ! -s $F ]; then sleep 1; echo AJ6_RETRY_2_COMPRESSED >>$L; uiautomator dump $F --compressed >>$L 2>&1; fi',
  "echo '---AJ6-XML---'",
  'cat $F 2>/dev/null',
  "echo '---AJ6-FOCUS---'",
  'dumpsys window | grep -E "mCurrentFocus|mFocusedApp"',
  "echo '---AJ6-WIN---'",
  "dumpsys window windows | grep -E 'Window #|Frames:|frame=|mViewVisibility|mHasSurface|mAttrs=|pkg = '",
  "echo '---AJ6-LOG---'",
  'tail -6 $L 2>/dev/null',
].join('; ')

const XML_MARK = '---AJ6-XML---'
const FOCUS_MARK = '---AJ6-FOCUS---'
const WIN_MARK = '---AJ6-WIN---'
const LOG_MARK = '---AJ6-LOG---'

/** 把输出切成 { log, xml, focusText, windowsText }：log 是 uiautomator 自己的提示 / 报错 */
export function splitDumpOutput(text) {
  const raw = String(text || '').replace(/\r\n/g, '\n')
  const xmlAt = raw.indexOf(XML_MARK)
  if (xmlAt < 0) return { log: raw.trim(), xml: '', focusText: '', windowsText: '' }

  const head = raw.slice(0, xmlAt).trim()
  const afterXml = raw.slice(xmlAt + XML_MARK.length)
  const focusAt = afterXml.indexOf(FOCUS_MARK)
  const xml = (focusAt >= 0 ? afterXml.slice(0, focusAt) : afterXml).trim()
  const afterFocus = focusAt >= 0 ? afterXml.slice(focusAt + FOCUS_MARK.length) : ''

  const winAt = afterFocus.indexOf(WIN_MARK)
  const focusText = (winAt >= 0 ? afterFocus.slice(0, winAt) : afterFocus).trim()
  const afterWin = winAt >= 0 ? afterFocus.slice(winAt + WIN_MARK.length) : ''

  const logAt = afterWin.indexOf(LOG_MARK)
  const windowsText = (logAt >= 0 ? afterWin.slice(0, logAt) : afterWin).trim()
  const logTail = logAt >= 0 ? afterWin.slice(logAt + LOG_MARK.length).trim() : ''

  return { log: [head, logTail].filter(Boolean).join('\n'), xml, focusText, windowsText }
}

/** 重试了几次、最后一次是不是用了 --compressed（前端要如实说明树被精简过） */
export function readAttempts(log) {
  const raw = String(log || '')
  if (/AJ6_RETRY_2_COMPRESSED/.test(raw)) return { attempts: 3, compressed: true }
  if (/AJ6_RETRY_1/.test(raw)) return { attempts: 2, compressed: false }
  return { attempts: 1, compressed: false }
}

/** 读一次控件树（XML 原文交给前端解析，服务端不重复实现一套解析） */
export async function readHierarchy(serial, { timeout = 40000 } = {}) {
  const started = Date.now()
  const r = await runAdb(['-s', serial, 'shell', DUMP_CMD], { timeout })
  const { log, xml, focusText, windowsText } = splitDumpOutput(`${r.text}${r.stderr}`)
  const { attempts, compressed } = readAttempts(log)
  return {
    ok: !!xml,
    code: r.code,
    ms: Date.now() - started,
    bytes: xml.length,
    xml,
    focusText,
    windowsText,
    attempts,
    compressed,
    log,
  }
}
