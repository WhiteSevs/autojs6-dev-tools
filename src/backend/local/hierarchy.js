/**
 * 「USB 直连」引擎的控件树抓取 —— 和 server/hierarchy.js 走同一条 shell 命令。
 *
 * 两条引擎都用 uiautomator，所以这里没有能力差异，不需要像无线调试那样降级。
 * DUMP_CMD 与切段逻辑必须和服务的实现保持一致（改一边记得改另一边）。
 */
import { exec } from './adb.js'
import { DEMO_SERIAL, demoHierarchy } from './demo.js'

const XML_FILE = '/data/local/tmp/aj6_ui.xml'
const LOG_FILE = '/data/local/tmp/aj6_dump.log'

const DUMP_CMD = [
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

function splitDumpOutput(text) {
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

function readAttempts(log) {
  const raw = String(log || '')
  if (/AJ6_RETRY_2_COMPRESSED/.test(raw)) return { attempts: 3, compressed: true }
  if (/AJ6_RETRY_1/.test(raw)) return { attempts: 2, compressed: false }
  return { attempts: 1, compressed: false }
}

export async function hierarchy(serial) {
  if (serial === DEMO_SERIAL) return demoHierarchy()
  const started = Date.now()
  // 三次尝试 + 两次 1s 间隔，慢设备上总时长能到 30s 左右，超时给足
  const { text, code } = await exec(serial, DUMP_CMD, { timeout: 40000 })
  const { log, xml, focusText, windowsText } = splitDumpOutput(text)
  const { attempts, compressed } = readAttempts(log)
  return {
    ok: !!xml,
    code,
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
