/**
 * 控件树：`uiautomator dump` 的 XML → 树模型 → AutoJs6 选择器代码。
 *
 * 放在前端解析而不是服务端，是因为两条连接引擎（ADB 命令 / USB 直连）都要用同一份逻辑 ——
 * 服务端再写一遍迟早会和这边漂移（设备信息那两份解析已经吃过这个亏）。
 *
 * 这里全是纯函数，不碰 DOM 以外的任何东西，方便单独验证。
 */

/** bounds="[x1,y1][x2,y2]"，坐标是设备物理像素，和本工具的选区坐标系一致 */
const BOUNDS_RE = /\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/

const has = (v) => v != null && v !== ''

/** 类名取最后一段：android.widget.FrameLayout → FrameLayout */
function shortClassName(full) {
  const s = String(full || '')
  const i = s.lastIndexOf('.')
  return i >= 0 ? s.slice(i + 1) : s
}

/** resource-id 取 `包名:id/名字` 里的名字 —— AutoJs6 的 id() 也是按后缀匹配的 */
function idName(full) {
  const s = String(full || '')
  if (!s) return ''
  const i = s.indexOf(':id/')
  return i >= 0 ? s.slice(i + 4) : s.slice(s.lastIndexOf('/') + 1)
}

/**
 * 解析 dump 出来的 XML。
 * 返回 { ok, nodes, root, count, maxDepth, bytes }，nodes[0] 是根节点，children 里存下标。
 */
export function parseHierarchyXml(xml) {
  const raw = String(xml || '')
  if (!raw.trim()) throw new Error('控件树为空：设备没有返回任何内容')

  // uiautomator 会先打一行 "UI hierchary dumped to: /data/local/tmp/xxx.xml"，
  // 命令里还可能混着别的输出，一律从第一个 < 开始截
  const start = raw.indexOf('<')
  if (start < 0) throw new Error(`返回内容里没有 XML：${raw.slice(0, 120)}`)
  const source = raw.slice(start)

  let doc
  try {
    doc = new DOMParser().parseFromString(source, 'text/xml')
  } catch (err) {
    throw new Error(`XML 解析失败：${err.message}`)
  }
  if (!doc || !doc.documentElement || doc.documentElement.nodeName === 'parsererror') {
    throw new Error('XML 解析失败：内容不是合法的控件树（可能被截断）')
  }

  const all = doc.getElementsByTagName('node')
  if (!all.length) throw new Error('控件树里没有节点：当前界面可能是自绘的（Flutter / 游戏 / 视频）')

  /**
   * 按文档顺序建表（getElementsByTagName 天然是先序，父节点一定排在子节点前面）。
   * 顺序必须和 dump 里的一致：`className("X").find()[n]` 这条兜底选择器按的就是文档顺序，
   * 一旦打乱，生成的序号就会点错控件。
   */
  const nodes = []
  const byEl = new Map()
  let maxDepth = 0

  for (let i = 0; i < all.length; i++) {
    const el = all[i]
    const parentEl = el.parentNode
    const hasParent = !!parentEl && parentEl.nodeName === 'node'
    const parent = hasParent ? (byEl.has(parentEl) ? byEl.get(parentEl) : -1) : -1
    const depth = parent >= 0 ? nodes[parent].depth + 1 : 0
    const order = hasParent ? directChildren(parentEl).indexOf(el) : 0
    nodes.push(makeNode(el, parent, depth, order))
    byEl.set(el, i)
    if (parent >= 0) nodes[parent].children.push(i)
    if (depth > maxDepth) maxDepth = depth
  }

  return {
    ok: true,
    nodes,
    root: 0,
    count: nodes.length,
    maxDepth,
    bytes: source.length,
  }
}

/** 只取直接子 node，不吞掉孙子节点 */
function directChildren(el) {
  const out = []
  for (let i = 0; i < el.childNodes.length; i++) {
    const c = el.childNodes[i]
    if (c.nodeType === 1 && c.nodeName === 'node') out.push(c)
  }
  return out
}

function makeNode(el, parent, depth, order) {
  const attr = (name) => (el.getAttribute(name) || '').trim()
  const b = BOUNDS_RE.exec(attr('bounds'))
  let bounds = { x: 0, y: 0, w: 0, h: 0 }
  if (b) {
    const x1 = Number(b[1])
    const y1 = Number(b[2])
    const x2 = Number(b[3])
    const y2 = Number(b[4])
    bounds = { x: x1, y: y1, w: Math.max(0, x2 - x1), h: Math.max(0, y2 - y1) }
  }
  const fullCls = attr('class')
  const resId = attr('resource-id')
  const text = attr('text')
  const desc = attr('content-desc')
  return {
    parent,
    depth,
    order: order ?? (Number(attr('index')) || 0),
    index: Number(attr('index')) || order || 0,
    cls: fullCls,
    short: shortClassName(fullCls) || 'node',
    pkg: attr('package'),
    id: resId,
    idName: idName(resId),
    text,
    desc,
    bounds,
    cx: bounds.x + Math.round(bounds.w / 2),
    cy: bounds.y + Math.round(bounds.h / 2),
    area: bounds.w * bounds.h,
    clickable: attr('clickable') === 'true',
    longClickable: attr('long-clickable') === 'true',
    scrollable: attr('scrollable') === 'true',
    checkable: attr('checkable') === 'true',
    checked: attr('checked') === 'true',
    enabled: attr('enabled') !== 'false',
    focused: attr('focused') === 'true',
    selected: attr('selected') === 'true',
    password: attr('password') === 'true',
    // dump 里没有 editable 属性，只能按类名判：输入框的行为（setText）和按钮完全不同
    editable: attr('editable') === 'true' || /EditText|AutoCompleteTextView/i.test(fullCls),
    children: [],
  }
}

/* ------------------------------ 展示 ------------------------------ */

/** 节点在树里的一行摘要：优先文本，其次描述，最后什么都没有 */
export function nodeLabel(node) {
  if (!node) return ''
  // 密码框不吐明文，避免把口令显示在页面上、也避免被复制进脚本
  if (node.password) return node.text ? '••••' : ''
  return node.text || node.desc || ''
}

/** 一行里最值得看的那部分：类名 + id + 文本 */
export function nodeTitle(node) {
  if (!node) return ''
  const parts = [node.short]
  if (node.idName) parts.push(`#${node.idName}`)
  const label = nodeLabel(node)
  if (label) parts.push(label)
  return parts.join(' ')
}

/**
 * 拍平成「当前可见的行」，靠展开状态决定谁露出来。
 * 树动辄上千节点，只渲染可见行比一次性建上千个 DOM 便宜得多。
 */
export function visibleRows(nodes, expanded) {
  const rows = []
  if (!nodes?.length) return rows
  const walk = (i, depth) => {
    const node = nodes[i]
    if (!node) return
    const hasKids = node.children.length > 0
    const open = hasKids && expanded.has(i)
    rows.push({ i, node, depth, hasKids, open })
    if (open) for (const c of node.children) walk(c, depth + 1)
  }
  walk(0, 0)
  return rows
}

/** 默认展开前几层：全折叠看不出结构，全展开在复杂页面上直接卡住 */
export function defaultExpanded(nodes, maxDepth = 2) {
  const set = new Set()
  for (let i = 0; i < (nodes?.length || 0); i++) {
    if (nodes[i].depth < maxDepth) set.add(i)
  }
  return set
}

/** 从根到该节点的下标链，画布上用来画父子虚线框 */
export function ancestorChain(nodes, i) {
  const out = []
  let cur = nodes?.[i]?.parent ?? -1
  while (cur >= 0 && out.length < 64) {
    out.push(cur)
    cur = nodes[cur].parent
  }
  return out
}

/**
 * 命中最深的那个节点（面积最小的包含者）—— 就是 devtools「检查元素」的语义。
 * 跳过 0 尺寸节点：它们看不见也点不到，命中它们没有意义。
 */
export function hitTest(nodes, x, y) {
  if (!nodes?.length) return -1
  let best = -1
  let bestArea = Infinity
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]
    if (n.area <= 0) continue
    if (x < n.bounds.x || y < n.bounds.y) continue
    if (x >= n.bounds.x + n.bounds.w || y >= n.bounds.y + n.bounds.h) continue
    // 用 <= ：父子节点经常是完全相同的 bounds（游戏 / Unity 容器层层包着），
    // 这时要选文档顺序靠后的那个 —— 它就是画在最上层、用户真正看到的那一个
    if (n.area <= bestArea) {
      bestArea = n.area
      best = i
    }
  }
  return best
}

/* ------------------------------ 选择器 ------------------------------ */

const count = (nodes, pred) => {
  let n = 0
  for (const node of nodes) if (pred(node)) n++
  return n
}

/**
 * 生成候选选择器，按稳健度从高到低。
 * `matches` 是「这条选择器在当前这棵树上命中几个」—— 唯一命中才算靠谱，
 * 这是不用跑脚本就能校验选择器的关键（见 buildNodeCode 的注释）。
 */
export function buildSelectors(node, nodes) {
  if (!node || !nodes?.length) return []
  const out = []
  const push = (kind, label, hint, cond, pred) => {
    if (!cond) return
    out.push({ kind, label, hint, cond, matches: count(nodes, pred || (() => false)) })
  }

  const q = (s) => JSON.stringify(s)

  if (node.idName) {
    push('id', 'resource-id', '首选：唯一时最稳', `id(${q(node.idName)})`, (n) => n.idName === node.idName)
  }
  if (node.text && !node.password) {
    push('text', '文本', '文本唯一时可用，多语言界面会失效', `text(${q(node.text)})`, (n) => n.text === node.text)
  }
  if (node.desc) {
    push('desc', '描述', '图标按钮通常只有描述', `desc(${q(node.desc)})`, (n) => n.desc === node.desc)
  }
  if (node.text && !node.password) {
    push(
      'classText',
      '类名 + 文本',
      '多一个条件，减少误命中',
      `className(${q(node.cls)}).text(${q(node.text)})`,
      (n) => n.cls === node.cls && n.text === node.text,
    )
  }
  if (node.desc) {
    push(
      'classDesc',
      '类名 + 描述',
      '同上，用描述限定',
      `className(${q(node.cls)}).desc(${q(node.desc)})`,
      (n) => n.cls === node.cls && n.desc === node.desc,
    )
  }
  // 类名 + 同级序号：没有任何文本 / id 的纯图标控件只能走这条
  const sameClass = nodes.filter((n) => n.cls === node.cls)
  const nth = sameClass.findIndex((n) => n === node)
  push('classIndex', '类名 + 序号', '脆弱：页面结构一变就错位', `className(${q(node.cls)}).find()[${Math.max(0, nth)}]`, (n) => n.cls === node.cls)

  return out
}

/** 挑一条最稳的：从前往后第一个唯一命中的；都不唯一就退回命中最多的那条 */
export function pickSelector(node, nodes) {
  const list = buildSelectors(node, nodes)
  if (!list.length) return null
  return list.find((s) => s.matches === 1) || list[0]
}

/**
 * 生成可直接粘进 AutoJs6 的代码。
 * 关键点：Node 型选择器找不到时要有兜底 —— 真机上手最怕的是脚本静默失败，
 * 所以默认补一个坐标点击分支（坐标永远能用，只是界面一变就点偏）。
 */
export function buildNodeCode(node, nodes, selector) {
  if (!node) return ''
  const s = selector || pickSelector(node, nodes)
  const label = `${node.short}${nodeLabel(node) ? ` · ${nodeLabel(node)}` : ''}`
  const fallback = `click(${node.cx}, ${node.cy}); // 控件没找到时退化成坐标点击`
  const action = node.editable
    ? 'n.setText("文本");'
    : node.scrollable
      ? 'n.scrollForward();'
      : 'n.click();'

  if (!s) {
    return `// ${label}\n// 这个控件没有 id / 文本 / 描述，只能按坐标点击\n${fallback}`
  }

  return [
    `// ${label}`,
    `const n = ${s.cond}.findOne(3000);`,
    'if (n) {',
    `    ${action}`,
    '} else {',
    `    ${fallback}`,
    '}',
  ].join('\n')
}

/** 选择器没命中时的说明，直接给到 UI 上，省得用户以为是自己写错了 */
export function selectorVerdict(sel) {
  if (!sel) return { level: 'warn', text: '没有可用条件，只能按坐标点击' }
  if (sel.matches === 1) return { level: 'ok', text: '唯一命中，是可靠的选择器' }
  if (sel.matches === 0) return { level: 'warn', text: '当前控件树里没有命中（可能被 --compressed 精简掉了）' }
  return { level: 'warn', text: `命中 ${sel.matches} 个，建议再加一个条件限定` }
}

/* ------------------------------ 失败解释 ------------------------------ */

/**
 * 抓不到树时把设备的话翻成人话。
 * 放在前端，是因为两条引擎拿到的 log 长得一样，报错也应该一模一样。
 */
export function explainDumpFailure(log) {
  const raw = String(log || '').trim()
  if (/could not get idle state|not idle|timeout/i.test(raw)) {
    return '界面一直在动（动画 / 视频 / 列表还在滚），uiautomator 等不到静止状态：停在一个不再变化的界面再抓一次'
  }
  if (/permission denied|security exception/i.test(raw)) {
    return '设备拒绝了这次抓取：部分 ROM 需要开启「USB 调试（安全设置）」或允许模拟点击'
  }
  if (/no such file|not found/i.test(raw)) {
    return '没有生成层级文件：这台设备的 uiautomator 可能被系统裁剪或禁用了'
  }
  const tail = raw ? raw.split('\n').slice(-2).join(' ').slice(0, 160) : '设备没有返回内容'
  return `没有拿到控件树：${tail}。如果当前是 Flutter / 游戏 / 视频这类自绘界面，控件树里本来就没有内容，改用坐标点击更实在`
}

/* ------------------------------ 焦点窗口 ------------------------------ */

/**
 * 解析 `dumpsys window | grep mCurrentFocus` 的输出，拿到当前包名与 Activity。
 * 只是给用户一个「我现在在哪个页面」的判断依据，取不到就算了，不影响控件树。
 */
export function parseFocus(text) {
  const raw = String(text || '')
  const result = { package: '', activity: '', window: '' }

  const focus = raw.match(/mCurrentFocus=Window\{[0-9a-f]+\s+\S+\s+([^}\s]+)\}/i)
  if (focus) {
    result.window = focus[1]
    const slash = focus[1].indexOf('/')
    if (slash > 0) {
      result.package = focus[1].slice(0, slash)
      const act = focus[1].slice(slash + 1)
      result.activity = act.startsWith('.') ? `${result.package}${act}` : act
    } else {
      result.package = focus[1]
    }
  }
  if (!result.package) {
    const app = raw.match(/mFocusedApp=ActivityRecord\{[0-9a-f]+\s+\S+\s+([^}\s]+)\}/i)
    if (app) {
      const slash = app[1].indexOf('/')
      if (slash > 0) {
        result.package = app[1].slice(0, slash)
        const act = app[1].slice(slash + 1)
        result.activity = act.startsWith('.') ? `${result.package}${act}` : act
      }
    }
  }
  return result
}

/* ------------------------------ 给 UI 的小工具 ------------------------------ */

export function boundsText(node) {
  if (!node) return ''
  const b = node.bounds
  return `[${b.x},${b.y},${b.w},${b.h}]`
}

export function nodeFlags(node) {
  if (!node) return []
  const flags = []
  if (node.clickable) flags.push('clickable')
  if (node.scrollable) flags.push('scrollable')
  if (node.longClickable) flags.push('long-clickable')
  if (node.checkable) flags.push(node.checked ? 'checked' : 'checkable')
  if (node.selected) flags.push('selected')
  if (node.focused) flags.push('focused')
  if (node.password) flags.push('password')
  if (!node.enabled) flags.push('disabled')
  return flags
}

/** 统计：给抽屉头部显示「多少节点、多深、多少个可点击」 */
export function treeStats(nodes) {
  let clickable = 0
  let withId = 0
  let withText = 0
  let maxDepth = 0
  for (const n of nodes || []) {
    if (n.clickable) clickable++
    if (n.idName) withId++
    if (n.text || n.desc) withText++
    if (n.depth > maxDepth) maxDepth = n.depth
  }
  return { count: nodes?.length || 0, clickable, withId, withText, maxDepth }
}

/* ------------------------------ 窗口清单 ------------------------------ */

/**
 * 解析 `dumpsys window windows` 里被 grep 出来的那几行，得到所有窗口。
 *
 * 为什么需要它：`uiautomator dump` 取的是 getRootInActiveWindow()，**只给活跃窗口**，
 * 分屏另一半、悬浮窗、输入法都不在树里。有了窗口清单才能告诉用户「这块画面属于另一个窗口」，
 * 也才能在点画面时避免把别的窗口的位置错当成树里的某个控件。
 */
export function parseWindows(text) {
  const lines = String(text || '').split('\n')
  const list = []
  let cur = null
  const push = () => {
    if (!cur) return
    const b = cur.frame
    list.push({
      name: cur.name,
      pkg: cur.pkg || cur.name.split('/')[0],
      activity: cur.name.includes('/') ? cur.name.split('/')[1] : '',
      bounds: b,
      area: b ? b.w * b.h : 0,
      visible: cur.visible,
      surface: cur.surface,
      type: cur.type,
      system: /^com\.android\.systemui$/.test(cur.pkg || ''),
    })
    cur = null
  }

  for (const line of lines) {
    const head = /Window #\d+ Window\{\w+ \S+ ([^}]+)\}/.exec(line)
    if (head) {
      push()
      cur = { name: head[1].trim(), pkg: '', frame: null, visible: true, surface: false, type: '' }
      continue
    }
    if (!cur) continue
    const pkg = /pkg = (\S+)/.exec(line)
    if (pkg && !cur.pkg) cur.pkg = pkg[1]
    if (!cur.type) {
      const ty = /\bty=(\w+)/.exec(line)
      if (ty) cur.type = ty[1]
    }
    if (/mViewVisibility=0x8|mViewVisibility=0x4/.test(line)) cur.visible = false
    if (/mPolicyVisibility=false/.test(line)) cur.visible = false
    if (/mHasSurface=true/.test(line)) cur.surface = true
    if (!cur.frame) {
      const f = /frame=\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/.exec(line)
      if (f) {
        const x1 = Number(f[1])
        const y1 = Number(f[2])
        cur.frame = { x: x1, y: y1, w: Math.max(0, Number(f[3]) - x1), h: Math.max(0, Number(f[4]) - y1) }
      }
    }
  }
  push()
  return list
}

/**
 * 只认这些窗口类型：真正的「另一个 App 的界面」。
 * 系统栏、手势条、壁纸、放大镜、无障碍覆盖层全都不算 —— 它们要么是系统装饰，
 * 要么根本不可能出现在控件树里，画出来只会把画面糊满。
 */
const NOTABLE_TYPES = new Set([
  'BASE_APPLICATION',
  'APPLICATION',
  'APPLICATION_OVERLAY',
  'PRIVATE_APPLICATION_OVERLAY',
  'SYSTEM_ALERT',
  'INPUT_METHOD',
  'SUBDIALOG',
  'APPLICATION_PANEL',
  'APPLICATION_ATTACHED_DIALOG',
])

/** 太细的条不算窗口（侧边悬浮球、手势条这类 75px 宽的东西） */
const MIN_SIDE = 90

/**
 * 值得提示的「别的窗口」：可见、有 surface、类型和尺寸都像话、不是系统栏、也不是当前活跃那个。
 * 正常全屏应用这里会是空数组；分屏 / 悬浮窗 / 输入法弹出来时才会有货。
 */
export function notableWindows(windows, focusedName, rootBounds) {
  return (windows || []).filter((w) => {
    if (!w.visible || !w.surface || w.system) return false
    if (w.name === focusedName) return false
    if (!NOTABLE_TYPES.has(w.type)) return false
    const b = w.bounds
    if (!b || b.w < MIN_SIDE || b.h < MIN_SIDE) return false
    // 和已经抓到的窗口一样大 = 就是它自己（mCurrentFocus 名字对不上时的兜底）
    if (rootBounds && Math.abs(b.w - rootBounds.w) <= 2 && Math.abs(b.h - rootBounds.h) <= 2) return false
    return true
  })
}

/** 点是否落在某个窗口里（用来判断「这块画面不属于当前控件树」） */
export function windowAt(windows, x, y) {
  for (const w of windows || []) {
    const b = w.bounds
    if (!b) continue
    if (x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h) return w
  }
  return null
}

/* ------------------------------ 快照对比 ------------------------------ */

/**
 * 节点的「身份」：同类同位置同文本就算同一个控件。
 * 只用于两次 dump 的集合比对，不追求严谨（滚动一下位置就会变，但那本来就该算「变了」）。
 */
export function nodeSignature(node) {
  const b = node.bounds
  return `${node.idName}|${node.text}|${node.desc}|${node.cls}|${b.x},${b.y},${b.w},${b.h}`
}

/**
 * 对比两份快照：谁多了、谁没了。
 * 用来回答一个很实际的问题 —— 「页面到底切没切？」，不用两只眼睛逐行扫树。
 */
export function diffTrees(prevNodes, nextNodes, limit = 6) {
  if (!prevNodes?.length || !nextNodes?.length) return null
  const prev = new Set(prevNodes.map(nodeSignature))
  const next = new Set(nextNodes.map(nodeSignature))
  const added = []
  const removed = []
  for (const n of nextNodes) {
    if (!prev.has(nodeSignature(n)) && added.length < limit) added.push(nodeBrief(n))
  }
  for (const n of prevNodes) {
    if (!next.has(nodeSignature(n)) && removed.length < limit) removed.push(nodeBrief(n))
  }
  let addedCount = 0
  let removedCount = 0
  for (const n of nextNodes) if (!prev.has(nodeSignature(n))) addedCount++
  for (const n of prevNodes) if (!next.has(nodeSignature(n))) removedCount++
  return { addedCount, removedCount, added, removed }
}

/** 一行摘要，给对比列表用 */
function nodeBrief(n) {
  const label = n.password ? '••••' : n.text || n.desc || ''
  return `${n.short}${n.idName ? `#${n.idName}` : ''}${label ? ` ${label}` : ''}`.slice(0, 48)
}

/**
 * 节点是否画到了窗口外面（负坐标 / 超出宽高）。
 * 布局出问题时这类节点最可疑，标出来比在树里找它们容易多了。
 */
export function isOutOfBounds(node, width, height) {
  if (!node || !width || !height || node.area <= 0) return false
  const b = node.bounds
  return b.x < 0 || b.y < 0 || b.x + b.w > width + 1 || b.y + b.h > height + 1
}
