<template>
  <section class="node-tree" :style="{ height: `${height}px` }">
    <!-- 拖这条边改高度，高度记在 localStorage 里（和侧栏收起状态一样） -->
    <div class="resize-handle" title="拖动调整高度" @pointerdown="onHandleDown" />

    <header class="tree-head">
      <span class="tree-icon"><el-icon><Share /></el-icon></span>
      <span class="tree-title">控件树</span>
      <el-tag v-if="demo" size="small" type="info" effect="plain" round>演示</el-tag>
      <el-tag v-if="stale" size="small" type="warning" effect="plain" round>历史</el-tag>
      <span v-if="focusLabel" class="tree-focus mono" :title="focusLabel">{{ focusLabel }}</span>

      <span class="tree-stats mono">
        {{ stats.count }} 节点 · 深 {{ stats.maxDepth }} · {{ stats.clickable }} 可点 · {{ stats.withId }} 有 id
        <template v-if="fetchedAt"> · {{ timeText }}</template>
      </span>

      <div class="tree-acts">
        <el-button v-if="stale" size="small" type="primary" plain @click="emit('back-latest')">回到最新</el-button>

        <el-popover placement="bottom-end" :width="316" trigger="click">
          <template #reference>
            <el-button size="small" :disabled="!snaps.length">历史 {{ snaps.length || '' }}</el-button>
          </template>
          <div class="snap-list">
            <div class="snap-title">最近 {{ snaps.length }} 次抓取（点一下切回去看）</div>
            <button
              v-for="s in snaps"
              :key="s.id"
              class="snap-item"
              :class="{ on: s.id === snapId }"
              @click="emit('view-snapshot', s.id)"
            >
              <span class="snap-time mono">{{ fmtTime(s.at) }}</span>
              <span class="snap-meta">{{ s.nodes.length }} 节点</span>
              <span
                class="snap-diff"
                :class="{ zero: !s.diff || (!s.diff.addedCount && !s.diff.removedCount) }"
                :title="diffTitle(s.diff)"
              >
                {{ diffText(s.diff) }}
              </span>
              <span class="snap-pkg mono ellipsis">{{ shortPkg(s.focus?.package) }}</span>
            </button>
          </div>
        </el-popover>

        <el-button size="small" :loading="loading" @click="emit('refresh')">
          <el-icon v-if="!loading"><Refresh /></el-icon>
          &nbsp;{{ loading ? '抓取中…' : '重新抓取' }}
        </el-button>
        <!-- 用 popover 而不是 dropdown：dropdown 会额外拉一整套菜单组件进来（JS+CSS 各十几 KB），
             这里就两个动作，popover 已经因为这个页面别处的用法在包里了 -->
        <el-popover placement="bottom-end" :width="168" trigger="click">
          <template #reference>
            <el-button size="small" :disabled="!xml">XML</el-button>
          </template>
          <div class="xml-menu">
            <button @click="copyXml">复制到剪贴板</button>
            <button @click="downloadXml">下载 .xml 文件</button>
          </div>
        </el-popover>
      </div>
    </header>

    <div class="tree-filter">
      <el-input
        v-model="query"
        size="small"
        clearable
        placeholder="搜索文本 / id / 类名 / 描述，回车定位第一个"
        class="filter-input"
        @keyup.enter="jumpFirst"
      >
        <template #prefix><el-icon><Search /></el-icon></template>
      </el-input>
      <div class="chips">
        <button :class="{ on: onlyClickable }" title="只留能点的控件" @click="onlyClickable = !onlyClickable">
          只看可点击
        </button>
        <button :class="{ on: onlyText }" title="只留带文本 / 描述的控件" @click="onlyText = !onlyText">
          只看有文本
        </button>
        <button :class="{ on: onlyId }" title="只留带 resource-id 的控件" @click="onlyId = !onlyId">
          只看有 id
        </button>
      </div>
    </div>

    <div class="tree-body" ref="bodyRef">
      <div v-if="error" class="tree-error">
        <el-icon><WarningFilled /></el-icon>
        <span>{{ error }}</span>
      </div>
      <div v-else-if="loading && !rows.length" class="tree-loading">
        <el-icon class="spin"><Loading /></el-icon>
        <span>正在等设备返回界面层级…（有动画的界面会慢一些）</span>
      </div>
      <div v-else-if="!rows.length" class="tree-loading">
        <span>{{ query || hasFilter ? '没有匹配的控件，换个关键词试试' : '还没有控件树，点右上角「重新抓取」' }}</span>
      </div>

      <div v-if="selfDrawnHint && !error" class="tree-note">
        这棵树上没有任何可点击的控件：当前界面很可能是 Flutter / 游戏 / 视频这类自绘界面，
        层级里只剩容器。这种界面用坐标点击或找图更实在。
      </div>

      <div v-if="windowNote || windows.length" class="tree-note window">
        <template v-if="windowNote">
          这份层级只覆盖窗口 [{{ nodes[0].bounds.x }}, {{ nodes[0].bounds.y }}, {{ nodes[0].bounds.w }},
          {{ nodes[0].bounds.h }}]，比整屏小。
        </template>
        <template v-if="windows.length">
          画面里还有 {{ windows.length }} 个窗口不在树里：
          <span v-for="w in windows" :key="w.name" class="win-chip mono" :title="w.name">
            {{ shortPkg(w.pkg) }} {{ w.bounds.w }}×{{ w.bounds.h }}
          </span>
        </template>
        <br />
        <span class="mono">uiautomator</span> 只能 dump 活跃窗口 —— 要抓别的窗口，先让它获得焦点再点「重新抓取」。
      </div>

      <div
        v-for="r in rows"
        :key="r.i"
        class="node-row"
        :class="{ sel: r.i === selected, dim: !r.node.enabled || r.node.area === 0 }"
        @click="pick(r.i)"
      >
        <span class="indent" :style="{ width: `${r.depth * 12}px` }" />
        <button v-if="r.hasKids" class="twisty" @click.stop="toggle(r.i)">
          <el-icon><component :is="r.open ? 'ArrowDown' : 'ArrowRight'" /></el-icon>
        </button>
        <span v-else class="twisty ghost" />
        <span class="cls">{{ r.node.short }}</span>
        <span v-if="r.node.idName" class="rid mono">#{{ r.node.idName }}</span>
        <span v-if="labelOf(r.node)" class="txt" :title="labelOf(r.node)">{{ labelOf(r.node) }}</span>
        <span v-if="r.node.clickable" class="flag">可点</span>
        <span v-else-if="r.node.scrollable" class="flag scroll">滚动</span>
        <span v-if="r.node.area === 0" class="flag zero" title="宽或高为 0：看不见也点不到，通常是隐藏 / 未测量的控件">0×0</span>
        <span
          v-else-if="outOfBounds(r.node)"
          class="flag out"
          title="画到了窗口外面：布局出问题时这类控件最可疑"
        >
          越界
        </span>
      </div>

      <div v-if="truncated" class="tree-more">
        画面太复杂，先显示前 {{ MAX_ROWS }} 行 —— 用上面的搜索或过滤器缩小范围
      </div>
    </div>
  </section>
</template>

<script setup>
import { computed, nextTick, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { copyText, downloadBlob } from '../api'
import { nodeLabel, visibleRows, isOutOfBounds } from '../utils/hierarchy'

/** 一次最多渲染多少行：真机上复杂页面能到两三千个节点，全画出来会卡住滚动 */
const MAX_ROWS = 600

const props = defineProps({
  nodes: { type: Array, default: () => [] },
  selected: { type: Number, default: -1 },
  loading: { type: Boolean, default: false },
  error: { type: String, default: '' },
  focus: { type: Object, default: () => ({ package: '', activity: '' }) },
  stats: { type: Object, default: () => ({ count: 0, clickable: 0, withId: 0, maxDepth: 0 }) },
  fetchedAt: { type: Number, default: 0 },
  xml: { type: String, default: '' },
  demo: { type: Boolean, default: false },
  /** 最近几次抓取的快照（最新在前），每项 { id, at, nodes, focus, diff } */
  snaps: { type: Array, default: () => [] },
  /** 当前正在看的那一份 */
  snapId: { type: String, default: '' },
  /** 正在看的是历史快照（不是最新那份） */
  stale: { type: Boolean, default: false },
  /** 画面里其它窗口（分屏 / 悬浮窗 / 输入法）：控件树里没有它们 */
  windows: { type: Array, default: () => [] },
  /** 设备 / 图片的宽高，用来判断控件有没有画到窗口外面 */
  deviceW: { type: Number, default: 0 },
  deviceH: { type: Number, default: 0 },
  height: { type: Number, default: 320 },
})

const emit = defineEmits(['select', 'refresh', 'update:height', 'view-snapshot', 'back-latest'])

const bodyRef = ref(null)
const expanded = ref(new Set())
const query = ref('')
const onlyClickable = ref(false)
const onlyText = ref(false)
const onlyId = ref(false)

const hasFilter = computed(() => onlyClickable.value || onlyText.value || onlyId.value)

const focusLabel = computed(() => {
  const p = props.focus?.package
  if (!p) return ''
  const act = props.focus?.activity || ''
  // Activity 不一定挂在包名下（插件 / Unity 容器很常见），这种情况直接带上全名，别硬拼成 com.xcom.y
  if (!act) return p
  return act.startsWith(p) ? `${p}${act.slice(p.length)}` : `${p} · ${act}`
})

/** 一棵树上连一个可点击的控件都没有，基本就是自绘界面，给个明白话省得以为功能坏了 */
const selfDrawnHint = computed(
  () => !props.loading && !props.error && props.nodes.length > 0 && props.stats.clickable === 0 && props.stats.count < 30,
)

/**
 * 根节点的 bounds 不等于整屏 = 这份树只覆盖一个窗口（分屏 / 悬浮窗 / 游戏窗口）。
 * 比较时两个方向都认：设备信息里的宽高是「原生方向」的，横过来之后要交换，
 * 否则横屏时每个界面都会被误判成「只抓了一个窗口」。
 */
const windowNote = computed(() => {
  const root = props.nodes[0]
  if (!root || !props.deviceW || !props.deviceH) return false
  const b = root.bounds
  if (b.w <= 0 || b.h <= 0) return false
  const near = (a, c) => Math.abs(a - c) <= 2
  const full =
    (near(b.w, props.deviceW) && near(b.h, props.deviceH)) || (near(b.w, props.deviceH) && near(b.h, props.deviceW))
  return !full
})

/**
 * 越界的参照系用根节点自己的 bounds，而不是设备宽高：
 * dump 的坐标是当前显示方向的，和 info 里的宽高不一定同向；根节点之外才是真的「画出去了」。
 */
const space = computed(() => {
  const root = props.nodes[0]
  if (root && root.bounds.w > 0 && root.bounds.h > 0) return { w: root.bounds.w, h: root.bounds.h }
  return { w: props.deviceW, h: props.deviceH }
})

const outOfBounds = (node) => isOutOfBounds(node, space.value.w, space.value.h)

/** 快照列表用：HH:MM:SS */
function fmtTime(at) {
  if (!at) return ''
  const d = new Date(at)
  const pad = (n) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** 与上一份比：没变化时明说「界面没变」，这正是判断「页面切没切」最直接的答案 */
function diffText(diff) {
  if (!diff) return '首份'
  if (!diff.addedCount && !diff.removedCount) return '界面没变'
  return `+${diff.addedCount} / -${diff.removedCount}`
}

function diffTitle(diff) {
  if (!diff) return '还没有上一份可以对比'
  const lines = []
  if (diff.added.length) lines.push(`新增：${diff.added.join(' / ')}`)
  if (diff.removed.length) lines.push(`消失：${diff.removed.join(' / ')}`)
  return lines.length ? lines.join('\n') : '界面元素没有变化'
}

function shortPkg(pkg) {
  const s = String(pkg || '')
  if (!s) return ''
  const parts = s.split('.')
  return parts.length > 2 ? `…${parts.slice(-2).join('.')}` : s
}

const timeText = computed(() => {
  if (!props.fetchedAt) return ''
  const d = new Date(props.fetchedAt)
  const pad = (n) => String(n).padStart(2, '0')
  return `快照 ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
})

function labelOf(node) {
  const t = nodeLabel(node)
  return t.length > 60 ? `${t.slice(0, 60)}…` : t
}

/* ------------------------------ 过滤 ------------------------------ */

/** 命中的节点 + 它们的祖先：过滤时保持树形，不然只剩一堆没有上下文的叶子 */
const keepSet = computed(() => {
  const q = query.value.trim().toLowerCase()
  if (!q && !hasFilter.value) return null
  const nodes = props.nodes
  const keep = new Set()
  for (let i = nodes.length - 1; i >= 0; i--) {
    const n = nodes[i]
    if (keep.has(i)) continue
    let ok = true
    if (q) {
      const hay = `${n.text} ${n.desc} ${n.idName} ${n.cls}`.toLowerCase()
      ok = hay.includes(q)
    }
    if (ok && onlyClickable.value && !n.clickable) ok = false
    if (ok && onlyText.value && !n.text && !n.desc) ok = false
    if (ok && onlyId.value && !n.idName) ok = false
    if (ok || n.children.some((c) => keep.has(c))) keep.add(i)
  }
  return keep
})

const rows = computed(() => {
  if (!props.nodes.length) return []
  const keep = keepSet.value
  if (!keep) {
    const out = visibleRows(props.nodes, expanded.value)
    return out.length > MAX_ROWS ? out.slice(0, MAX_ROWS) : out
  }
  const out = []
  const walk = (i, depth) => {
    if (!keep.has(i) || out.length >= MAX_ROWS) return
    const node = props.nodes[i]
    const kids = node.children.filter((c) => keep.has(c))
    out.push({ i, node, depth, hasKids: kids.length > 0, open: true })
    for (const c of kids) walk(c, depth + 1)
  }
  walk(0, 0)
  return out
})

/** 全部行的数量（未截断）：用来判断要不要提示「只显示了前 N 行」 */
const fullRowCount = computed(() => {
  const keep = keepSet.value
  if (!keep) return visibleRows(props.nodes, expanded.value).length
  let n = 0
  for (let i = 0; i < props.nodes.length; i++) if (keep.has(i)) n++
  return n
})

const truncated = computed(() => fullRowCount.value > MAX_ROWS)

/* ------------------------------ 交互 ------------------------------ */

function toggle(i) {
  const next = new Set(expanded.value)
  if (next.has(i)) next.delete(i)
  else next.add(i)
  expanded.value = next
}

function pick(i) {
  // 折叠着的父节点被点中时先展开，不然下次从画布选回来找不到自己
  const chain = []
  let p = props.nodes[i]?.parent ?? -1
  while (p >= 0) {
    chain.push(p)
    p = props.nodes[p].parent
  }
  if (chain.some((c) => !expanded.value.has(c))) {
    const next = new Set(expanded.value)
    for (const c of chain) next.add(c)
    expanded.value = next
  }
  emit('select', i)
}

function jumpFirst() {
  const first = rows.value.find((r) => keepSet.value?.has(r.i))
  if (first) {
    pick(first.i)
    scrollToSelected()
  } else {
    ElMessage.info('没有匹配的控件')
  }
}

function scrollToSelected() {
  nextTick(() => {
    const el = bodyRef.value?.querySelector('.node-row.sel')
    el?.scrollIntoView({ block: 'nearest' })
  })
}

async function copyXml() {
  const ok = await copyText(props.xml)
  if (ok) ElMessage.success({ message: 'XML 已复制', duration: 1200 })
  else ElMessage.warning('浏览器不允许写剪贴板，请手动选中复制')
}

/** XML 存成文件：留档、贴给别人排查都方便 */
function downloadXml() {
  const d = new Date()
  const pad = (n) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
  downloadBlob(new Blob([props.xml], { type: 'text/xml;charset=utf-8' }), `uiautomator-${stamp}.xml`)
  ElMessage.success({ message: 'XML 已下载', duration: 1200 })
}

function onHandleDown(ev) {
  ev.preventDefault()
  const startY = ev.clientY
  const startH = props.height
  const move = (e) => {
    const next = Math.max(120, Math.min(window.innerHeight * 0.72, startH - (e.clientY - startY)))
    emit('update:height', Math.round(next))
  }
  const up = () => {
    window.removeEventListener('pointermove', move)
    window.removeEventListener('pointerup', up)
  }
  window.addEventListener('pointermove', move)
  window.addEventListener('pointerup', up)
}

/* ------------------------------ 同步 ------------------------------ */

// 新抓的一份树：默认展开前两层，并把第一层的兄弟都放出来，省得每次都要点开。
// immediate：抽屉是 v-if 挂载的，从区域 / 取色模式切回来时会重新挂载，
// 没有 immediate 的话 expand 状态是空的，树会缩成一行。
watch(
  () => props.nodes,
  (nodes) => {
    const set = new Set()
    for (let i = 0; i < nodes.length; i++) {
      if (nodes[i].depth < 2) set.add(i)
    }
    expanded.value = set
    query.value = ''
    nextTick(scrollToSelected)
  },
  { immediate: true },
)

// 画布上点选的控件，抽屉里要跟着滚到可见位置
watch(
  () => props.selected,
  (i) => {
    if (i < 0) return
    const node = props.nodes[i]
    if (!node) return
    const chain = []
    let p = node.parent
    while (p >= 0) {
      chain.push(p)
      p = props.nodes[p].parent
    }
    if (chain.some((c) => !expanded.value.has(c))) {
      const next = new Set(expanded.value)
      for (const c of chain) next.add(c)
      expanded.value = next
    }
    scrollToSelected()
  },
)
</script>

<style scoped>
.node-tree {
  position: relative;
  flex: 0 0 auto;
  display: flex;
  flex-direction: column;
  min-height: 120px;
  background: var(--app-panel);
  border-top: 1px solid var(--app-border);
}

.resize-handle {
  position: absolute;
  top: -3px;
  left: 0;
  right: 0;
  height: 7px;
  cursor: ns-resize;
  z-index: 3;
}

.resize-handle:hover {
  background: rgba(14, 165, 160, 0.2);
}

.tree-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px 6px 12px;
  border-bottom: 1px solid var(--app-border);
  flex: 0 0 auto;
}

.tree-icon {
  width: 22px;
  height: 22px;
  border-radius: 6px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 12px;
  color: #0ea5a0;
  background: #eef8f8;
  flex: 0 0 auto;
}

.tree-title {
  font-size: 12.5px;
  font-weight: 650;
  flex: 0 0 auto;
}

.tree-focus {
  font-size: 11.5px;
  color: #0b8480;
  background: #f0faf9;
  border-radius: 5px;
  padding: 2px 6px;
  flex: 1 1 120px;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tree-stats {
  font-size: 11px;
  color: var(--app-text-weak);
  white-space: nowrap;
  flex: 0 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tree-acts {
  margin-left: auto;
  display: flex;
  gap: 6px;
  flex: 0 0 auto;
}

.tree-filter {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-bottom: 1px solid var(--app-border);
  flex: 0 0 auto;
  flex-wrap: wrap;
}

.filter-input {
  flex: 1 1 200px;
  min-width: 160px;
  max-width: 340px;
}

.chips {
  display: flex;
  gap: 6px;
  flex: 0 0 auto;
}

.chips button {
  border: 1px solid var(--app-border);
  background: #fff;
  color: var(--app-text-weak);
  font-size: 11.5px;
  font-family: inherit;
  padding: 3px 9px;
  border-radius: 999px;
  cursor: pointer;
  transition: all 0.15s;
  white-space: nowrap;
  flex: 0 0 auto;
}

.chips button:hover {
  border-color: #b7e6e3;
  color: #0b8480;
}

.chips button.on {
  background: #eef8f8;
  border-color: #7fd4d0;
  color: #0b8480;
  font-weight: 600;
}

.tree-body {
  flex: 1;
  min-height: 0;
  overflow: auto;
  padding: 4px 0 8px;
}

.tree-body::-webkit-scrollbar {
  width: 8px;
}

.tree-body::-webkit-scrollbar-thumb {
  background: #d5dbe5;
  border-radius: 8px;
}

.node-row {
  display: flex;
  align-items: center;
  gap: 5px;
  height: 24px;
  padding: 0 12px 0 8px;
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
  border-left: 2px solid transparent;
}

.node-row:hover {
  background: #f6f9fd;
}

.node-row.sel {
  background: #eef8f8;
  border-left-color: #0ea5a0;
}

.node-row.dim {
  opacity: 0.45;
}

.indent {
  flex: 0 0 auto;
}

.twisty {
  width: 16px;
  height: 16px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: none;
  background: transparent;
  color: #94a3b8;
  cursor: pointer;
  padding: 0;
  flex: 0 0 auto;
  font-size: 11px;
}

.twisty.ghost {
  cursor: default;
}

.cls {
  font-family: var(--app-mono);
  color: #475569;
  flex: 0 0 auto;
}

.node-row.sel .cls {
  color: #0b8480;
  font-weight: 600;
}

.rid {
  font-size: 11.5px;
  color: #7c3aed;
  flex: 0 0 auto;
}

.txt {
  color: var(--app-text);
  overflow: hidden;
  text-overflow: ellipsis;
  min-width: 0;
}

.flag {
  font-size: 10.5px;
  color: #0b8480;
  background: #eef8f8;
  border-radius: 4px;
  padding: 1px 5px;
  flex: 0 0 auto;
}

.flag.scroll {
  color: #b45309;
  background: #fef6e7;
}

.flag.zero {
  color: #64748b;
  background: #f1f5f9;
}

.flag.out {
  color: #b91c1c;
  background: #fef2f2;
}

/* ---------------- 快照历史 ---------------- */
.snap-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.snap-title {
  font-size: 11.5px;
  color: var(--app-text-weak);
  padding: 2px 6px 6px;
}

.snap-item {
  display: flex;
  align-items: center;
  gap: 8px;
  border: none;
  background: transparent;
  border-radius: 7px;
  padding: 6px;
  font-family: inherit;
  font-size: 11.5px;
  color: var(--app-text);
  cursor: pointer;
  text-align: left;
}

.snap-item:hover {
  background: #f1f5f9;
}

.snap-item.on {
  background: #eef8f8;
  box-shadow: inset 0 0 0 1px #7fd4d0;
}

.snap-time {
  font-size: 11.5px;
  color: #334155;
  flex: 0 0 auto;
}

.snap-meta {
  color: var(--app-text-weak);
  flex: 0 0 auto;
}

.snap-diff {
  color: #0b8480;
  background: #eef8f8;
  border-radius: 4px;
  padding: 1px 5px;
  font-size: 10.5px;
  flex: 0 0 auto;
}

.snap-diff.zero {
  color: #64748b;
  background: #f1f5f9;
}

.snap-pkg {
  margin-left: auto;
  color: var(--app-text-weak);
  font-size: 10.5px;
  max-width: 96px;
}

.ellipsis {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.tree-error,
.tree-loading,
.tree-more {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 14px 16px;
  font-size: 12px;
  color: var(--app-text-weak);
  line-height: 1.6;
}

.tree-error {
  color: #b45309;
}

.tree-more {
  color: #94a3b8;
}

.xml-menu {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.xml-menu button {
  border: none;
  background: transparent;
  text-align: left;
  padding: 6px 8px;
  border-radius: 6px;
  font-size: 12px;
  font-family: inherit;
  color: var(--app-text);
  cursor: pointer;
}

.xml-menu button:hover {
  background: #f1f5f9;
  color: #0b8480;
}

.tree-note {
  margin: 6px 12px 8px;
  padding: 8px 10px;
  border: 1px solid #fde3b3;
  border-radius: 8px;
  background: #fffbf2;
  color: #b45309;
  font-size: 11.5px;
  line-height: 1.65;
}

.tree-note.window {
  border-color: #cfe0f7;
  background: #f5f9ff;
  color: #1d4ed8;
}

.win-chip {
  display: inline-block;
  margin: 2px 4px 0 0;
  padding: 1px 5px;
  border-radius: 4px;
  background: #e8f0fe;
  color: #1d4ed8;
  font-size: 10.5px;
}

.spin {
  animation: spin 1s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}
</style>
