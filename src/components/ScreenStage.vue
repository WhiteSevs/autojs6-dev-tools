<template>
  <div
    ref="stageRef"
    class="stage"
    :class="[`mode-${mode}`, { dragging: !!drag, 'picking-offset': offsetPicking, 'no-frame': !hasFrame }]"
  >
    <canvas
      ref="canvasRef"
      class="stage-canvas"
      tabindex="0"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerUp"
      @pointercancel="onPointerCancel"
      @pointerleave="onPointerLeave"
      @wheel="onWheel"
      @mousedown.right.prevent
      @mousedown.middle.prevent
      @contextmenu.prevent
      @auxclick.prevent
      @keydown="onKeyDown"
    />

    <!-- 工具栏显隐（常驻，隐藏后仍可恢复） -->
    <el-tooltip
      :content="showToolbar ? '隐藏画面工具栏（T）' : '显示画面工具栏（T）'"
      placement="right"
    >
      <button class="overlay-toggle" :class="{ off: !showToolbar }" @click="$emit('update:showToolbar', !showToolbar)">
        <el-icon><component :is="showToolbar ? 'Hide' : 'View'" /></el-icon>
      </button>
    </el-tooltip>

    <!-- 模式切换 -->
    <div v-if="showToolbar" class="stage-tools">
      <div class="seg">
        <button :class="{ active: mode === 'region' }" @click="$emit('update:mode', 'region')">
          <el-icon><Crop /></el-icon> 区域框选
        </button>
        <button :class="{ active: mode === 'color' }" @click="$emit('update:mode', 'color')">
          <el-icon><Aim /></el-icon> 锚点取色
        </button>
        <button
          :class="{ active: mode === 'node' }"
          :title="nodes.length ? '控件树（3）：单击画面选中控件' : '控件树（3）：还没有层级，点一下会先抓一次'"
          @click="$emit('update:mode', 'node')"
        >
          <el-icon><Share /></el-icon> 控件树
        </button>
      </div>
      <div class="tool-sep" />
      <el-tooltip v-if="mode === 'node'" content="显示全部控件边框（可点击=青色 / 可滚动=橙色）" placement="bottom">
        <button class="icon-btn" :class="{ active: nodeBoxes }" @click="$emit('update:nodeBoxes', !nodeBoxes)">
          <el-icon><FullScreen /></el-icon>
        </button>
      </el-tooltip>
      <el-tooltip content="显示坐标网格（G）" placement="bottom">
        <button class="icon-btn" :class="{ active: showGrid }" @click="toggleGrid">
          <el-icon><Grid /></el-icon>
        </button>
      </el-tooltip>
      <el-tooltip
        v-if="mode === 'region' && region"
        content="从区域中心添加偏移点（P）：取画面其它位置相对中心点的偏移量"
        placement="bottom"
      >
        <button
          class="icon-btn"
          :class="{ active: offsetPicking }"
          @click="$emit('update:offsetPicking', !offsetPicking)"
        >
          <el-icon><Pointer /></el-icon>
        </button>
      </el-tooltip>
      <el-tooltip content="缩小（- / Ctrl + 滚轮）" placement="bottom">
        <button class="icon-btn" @click="zoomBy(1 / 1.25)"><el-icon><ZoomOut /></el-icon></button>
      </el-tooltip>
      <el-tooltip content="点击回到适应屏幕（F / 0）" placement="bottom">
        <button class="zoom-label mono" @click="resetZoom">{{ Math.round(scale * 100) }}%</button>
      </el-tooltip>
      <el-tooltip content="放大（+ / Ctrl + 滚轮）" placement="bottom">
        <button class="icon-btn" @click="zoomBy(1.25)"><el-icon><ZoomIn /></el-icon></button>
      </el-tooltip>
      <div class="tool-sep" />
      <el-tooltip content="原画 1:1（O）：一个设备像素对应一个屏幕像素，同时切到原画传输" placement="bottom">
        <button class="preset-btn" :class="{ active: isActualSize }" @click="zoomToActual">原画 1:1</button>
      </el-tooltip>
      <div class="tool-sep" />
      <el-tooltip content="移动画面（H）：开启后左键拖拽即平移；也可直接按住鼠标右键拖动" placement="bottom">
        <button class="icon-btn" :class="{ active: panMode }" @click="$emit('update:panMode', !panMode)">
          <el-icon><Rank /></el-icon>
        </button>
      </el-tooltip>
    </div>

    <!-- 冻结状态改由底部状态栏提示，避免角标压在画面上遮挡内容 -->

    <!-- 空状态 -->
    <div v-if="!bitmap" class="stage-empty">
      <el-icon class="empty-icon"><Monitor /></el-icon>
      <p>{{ emptyTitle }}</p>
      <span>{{ emptyDesc }}</span>
    </div>

    <!-- 底部操作提示 -->
    <div v-if="showToolbar && hasFrame" class="stage-hint">
      <template v-if="mode === 'region'">
        <template v-if="offsetPicking">
          <span><b>点击</b>画面取点，得到相对区域中心的偏移量</span>
          <span class="dot">·</span>
          <span>可连续点多个位置</span>
          <span class="dot">·</span>
          <span><span class="kbd">Esc</span> / <span class="kbd">P</span> 结束取点</span>
        </template>
        <template v-else>
          <span><b>拖拽</b>框选</span>
          <span class="dot">·</span>
          <span>框内拖动移动，边角缩放</span>
          <template v-if="autoResume && frozen">
            <span class="dot">·</span>
            <span v-if="region"><b>单击</b>选区外取消框选并恢复实时</span>
            <span v-else><b>单击</b>画面恢复实时</span>
          </template>
          <span class="dot">·</span>
          <span><span class="kbd">↑↓←→</span> 微调（<span class="kbd">Shift</span> ×10）</span>
          <span class="dot">·</span>
          <span><span class="kbd">C</span> 复制坐标 · <span class="kbd">Shift</span> 换格式</span>
          <span class="dot">·</span>
          <span><span class="kbd">Ctrl</span>+<span class="kbd">S</span> 保存 / <span class="kbd">Ctrl</span>+<span class="kbd">C</span> 复制{{ region ? '区域图' : '整屏' }}</span>
        </template>
      </template>
      <template v-else-if="mode === 'node'">
        <span><b>单击</b>画面选中控件（取最深的那一层）</span>
        <span class="dot">·</span>
        <span>抽屉里点任意一行也能选中，两边同步</span>
        <span class="dot">·</span>
        <span><span class="kbd">1</span><span class="kbd">2</span><span class="kbd">3</span> 切换模式</span>
        <span class="dot">·</span>
        <span>画面停在抓取那一刻，改界面后点「重新抓取」</span>
      </template>
      <template v-else>
        <span><b>移动</b>查看放大镜，<b>单击</b>拾取锚点颜色</span>
        <span class="dot">·</span>
        <span><span class="kbd">C</span> 复制颜色 · <span class="kbd">Shift</span> 切换格式</span>
        <span class="dot">·</span>
        <span><span class="kbd">+</span><span class="kbd">-</span> 缩放，<span class="kbd">F</span> 适应 / <span class="kbd">O</span> 原画</span>
      </template>
    </div>

    <!-- 坐标读数 -->
    <div v-if="showToolbar && hasFrame && hoverEdge" class="coord-readout mono">
      <span class="c-label">X</span>{{ hoverEdge.x }}
      <span class="c-label">Y</span>{{ hoverEdge.y }}
      <template v-if="hoverColor">
        <i class="swatch" :style="{ background: hoverColor }" />
        <span class="c-hex">{{ hoverColorText }}</span>
      </template>
    </div>
  </div>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { formatColor, toHex } from '../utils/color'

const props = defineProps({
  bitmap: { type: Object, default: null },
  meta: { type: Object, default: null },
  mode: { type: String, default: 'region' },
  region: { type: Object, default: null },
  offsets: { type: Array, default: () => [] },
  offsetPicking: { type: Boolean, default: false },
  anchor: { type: Object, default: null },
  matches: { type: Array, default: () => [] },
  matchTotal: { type: Number, default: 0 },
  bbox: { type: Object, default: null },
  frozen: { type: Boolean, default: false },
  panMode: { type: Boolean, default: false },
  showToolbar: { type: Boolean, default: true },
  colorFormat: { type: String, default: 'hex' },
  /** 自动恢复实时画面：冻结后单击画面（不拖动）即取消框选并恢复实时；可在设置里关闭 */
  autoResume: { type: Boolean, default: true },
  /** 实时触控：把画面上的手势直接转发给真机（录屏模式用） */
  liveTouch: { type: Boolean, default: false },
  /** 控件树（mode = 'node'）：扁平节点数组，bounds 是设备像素 */
  nodes: { type: Array, default: () => [] },
  /** 当前选中的节点下标（-1 = 没选） */
  nodeIndex: { type: Number, default: -1 },
  /** 是否画出整棵树的边框 */
  nodeBoxes: { type: Boolean, default: false },
  /** 画面里其它窗口（分屏 / 悬浮窗 / 输入法）：只画边界，控件树里没有它们 */
  windows: { type: Array, default: () => [] },
  emptyTitle: { type: String, default: '等待画面…' },
  emptyDesc: { type: String, default: '正在连接设备并拉取屏幕，稍候片刻' },
})

const emit = defineEmits([
  'update:mode',
  'update:panMode',
  'update:region',
  'update:offsetPicking',
  'update:showToolbar',
  'pick',
  'pick-offset',
  'interact',
  'touch',
  'resume',
  'hover',
  'request-original',
  'clear-region',
  'update:nodeBoxes',
  'select-node',
])

const stageRef = ref(null)
const canvasRef = ref(null)
const showGrid = ref(false)

const viewport = ref({ w: 0, h: 0 })
const zoom = ref(1)
const pan = ref({ x: 0, y: 0 })
const hoverDev = ref(null)
/** 显示用的光标坐标：贴到画面边缘时是边界值（W / H），和选区口径一致 */
const hoverEdge = ref(null)
const hoverColor = ref('')
const drag = ref(null)
/** 实时触控的手势：按下时记起点，移动时按节奏把位置发给真机 */
let liveGesture = null
/** 位置节流：拖动时只保留最新位置，按 TOUCH_MOVE_MS 的节奏往外发 */
let moveTimer = 0
let pendingMove = null
let lastMoveAt = 0
const spaceDown = ref(false)

let ctx = null
let sourceCanvas = null
let sourceCtx = null
/** 当前帧还没同步到离屏 canvas（读像素前需要先重建） */
let sourceDirty = true
let rafId = 0
let dpr = window.devicePixelRatio || 1

const PAD = 26
const MIN_ZOOM = 0.4
const MAX_ZOOM = 16
/**
 * 指针位移小于这个值（CSS px）就算「单击」，用于区分框选与点击恢复实时。
 * 取 8px 是为了容住鼠标 / 触控板点按时的手抖 —— 以前 3px 时，抖几像素就会
 * 被当成框选，结果留下一个碎框、画面还停在冻结状态。
 */
const CLICK_SLOP = 8
/** 新框选在屏幕上小于这个尺寸（CSS px）时，按单击处理，不保留碎框 */
const MIN_SELECT_CSS = 10
/**
 * 远程触控的发送间隔（ms）。
 * 实测设备侧一条 `input motionevent` 从写到 ack 约 98ms（执行 35ms + adb 往返），
 * 服务端允许 3 条在途，所以这里 45ms 左右发一次既能跟手，也不会把指令堆在设备里。
 */
const TOUCH_MOVE_MS = 45

const deviceW = computed(() => props.meta?.deviceWidth || 0)
const deviceH = computed(() => props.meta?.deviceHeight || 0)
const frameScale = computed(() => props.meta?.scale || 1)

/** 有没有可操作的画面：没拉到第一帧时（等待设备 / 未载入图片）禁止框选与缩放交互 */
const hasFrame = computed(() => !!props.bitmap && !!props.meta && deviceW.value > 0 && deviceH.value > 0)

const hoverColorText = computed(() => formatColor(hoverColor.value, props.colorFormat) || hoverColor.value)

const fitScale = computed(() => {
  if (!deviceW.value || !deviceH.value || !viewport.value.w) return 1
  const sx = (viewport.value.w - PAD * 2) / deviceW.value
  const sy = (viewport.value.h - PAD * 2) / deviceH.value
  return Math.max(0.02, Math.min(sx, sy))
})

const scale = computed(() => fitScale.value * zoom.value)

const isActualSize = computed(() => scale.value >= 0.999 && scale.value <= 1.001)

const origin = computed(() => {
  const dw = deviceW.value * scale.value
  const dh = deviceH.value * scale.value
  return {
    x: (viewport.value.w - dw) / 2 + pan.value.x,
    y: (viewport.value.h - dh) / 2 + pan.value.y,
    dw,
    dh,
  }
})

function devToScreen(x, y) {
  const o = origin.value
  return [o.x + x * scale.value, o.y + y * scale.value]
}

/** 映射成设备像素下标（0 … W-1），取色 / 取点用 */
function screenToDev(sx, sy) {
  const o = origin.value
  return {
    x: Math.max(0, Math.min(deviceW.value - 1, (sx - o.x) / scale.value)),
    y: Math.max(0, Math.min(deviceH.value - 1, (sy - o.y) / scale.value)),
  }
}

/** 拖到离画面边缘 4px（屏幕上）以内就吸附到边界 */
const EDGE_SNAP_CSS = 4

/**
 * 映射成「区域的边」（0 … W / 0 … H）：框选的右、下边是开区间，
 * 允许正好落在 W / H 上，拖到最大时才能得到 w = 屏幕宽、h = 屏幕高（而不是少 1px）。
 * snap：光标贴近画面边缘时吸附过去，缩放状态下也能一把拖满整屏。
 */
function screenToDevEdge(sx, sy, snap = false) {
  const o = origin.value
  const s = scale.value
  let x = Math.max(0, Math.min(deviceW.value, (sx - o.x) / s))
  let y = Math.max(0, Math.min(deviceH.value, (sy - o.y) / s))
  if (snap && s > 0) {
    const zone = EDGE_SNAP_CSS / s
    if (x <= zone) x = 0
    else if (x >= deviceW.value - zone) x = deviceW.value
    if (y <= zone) y = 0
    else if (y >= deviceH.value - zone) y = deviceH.value
  }
  return { x, y }
}

/* ------------------------------ 尺寸与重绘 ------------------------------ */
function resize() {
  const el = stageRef.value
  const canvas = canvasRef.value
  if (!el || !canvas) return
  const rect = el.getBoundingClientRect()
  dpr = window.devicePixelRatio || 1
  viewport.value = { w: rect.width, h: rect.height }
  canvas.width = Math.round(rect.width * dpr)
  canvas.height = Math.round(rect.height * dpr)
  canvas.style.width = `${rect.width}px`
  canvas.style.height = `${rect.height}px`
  ctx = canvas.getContext('2d')
  schedule()
}

function schedule() {
  if (rafId) return
  rafId = requestAnimationFrame(() => {
    rafId = 0
    render()
  })
}

/**
 * 把当前帧画进离屏 canvas，供取色 / 放大镜做 getImageData。
 * 只在真的要读像素时才做 —— 录屏 60fps 时每帧都拷一张 2880×1800 的图太贵了。
 */
function ensureSource() {
  if (!props.bitmap || !props.meta) {
    sourceCanvas = null
    sourceCtx = null
    return
  }
  const w = props.meta.width
  const h = props.meta.height
  if (!sourceCanvas) {
    sourceCanvas = document.createElement('canvas')
    sourceDirty = true
  }
  // 尺寸没变就不要重设 width/height：那会重建整块像素缓冲区，非常吃 CPU
  if (sourceCanvas.width !== w || sourceCanvas.height !== h) {
    sourceCanvas.width = w
    sourceCanvas.height = h
    sourceDirty = true
  }
  if (!sourceCtx) sourceCtx = sourceCanvas.getContext('2d', { willReadFrequently: true })
  if (!sourceDirty) return
  sourceCtx.clearRect(0, 0, w, h)
  sourceCtx.drawImage(props.bitmap, 0, 0, w, h)
  sourceDirty = false
}

/* ------------------------------ 绘制 ------------------------------ */
function roundRect(c, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2)
  c.beginPath()
  c.moveTo(x + rr, y)
  c.arcTo(x + w, y, x + w, y + h, rr)
  c.arcTo(x + w, y + h, x, y + h, rr)
  c.arcTo(x, y + h, x, y, rr)
  c.arcTo(x, y, x + w, y, rr)
  c.closePath()
}

function drawChip(x, y, text, opts = {}) {
  const { bg = 'rgba(13,20,34,0.9)', color = '#E8F6F5', align = 'left', font = 11.5 } = opts
  ctx.font = `600 ${font}px 'Cascadia Code', Consolas, monospace`
  const tw = ctx.measureText(text).width
  const padX = 7
  const h = 20
  const w = tw + padX * 2
  let bx = align === 'right' ? x - w : x
  bx = Math.max(4, Math.min(viewport.value.w - w - 4, bx))
  const by = Math.max(4, Math.min(viewport.value.h - h - 4, y))
  ctx.fillStyle = bg
  roundRect(ctx, bx, by, w, h, 6)
  ctx.fill()
  ctx.fillStyle = color
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.fillText(text, bx + padX, by + h / 2 + 0.5)
  return { x: bx, y: by, w, h }
}

function render() {
  const canvas = canvasRef.value
  if (!canvas || !ctx) return
  const { w: cw, h: ch } = viewport.value
  if (!cw || !ch) return

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, cw, ch)

  if (!props.bitmap || !props.meta) return

  const o = origin.value

  // 设备外框阴影
  ctx.save()
  ctx.shadowColor = 'rgba(15,23,42,0.22)'
  ctx.shadowBlur = 22
  ctx.shadowOffsetY = 6
  ctx.fillStyle = '#ffffff'
  roundRect(ctx, o.x - 1, o.y - 1, o.dw + 2, o.dh + 2, 8)
  ctx.fill()
  ctx.restore()

  ctx.imageSmoothingEnabled = zoom.value <= 1.5
  ctx.drawImage(props.bitmap, o.x, o.y, o.dw, o.dh)
  ctx.imageSmoothingEnabled = true

  ctx.strokeStyle = 'rgba(15,23,42,0.16)'
  ctx.lineWidth = 1
  ctx.strokeRect(o.x - 0.5, o.y - 0.5, o.dw + 1, o.dh + 1)

  if (showGrid.value) drawGrid(o)

  // 控件树模式下选区不可拖动，再画出来只会和控件框叠在一起，反倒看不清
  const showRegion = props.region && props.mode !== 'node'
  if (showRegion) drawRegion(props.region, !props.offsetPicking)
  if (showRegion && props.offsets?.length) drawOffsets(props.region, props.offsets)
  if (showRegion && props.offsetPicking) drawPickPreview(props.region)
  if (props.matches?.length) drawMatches()
  if (props.anchor) drawAnchor(props.anchor)
  if (props.mode === 'node' && props.windows?.length) drawWindows()
  if (props.mode === 'node' && props.nodes?.length) drawNodes()

  if (props.mode === 'color' && hoverDev.value) drawLoupe()
  if (props.mode === 'node' && hoverDev.value) drawCrosshair()

  // 取点时也要十字线：此时画面常被冻结，但取点仍需要精确对位
  if (props.mode === 'region' && (props.offsetPicking || (!props.region && !props.frozen))) drawCrosshair()
}

function drawGrid(o) {
  const stepDev = 100
  const s = scale.value
  if (stepDev * s < 14) return
  ctx.save()
  ctx.strokeStyle = 'rgba(14,165,160,0.16)'
  ctx.lineWidth = 1
  ctx.beginPath()
  for (let x = stepDev; x < deviceW.value; x += stepDev) {
    const [sx] = devToScreen(x, 0)
    ctx.moveTo(sx, o.y)
    ctx.lineTo(sx, o.y + o.dh)
  }
  for (let y = stepDev; y < deviceH.value; y += stepDev) {
    const [, sy] = devToScreen(0, y)
    ctx.moveTo(o.x, sy)
    ctx.lineTo(o.x + o.dw, sy)
  }
  ctx.stroke()

  ctx.fillStyle = 'rgba(14,165,160,0.95)'
  ctx.font = "600 10px 'Cascadia Code', Consolas, monospace"
  ctx.textBaseline = 'bottom'
  const labelStep = stepDev * Math.max(1, Math.ceil(80 / (stepDev * s)))
  for (let x = labelStep; x < deviceW.value; x += labelStep) {
    const [sx] = devToScreen(x, 0)
    ctx.textAlign = 'center'
    ctx.fillText(String(x), sx, o.y - 4)
  }
  ctx.textAlign = 'right'
  for (let y = labelStep; y < deviceH.value; y += labelStep) {
    const [, sy] = devToScreen(0, y)
    ctx.fillText(String(y), o.x - 5, sy + 4)
  }
  ctx.restore()
}

/**
 * 控件树边框。
 * 默认只画「选中控件 + 它的祖先链」——整棵树一次性画出来会糊成一片；
 * 打开「全部边框」时按语义上色：可点击 = 青、可滚动 = 橙、其余 = 浅灰。
 */
/**
 * 其它窗口的边界（分屏另一半 / 悬浮窗 / 输入法）。
 * 用紫色虚线 + 包名角标，和控件树的青色框区分开；
 * 点这些区域不会选控件（App 那边会拦下来并说明原因）。
 */
function drawWindows() {
  const s = scale.value
  for (const w of props.windows) {
    const b = w.bounds
    if (!b || b.w <= 0 || b.h <= 0) continue
    const [x, y] = devToScreen(b.x, b.y)
    const width = Math.max(2, b.w * s)
    const height = Math.max(2, b.h * s)
    ctx.save()
    ctx.strokeStyle = 'rgba(124,58,237,0.85)'
    ctx.lineWidth = 1.4
    ctx.setLineDash([6, 4])
    ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(width) - 1, Math.round(height) - 1)
    ctx.restore()
    const name = String(w.pkg || w.name || '').split('.').slice(-2).join('.')
    // 小窗口（悬浮球之类）的框只有十几个像素，角标压在框上会把框挡没，改放到上面
    drawChip(x, height < 26 ? y - 22 : y + 3, `窗口 ${name}`, {
      bg: 'rgba(124,58,237,0.92)',
      color: '#fff',
      font: 11,
    })
  }
}

function drawNodes() {
  const nodes = props.nodes
  if (!nodes?.length) return
  const s = scale.value

  if (props.nodeBoxes) {
    ctx.save()
    ctx.lineWidth = 1
    for (const n of nodes) {
      if (n.area <= 0) continue
      const [x, y] = devToScreen(n.bounds.x, n.bounds.y)
      ctx.strokeStyle = n.clickable
        ? 'rgba(14,165,160,0.72)'
        : n.scrollable
          ? 'rgba(245,158,11,0.66)'
          : 'rgba(100,116,139,0.28)'
      ctx.strokeRect(
        Math.round(x) + 0.5,
        Math.round(y) + 0.5,
        Math.max(1, Math.round(n.bounds.w * s) - 1),
        Math.max(1, Math.round(n.bounds.h * s) - 1),
      )
    }
    ctx.restore()
  }

  const sel = props.nodeIndex >= 0 ? nodes[props.nodeIndex] : null
  if (!sel) return

  // 祖先链：虚线框，一眼看出这个控件挂在哪几层里面
  ctx.save()
  ctx.setLineDash([4, 4])
  ctx.lineWidth = 1
  ctx.strokeStyle = 'rgba(14,165,160,0.42)'
  let p = sel.parent
  let guard = 0
  while (p >= 0 && guard++ < 32) {
    const anc = nodes[p]
    if (anc.area > 0) {
      const [ax, ay] = devToScreen(anc.bounds.x, anc.bounds.y)
      ctx.strokeRect(
        Math.round(ax) + 0.5,
        Math.round(ay) + 0.5,
        Math.max(1, Math.round(anc.bounds.w * s) - 1),
        Math.max(1, Math.round(anc.bounds.h * s) - 1),
      )
    }
    p = anc.parent
  }
  ctx.restore()

  // 选中框：实线 + 四角加粗，缩得很小时也还能看见
  const [x, y] = devToScreen(sel.bounds.x, sel.bounds.y)
  const w = Math.max(2, sel.bounds.w * s)
  const h = Math.max(2, sel.bounds.h * s)
  ctx.save()
  ctx.strokeStyle = '#0EA5A0'
  ctx.lineWidth = 1.8
  ctx.strokeRect(Math.round(x) + 0.5, Math.round(y) + 0.5, Math.round(w) - 1, Math.round(h) - 1)
  const c = 7
  ctx.lineWidth = 3
  ctx.beginPath()
  ctx.moveTo(x, y + c)
  ctx.lineTo(x, y)
  ctx.lineTo(x + c, y)
  ctx.moveTo(x + w - c, y)
  ctx.lineTo(x + w, y)
  ctx.lineTo(x + w, y + c)
  ctx.moveTo(x + w, y + h - c)
  ctx.lineTo(x + w, y + h)
  ctx.lineTo(x + w - c, y + h)
  ctx.moveTo(x + c, y + h)
  ctx.lineTo(x, y + h)
  ctx.lineTo(x, y + h - c)
  ctx.stroke()
  ctx.restore()

  const label = nodeChipText(sel)
  const above = y - 25 >= 2
  drawChip(x, above ? y - 25 : y + 3, label, { bg: 'rgba(14,165,160,0.94)', color: '#fff' })
}

/** 角标：类名 + 文本（密码框不显示明文） */
function nodeChipText(n) {
  const t = n.password ? '••••' : n.text || n.desc || ''
  const text = t ? `${n.short} ${t}` : n.short
  return text.length > 34 ? `${text.slice(0, 34)}…` : text
}

function drawRegion(region, dim = true) {
  const [x1, y1] = devToScreen(region.x, region.y)
  const w = region.w * scale.value
  const h = region.h * scale.value

  // 取点时取消区域外压暗，方便看清并精确点选区域外的位置
  if (dim) {
    ctx.save()
    ctx.beginPath()
    ctx.rect(origin.value.x, origin.value.y, origin.value.dw, origin.value.dh)
    ctx.rect(x1, y1, w, h)
    ctx.fillStyle = 'rgba(8,15,30,0.42)'
    ctx.fill('evenodd')
    ctx.restore()
  }

  ctx.save()
  ctx.strokeStyle = '#0EA5A0'
  ctx.lineWidth = 1.6
  ctx.strokeRect(x1 + 0.5, y1 + 0.5, w - 1, h - 1)
  ctx.strokeStyle = 'rgba(255,255,255,0.55)'
  ctx.lineWidth = 1
  ctx.setLineDash([4, 4])
  ctx.strokeRect(x1 + 0.5, y1 + 0.5, w - 1, h - 1)
  ctx.restore()

  // 尺寸标签
  const sizeText = `${region.w} × ${region.h}`
  drawChip(x1 + w / 2 - 26, y1 + h / 2 - 10, sizeText, { bg: 'rgba(14,165,160,0.94)', color: '#fff' })

  // 坐标标签
  const coordText = `x ${region.x}  y ${region.y}`
  ctx.font = "600 11.5px 'Cascadia Code', Consolas, monospace"
  const tw = ctx.measureText(coordText).width + 14
  drawChip(x1, y1 - 25 >= 2 ? y1 - 25 : y1 + 4, coordText, { align: 'left' })
  if (tw > w + 30 && w < 90) {
    // 区域过窄时把坐标放到右侧，避免遮挡
  }

  // 中心点
  const [cx, cy] = devToScreen(region.x + region.w / 2, region.y + region.h / 2)
  ctx.save()
  ctx.strokeStyle = 'rgba(255,255,255,0.9)'
  ctx.lineWidth = 1.4
  ctx.beginPath()
  ctx.arc(cx, cy, 5, 0, Math.PI * 2)
  ctx.moveTo(cx - 8, cy)
  ctx.lineTo(cx + 8, cy)
  ctx.moveTo(cx, cy - 8)
  ctx.lineTo(cx, cy + 8)
  ctx.stroke()
  ctx.restore()

  // 八个控制点
  const handles = handlePositions(region)
  ctx.save()
  for (const hd of handles) {
    const [hx, hy] = devToScreen(hd.x, hd.y)
    ctx.fillStyle = '#ffffff'
    ctx.strokeStyle = '#0EA5A0'
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.rect(hx - 4, hy - 4, 8, 8)
    ctx.fill()
    ctx.stroke()
  }
  ctx.restore()
}

/** 相对区域中心的偏移点：从中心拉一条虚线到目标点，标注 Δx / Δy */
function drawOffsets(region, list) {
  const cx = region.x + region.w / 2
  const cy = region.y + region.h / 2
  const [ox, oy] = devToScreen(cx, cy)

  // 原点（区域中心）外圈，表明偏移的计量起点
  ctx.save()
  ctx.strokeStyle = 'rgba(124,58,237,0.85)'
  ctx.lineWidth = 1.5
  ctx.setLineDash([3, 3])
  ctx.beginPath()
  ctx.arc(ox, oy, 11, 0, Math.PI * 2)
  ctx.stroke()
  ctx.restore()

  list.forEach((p, i) => {
    const [sx, sy] = devToScreen(cx + p.dx, cy + p.dy)

    ctx.save()
    ctx.strokeStyle = 'rgba(124,58,237,0.7)'
    ctx.lineWidth = 1.2
    ctx.setLineDash([5, 4])
    ctx.beginPath()
    ctx.moveTo(ox, oy)
    ctx.lineTo(sx, sy)
    ctx.stroke()
    ctx.restore()

    ctx.save()
    ctx.strokeStyle = '#7C3AED'
    ctx.fillStyle = 'rgba(255,255,255,0.94)'
    ctx.lineWidth = 1.6
    ctx.beginPath()
    ctx.arc(sx, sy, 6, 0, Math.PI * 2)
    ctx.fill()
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(sx - 10, sy)
    ctx.lineTo(sx + 10, sy)
    ctx.moveTo(sx, sy - 10)
    ctx.lineTo(sx, sy + 10)
    ctx.stroke()
    ctx.restore()

    const label = `P${i + 1}  Δ${signed(p.dx)}, ${signed(p.dy)}`
    drawChip(sx + 12, sy - 26 >= 4 ? sy - 26 : sy + 12, label, { bg: 'rgba(109,40,217,0.94)', color: '#fff' })
  })
}

/** 取点过程中的实时预览：中心 → 光标 */
function drawPickPreview(region) {
  if (!hoverDev.value) return
  const cx = region.x + region.w / 2
  const cy = region.y + region.h / 2
  const [ox, oy] = devToScreen(cx, cy)
  const [sx, sy] = devToScreen(hoverDev.value.x + 0.5, hoverDev.value.y + 0.5)
  const dx = hoverDev.value.x - Math.round(cx)
  const dy = hoverDev.value.y - Math.round(cy)

  ctx.save()
  ctx.strokeStyle = 'rgba(124,58,237,0.9)'
  ctx.lineWidth = 1.4
  ctx.setLineDash([4, 4])
  ctx.beginPath()
  ctx.moveTo(ox, oy)
  ctx.lineTo(sx, sy)
  ctx.stroke()
  ctx.restore()

  // 光标正好压在已有点上时不再叠一个数值气泡，避免两个标签打架
  const tooClose = props.offsets.some((p) => Math.abs(p.dx - dx) < 8 && Math.abs(p.dy - dy) < 8)
  if (tooClose) return

  drawChip(sx + 12, sy + 12, `Δ${signed(dx)}, ${signed(dy)}`, { bg: 'rgba(109,40,217,0.92)', color: '#fff' })
}

function signed(v) {
  return v > 0 ? `+${v}` : String(v)
}

function handlePositions(r) {
  const { x, y, w, h } = r
  const cx = x + w / 2
  const cy = y + h / 2
  return [
    { name: 'nw', x, y },
    { name: 'n', x: cx, y },
    { name: 'ne', x: x + w, y },
    { name: 'e', x: x + w, y: cy },
    { name: 'se', x: x + w, y: y + h },
    { name: 's', x: cx, y: y + h },
    { name: 'sw', x, y: y + h },
    { name: 'w', x, y: cy },
  ]
}

function drawMatches() {
  const list = props.matches
  const max = 260
  const count = Math.min(list.length, max)
  ctx.save()
  for (let i = 0; i < count; i++) {
    const m = list[i]
    const [sx, sy] = devToScreen(m.x, m.y)
    if (sx < -10 || sy < -10 || sx > viewport.value.w + 10 || sy > viewport.value.h + 10) continue
    const first = i === 0
    ctx.strokeStyle = first ? '#F97316' : 'rgba(14,165,160,0.85)'
    ctx.lineWidth = first ? 1.8 : 1
    const r = first ? 9 : 5
    ctx.beginPath()
    ctx.arc(sx, sy, r, 0, Math.PI * 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(sx - r - 3, sy)
    ctx.lineTo(sx + r + 3, sy)
    ctx.moveTo(sx, sy - r - 3)
    ctx.lineTo(sx, sy + r + 3)
    ctx.stroke()
  }
  ctx.restore()

  if (props.bbox) {
    const [bx, by] = devToScreen(props.bbox.x, props.bbox.y)
    ctx.save()
    ctx.strokeStyle = 'rgba(249,115,22,0.9)'
    ctx.lineWidth = 1.4
    ctx.setLineDash([6, 4])
    ctx.strokeRect(bx, by, props.bbox.w * scale.value, props.bbox.h * scale.value)
    ctx.restore()
    if (list.length) {
      const total = props.matchTotal || list.length
      drawChip(bx, by - 24 >= 2 ? by - 24 : by + 4, `命中 ${total} 处 · 首个 ${list[0].x},${list[0].y}`, {
        bg: 'rgba(249,115,22,0.95)',
        color: '#fff',
      })
    }
  }
}

function drawAnchor(anchor) {
  const [ax, ay] = devToScreen(anchor.x + 0.5, anchor.y + 0.5)
  ctx.save()
  ctx.strokeStyle = 'rgba(255,255,255,0.85)'
  ctx.lineWidth = 1
  ctx.setLineDash([3, 3])
  ctx.beginPath()
  ctx.moveTo(origin.value.x, ay)
  ctx.lineTo(origin.value.x + origin.value.dw, ay)
  ctx.moveTo(ax, origin.value.y)
  ctx.lineTo(ax, origin.value.y + origin.value.dh)
  ctx.stroke()
  ctx.setLineDash([])

  ctx.strokeStyle = '#FF3B30'
  ctx.lineWidth = 2
  ctx.beginPath()
  ctx.arc(ax, ay, 7, 0, Math.PI * 2)
  ctx.stroke()
  ctx.fillStyle = '#FF3B30'
  ctx.beginPath()
  ctx.arc(ax, ay, 2, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  const label = `(${anchor.x}, ${anchor.y})  ${formatColor(anchor, props.colorFormat)}`
  drawChip(ax + 12, ay - 26 >= 4 ? ay - 26 : ay + 12, label, { bg: 'rgba(220,38,38,0.95)', color: '#fff' })
}

function drawCrosshair() {
  if (!hoverDev.value) return
  const [sx, sy] = devToScreen(hoverDev.value.x, hoverDev.value.y)
  ctx.save()
  ctx.strokeStyle = 'rgba(14,165,160,0.55)'
  ctx.lineWidth = 1
  ctx.setLineDash([4, 4])
  ctx.beginPath()
  ctx.moveTo(origin.value.x, sy)
  ctx.lineTo(origin.value.x + origin.value.dw, sy)
  ctx.moveTo(sx, origin.value.y)
  ctx.lineTo(sx, origin.value.y + origin.value.dh)
  ctx.stroke()
  ctx.restore()
}

function drawLoupe() {
  ensureSource()
  if (!sourceCanvas || !props.meta) return
  const bScale = frameScale.value
  const bmpW = props.meta.width
  const bmpH = props.meta.height
  const bx = Math.floor(hoverDev.value.x / bScale)
  const by = Math.floor(hoverDev.value.y / bScale)

  const cells = 11
  const cellSize = 10
  const size = cells * cellSize
  const half = (cells - 1) / 2

  const [sx, sy] = devToScreen(hoverDev.value.x, hoverDev.value.y)
  let lx = sx + 22
  let ly = sy + 22
  if (lx + size > viewport.value.w - 8) lx = sx - size - 22
  if (ly + size + 24 > viewport.value.h - 8) ly = sy - size - 24 - 22
  if (lx < 8) lx = 8
  if (ly < 8) ly = 8

  const sxStart = Math.max(0, bx - half)
  const syStart = Math.max(0, by - half)
  const w = Math.min(bmpW - sxStart, cells)
  const h = Math.min(bmpH - syStart, cells)

  ctx.save()
  ctx.shadowColor = 'rgba(15,23,42,0.35)'
  ctx.shadowBlur = 14
  ctx.fillStyle = '#0b1220'
  roundRect(ctx, lx - 5, ly - 5, size + 10, size + 10, 8)
  ctx.fill()
  ctx.restore()

  ctx.save()
  ctx.imageSmoothingEnabled = false
  ctx.drawImage(sourceCanvas, sxStart, syStart, w, h, lx, ly, w * cellSize, h * cellSize)

  // 网格
  ctx.strokeStyle = 'rgba(148,163,184,0.22)'
  ctx.lineWidth = 1
  ctx.beginPath()
  for (let i = 1; i < cells; i++) {
    ctx.moveTo(lx + i * cellSize, ly)
    ctx.lineTo(lx + i * cellSize, ly + size)
    ctx.moveTo(lx, ly + i * cellSize)
    ctx.lineTo(lx + size, ly + i * cellSize)
  }
  ctx.stroke()

  // 中心像素高亮
  const cx = lx + (bx - sxStart) * cellSize
  const cy = ly + (by - syStart) * cellSize
  ctx.strokeStyle = '#FF3B30'
  ctx.lineWidth = 2
  ctx.strokeRect(cx - 0.5, cy - 0.5, cellSize + 1, cellSize + 1)
  ctx.restore()

  const label = hoverColorText.value || '取色中…'
  ctx.font = "600 11px 'Cascadia Code', Consolas, monospace"
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  const labelW = Math.max(size, ctx.measureText(label).width + 34)
  const barY = ly + size + 8

  ctx.save()
  ctx.shadowColor = 'rgba(15,23,42,0.3)'
  ctx.shadowBlur = 10
  ctx.fillStyle = '#0b1220'
  roundRect(ctx, lx - 5, barY - 4, labelW + 10, 26, 7)
  ctx.fill()
  ctx.restore()

  ctx.fillStyle = '#e2e8f0'
  // 色块
  ctx.fillStyle = toHex(hoverColor.value) || '#334155'
  roundRect(ctx, lx + 3, barY + 2, 14, 14, 3)
  ctx.fill()

  ctx.fillStyle = '#e2e8f0'
  ctx.fillText(label, lx + 23, barY + 9.5)
}

/* ------------------------------ 交互 ------------------------------ */
function canvasPoint(ev) {
  const rect = canvasRef.value.getBoundingClientRect()
  return { x: ev.clientX - rect.left, y: ev.clientY - rect.top }
}

function pickHoverColor(devPt) {
  ensureSource()
  if (!sourceCanvas || !sourceCtx || !props.meta) return ''
  const bScale = frameScale.value
  const px = Math.floor(devPt.x / bScale)
  const py = Math.floor(devPt.y / bScale)
  if (px < 0 || py < 0 || px >= props.meta.width || py >= props.meta.height) return ''
  try {
    const d = sourceCtx.getImageData(px, py, 1, 1).data
    return '#' + [d[0], d[1], d[2]].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()
  } catch {
    return ''
  }
}

function hitHandle(sx, sy) {
  if (!props.region) return null
  for (const hd of handlePositions(props.region)) {
    const [hx, hy] = devToScreen(hd.x, hd.y)
    if (Math.abs(hx - sx) <= 7 && Math.abs(hy - sy) <= 7) return hd.name
  }
  return null
}

function insideRegion(devPt) {
  const r = props.region
  if (!r) return false
  return devPt.x >= r.x && devPt.x <= r.x + r.w && devPt.y >= r.y && devPt.y <= r.y + r.h
}

function clampPanValue(x, y) {
  const dw = deviceW.value * scale.value
  const dh = deviceH.value * scale.value
  const maxX = Math.max(0, (dw - viewport.value.w) / 2)
  const maxY = Math.max(0, (dh - viewport.value.h) / 2)
  return {
    x: Math.max(-maxX, Math.min(maxX, x)),
    y: Math.max(-maxY, Math.min(maxY, y)),
  }
}

/** 节流发送拖动位置：够间隔就立刻发，否则攒着按节奏补发最新位置（中间的点直接丢） */
function queueTouchMove(p) {
  pendingMove = p
  const now = performance.now()
  const wait = TOUCH_MOVE_MS - (now - lastMoveAt)
  if (wait <= 0) flushTouchMove()
  else if (!moveTimer) {
    moveTimer = setTimeout(() => {
      moveTimer = 0
      flushTouchMove()
    }, wait)
  }
}

function flushTouchMove() {
  clearTimeout(moveTimer)
  moveTimer = 0
  if (!pendingMove) return
  const p = pendingMove
  pendingMove = null
  lastMoveAt = performance.now()
  emit('touch', { phase: 'move', x: p.x, y: p.y })
}

function onPointerDown(ev) {
  // 还没有画面（等待设备 / 未载入图片）：不进入框选、取色或平移
  if (!hasFrame.value) return
  canvasRef.value.focus()
  const pt = canvasPoint(ev)
  const dev = screenToDev(pt.x, pt.y)

  // 平移：鼠标右键 / 中键 / Alt / 空格 / 「移动画面」开关
  if (ev.button === 2 || ev.button === 1 || props.panMode || ev.altKey || spaceDown.value) {
    ev.preventDefault()
    drag.value = { type: 'pan', startClient: { x: ev.clientX, y: ev.clientY }, startPan: { ...pan.value } }
    canvasRef.value.style.cursor = 'grabbing'
    canvasRef.value.setPointerCapture(ev.pointerId)
    return
  }
  if (ev.button !== 0) return

  // 实时触控（录屏模式）：按下就立刻在真机上按下，之后的位置边拖边发，抬手再抬起，
  // 期间不冻结、不取色、不框选
  if (props.liveTouch) {
    const o = origin.value
    // 点在画面外的留白上不算，否则 screenToDev 会把坐标夹到边缘，变成一次莫名其妙贴边的点击
    if (pt.x < o.x || pt.x > o.x + o.dw || pt.y < o.y || pt.y > o.y + o.dh) return
    ev.preventDefault()
    canvasRef.value.style.cursor = 'grabbing'
    try {
      canvasRef.value.setPointerCapture(ev.pointerId)
    } catch {}
    const start = { x: Math.round(dev.x), y: Math.round(dev.y) }
    liveGesture = { startDev: start, lastDev: start, startClient: { x: ev.clientX, y: ev.clientY }, moved: false }
    pendingMove = null
    lastMoveAt = 0
    emit('touch', { phase: 'down', x: start.x, y: start.y })
    return
  }

  // 控件树模式：单击 = 选控件。命中测试放在 App 里（那边才有节点表），这里只给设备坐标
  if (props.mode === 'node') {
    emit('interact')
    emit('select-node', { x: Math.round(dev.x), y: Math.round(dev.y) })
    return
  }

  if (props.mode === 'color') {
    emit('interact')
    emit('pick', { x: Math.floor(dev.x), y: Math.floor(dev.y) })
    return
  }

  // 取点模式：点击只记录相对中心的偏移，不改动区域本身
  if (props.mode === 'region' && props.offsetPicking) {
    emit('interact')
    emit('pick-offset', { x: Math.round(dev.x), y: Math.round(dev.y) })
    return
  }

  const sx = pt.x
  const sy = pt.y
  const handle = hitHandle(sx, sy)
  // 区域四边用「边坐标」，右/下边可以正好等于屏幕宽高
  const edge = screenToDevEdge(sx, sy)
  // 画面外的灰色留白也算「区域外」，否则贴着边缘的选区会把留白处的点击误判成「移动区域」
  const o = origin.value
  const inImage = sx >= o.x && sx <= o.x + o.dw && sy >= o.y && sy <= o.y + o.dh
  const type = handle ? 'resize' : inImage && insideRegion(dev) ? 'move' : 'new'

  if (props.autoResume) {
    // 先不动手：等确认是真的在拖拽再冻结画面 / 清空旧区域，
    // 这样「单击画面」可以继续用来恢复实时（见 onPointerUp）
    drag.value = {
      type,
      handle,
      startClient: { x: ev.clientX, y: ev.clientY },
      startDev: type === 'new' ? screenToDevEdge(sx, sy, true) : edge,
      startRegion: props.region ? { ...props.region } : null,
      pending: true,
    }
    canvasRef.value.setPointerCapture(ev.pointerId)
    return
  }

  emit('interact')
  if (type === 'resize') {
    drag.value = { type, handle, startRegion: { ...props.region } }
  } else if (type === 'move') {
    drag.value = { type, startDev: edge, startRegion: { ...props.region } }
  } else {
    drag.value = { type, startDev: screenToDevEdge(sx, sy, true) }
    emit('update:region', null)
  }
  canvasRef.value.setPointerCapture(ev.pointerId)
}

function onPointerMove(ev) {
  const canvas = canvasRef.value
  if (!hasFrame.value) {
    if (hoverDev.value || hoverEdge.value) {
      hoverDev.value = null
      hoverEdge.value = null
      hoverColor.value = ''
      emit('hover', null)
    }
    if (canvas) canvas.style.cursor = 'default'
    return
  }
  const pt = canvasPoint(ev)
  const dev = screenToDev(pt.x, pt.y)
  const edge = screenToDevEdge(pt.x, pt.y, true)
  hoverDev.value = { x: Math.floor(dev.x), y: Math.floor(dev.y) }
  // 读数用边界坐标：贴近画面边缘时直接显示 2880 / 1800，和选区口径保持一致
  hoverEdge.value = { x: Math.floor(edge.x), y: Math.floor(edge.y) }
  if (props.mode === 'color') hoverColor.value = pickHoverColor(hoverDev.value)
  // 把光标下的颜色一起抛出去：C 复制 / Shift 换格式不必先点出锚点
  emit('hover', { ...hoverEdge.value, hex: props.mode === 'color' ? hoverColor.value : '' })

  // 平移优先于实时触控：放大后要靠右键（或中键 / Alt / 空格）拖着画面看别处，
  // 这条必须排在 liveTouch 分支之前，否则右键按下虽然进了 pan，移动却全被触控分支拦掉
  const panDrag = drag.value
  if (panDrag && panDrag.type === 'pan') {
    pan.value = clampPanValue(
      panDrag.startPan.x + (ev.clientX - panDrag.startClient.x),
      panDrag.startPan.y + (ev.clientY - panDrag.startClient.y),
    )
    canvas.style.cursor = 'grabbing'
    schedule()
    return
  }

  // 控件树模式：不框选、不触控，光标保持十字等待点选
  if (props.mode === 'node') {
    canvas.style.cursor = 'crosshair'
    schedule()
    return
  }

  // 实时触控：边拖边把位置发给真机（超过 8px 才算拖动，避免手抖把点击变成滑动）
  if (props.liveTouch) {
    if (liveGesture) {
      const p = { x: Math.round(dev.x), y: Math.round(dev.y) }
      liveGesture.lastDev = p
      if (!liveGesture.moved) {
        const moved = Math.hypot(ev.clientX - liveGesture.startClient.x, ev.clientY - liveGesture.startClient.y)
        if (moved > CLICK_SLOP) liveGesture.moved = true
      }
      if (liveGesture.moved) queueTouchMove(p)
    }
    if (canvasRef.value) canvasRef.value.style.cursor = liveGesture ? 'grabbing' : 'pointer'
    return
  }

  const d = drag.value
  if (d) {
    if (d.pending) {
      // 超过阈值才算拖拽：这时才冻结画面，并让「新建框选」清掉旧区域
      const moved = Math.hypot(ev.clientX - d.startClient.x, ev.clientY - d.startClient.y)
      if (moved < CLICK_SLOP) return
      d.pending = false
      emit('interact')
      if (d.type === 'new') emit('update:region', null)
    }
    if (d.type === 'pan') {
      pan.value = clampPanValue(
        d.startPan.x + (ev.clientX - d.startClient.x),
        d.startPan.y + (ev.clientY - d.startClient.y),
      )
      schedule()
      return
    }
    if (d.type === 'new') {
      const edge = screenToDevEdge(pt.x, pt.y, true)
      // 起点 floor、终点 ceil：光标扫过的像素都算进选区，
      // 这样拖到画面边缘时正好框满整屏（不会出现 2879 × 1799）
      const left = Math.max(0, Math.min(deviceW.value - 1, Math.floor(Math.min(d.startDev.x, edge.x))))
      const top = Math.max(0, Math.min(deviceH.value - 1, Math.floor(Math.min(d.startDev.y, edge.y))))
      const right = Math.min(deviceW.value, Math.ceil(Math.max(d.startDev.x, edge.x)))
      const bottom = Math.min(deviceH.value, Math.ceil(Math.max(d.startDev.y, edge.y)))
      emit('update:region', {
        x: left,
        y: top,
        w: Math.max(1, right - left),
        h: Math.max(1, bottom - top),
      })
      return
    }
    if (d.type === 'move') {
      const edge = screenToDevEdge(pt.x, pt.y)
      const dx = Math.round(edge.x - d.startDev.x)
      const dy = Math.round(edge.y - d.startDev.y)
      const r = d.startRegion
      emit('update:region', {
        x: Math.max(0, Math.min(Math.max(0, deviceW.value - r.w), r.x + dx)),
        y: Math.max(0, Math.min(Math.max(0, deviceH.value - r.h), r.y + dy)),
        w: r.w,
        h: r.h,
      })
      return
    }
    if (d.type === 'resize') {
      emit('update:region', resizeRegion(d.startRegion, d.handle, screenToDevEdge(pt.x, pt.y, true)))
      return
    }
  }

  // 光标反馈
  if (props.panMode) {
    canvas.style.cursor = 'grab'
  } else if (props.offsetPicking) {
    canvas.style.cursor = 'crosshair'
  } else if (props.mode === 'color') {
    canvas.style.cursor = 'crosshair'
  } else if (hitHandle(pt.x, pt.y)) {
    const h = hitHandle(pt.x, pt.y)
    canvas.style.cursor = h === 'n' || h === 's' ? 'ns-resize' : h === 'e' || h === 'w' ? 'ew-resize' : h === 'ne' || h === 'sw' ? 'nesw-resize' : 'nwse-resize'
  } else if (insideRegion(dev)) {
    canvas.style.cursor = 'move'
  } else {
    canvas.style.cursor = 'crosshair'
  }
  schedule()
}

function resizeRegion(start, handle, dev) {
  let x1 = start.x
  let y1 = start.y
  let x2 = start.x + start.w
  let y2 = start.y + start.h
  // 左/上边向下取整、右/下边向上取整：光标碰到的像素都算进选区，
  // 这样把控制点拖到画面边缘时正好是满屏，不会再少 1px
  const dxLeft = Math.floor(dev.x)
  const dxRight = Math.ceil(dev.x)
  const dyTop = Math.floor(dev.y)
  const dyBottom = Math.ceil(dev.y)

  if (handle.includes('w')) x1 = Math.min(dxLeft, x2 - 1)
  if (handle.includes('e')) x2 = Math.max(dxRight, x1 + 1)
  if (handle.includes('n')) y1 = Math.min(dyTop, y2 - 1)
  if (handle.includes('s')) y2 = Math.max(dyBottom, y1 + 1)

  x1 = Math.max(0, x1)
  y1 = Math.max(0, y1)
  x2 = Math.min(deviceW.value, x2)
  y2 = Math.min(deviceH.value, y2)

  return { x: x1, y: y1, w: Math.max(1, x2 - x1), h: Math.max(1, y2 - y1) }
}

function onPointerUp(ev) {
  // 实时触控：抬手就发 up（坐标用抬起点，最后一段位移不会丢）
  if (liveGesture) {
    liveGesture = null
    clearTimeout(moveTimer)
    moveTimer = 0
    pendingMove = null
    if (canvasRef.value) {
      canvasRef.value.style.cursor = 'pointer'
      try {
        canvasRef.value.releasePointerCapture(ev.pointerId)
      } catch {}
    }
    const pt = canvasPoint(ev)
    const end = screenToDev(pt.x, pt.y)
    emit('touch', { phase: 'up', x: Math.round(end.x), y: Math.round(end.y) })
    return
  }

  const d = drag.value
  if (d) {
    drag.value = null
    if (d.pending) {
      // 没有拖动 = 一次单击：
      // 只有单击「选区外」才取消框选并恢复实时；单击选区内属于选中状态的操作区，不做任何处理
      if (props.autoResume && props.mode === 'region' && d.type === 'new') {
        if (props.frozen) emit('resume')
        emit('clear-region')
      }
    } else if (props.autoResume && props.mode === 'region' && d.type === 'new' && isTinySelection()) {
      // 拖出来的框小到没有意义（手抖 / 误触），按单击处理：取消碎框并恢复实时
      if (props.frozen) emit('resume')
      emit('clear-region')
    } else if (d.type === 'new' && (!props.region || (props.region.w < 3 && props.region.h < 3))) {
      // 没有拖出有效区域（纯点击 / 极小拖拽）＝取消框选，让 App 按设置决定是否恢复实时
      emit('clear-region')
    }
    schedule()
  }
  if (canvasRef.value) {
    // 实时触控下松手回到「可点击真机」的光标，而不是框选模式的默认箭头
    canvasRef.value.style.cursor = props.liveTouch ? 'pointer' : props.panMode ? 'grab' : ''
  }
  try {
    canvasRef.value.releasePointerCapture(ev.pointerId)
  } catch {}
}

/** 当前框选在屏幕上的尺寸是否小到应该当成单击（CSS px） */
function isTinySelection() {
  const r = props.region
  if (!r) return true
  const s = scale.value || 1
  return r.w * s < MIN_SELECT_CSS && r.h * s < MIN_SELECT_CSS
}

/** 手势被打断（切窗口 / 系统取消）：告诉真机取消这一次触摸，别让它一直按着 */
function onPointerCancel(ev) {
  if (liveGesture) {
    const last = liveGesture.lastDev
    liveGesture = null
    clearTimeout(moveTimer)
    moveTimer = 0
    pendingMove = null
    if (canvasRef.value) canvasRef.value.style.cursor = 'pointer'
    try {
      canvasRef.value?.releasePointerCapture(ev?.pointerId)
    } catch {}
    emit('touch', { phase: 'cancel', x: last.x, y: last.y })
    return
  }
  // 框选 / 平移被打断：直接丢弃，别让 drag 卡住导致后续手势全部失灵
  if (drag.value) {
    drag.value = null
    schedule()
  }
}

function onPointerLeave() {
  hoverDev.value = null
  hoverEdge.value = null
  hoverColor.value = ''
  emit('hover', null)
  if (!drag.value) schedule()
}

function onWheel(ev) {
  if (!ev.ctrlKey || !hasFrame.value) return
  ev.preventDefault()
  zoomBy(ev.deltaY < 0 ? 1.12 : 1 / 1.12)
}

function zoomBy(factor) {
  const next = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, zoom.value * factor))
  if (next === zoom.value) return
  zoom.value = next
  pan.value = next <= 1.001 ? { x: 0, y: 0 } : clampPanValue(pan.value.x, pan.value.y)
  schedule()
}

/** 原画 1:1：一个设备像素对应一个 CSS 像素 */
function zoomToActual() {
  const target = 1 / fitScale.value
  zoom.value = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, target))
  pan.value = clampPanValue(pan.value.x, pan.value.y)
  emit('request-original')
  schedule()
}

function resetZoom() {
  zoom.value = 1
  pan.value = { x: 0, y: 0 }
  schedule()
}

function toggleGrid() {
  showGrid.value = !showGrid.value
  schedule()
}

function onKeyDown(ev) {
  const step = ev.shiftKey ? 10 : 1
  const map = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
  if (map[ev.key]) {
    ev.preventDefault()
    if (props.mode === 'region' && props.region) {
      const [dx, dy] = map[ev.key]
      const r = props.region
      emit('update:region', {
        x: Math.max(0, Math.min(deviceW.value - r.w, r.x + dx)),
        y: Math.max(0, Math.min(deviceH.value - r.h, r.y + dy)),
        w: r.w,
        h: r.h,
      })
    } else if (props.mode === 'color' && props.anchor) {
      const [dx, dy] = map[ev.key]
      emit('pick', {
        x: Math.max(0, Math.min(deviceW.value - 1, props.anchor.x + dx)),
        y: Math.max(0, Math.min(deviceH.value - 1, props.anchor.y + dy)),
      })
    }
    return
  }
  if (ev.key === 'Escape') {
    if (props.offsetPicking) {
      emit('update:offsetPicking', false)
      return
    }
    if (props.mode === 'region') emit('clear-region')
    return
  }
  if (ev.key === 'Delete' || ev.key === 'Backspace') {
    if (props.mode === 'region') emit('clear-region')
  }
  if (ev.key === 'p' || ev.key === 'P') {
    if (props.mode === 'region' && props.region) {
      ev.preventDefault()
      emit('update:offsetPicking', !props.offsetPicking)
    }
    return
  }
  if (ev.key === 'r' || ev.key === 'R') {
    emit('resume')
  }
  if (ev.key === '+' || ev.key === '=') {
    ev.preventDefault()
    zoomBy(1.25)
    return
  }
  if (ev.key === '-' || ev.key === '_') {
    ev.preventDefault()
    zoomBy(1 / 1.25)
    return
  }
  if (ev.key === '0') {
    ev.preventDefault()
    resetZoom()
    return
  }
  if (ev.key === 'f' || ev.key === 'F') {
    ev.preventDefault()
    resetZoom()
    return
  }
  if (ev.key === 'o' || ev.key === 'O') {
    ev.preventDefault()
    zoomToActual()
    return
  }
  if (ev.key === 'h' || ev.key === 'H') {
    ev.preventDefault()
    emit('update:panMode', !props.panMode)
    return
  }
  if (ev.key === 'g' || ev.key === 'G') {
    ev.preventDefault()
    toggleGrid()
    return
  }
  if (ev.key === '1') {
    ev.preventDefault()
    emit('update:mode', 'region')
    return
  }
  if (ev.key === '2') {
    ev.preventDefault()
    emit('update:mode', 'color')
    return
  }
  if (ev.key === '3') {
    ev.preventDefault()
    // 没抓过层级也放行：App 会在进入模式时先抓一次，不然这个键看起来是坏的
    emit('update:mode', 'node')
    return
  }
  if (ev.key === 't' || ev.key === 'T') {
    ev.preventDefault()
    emit('update:showToolbar', !props.showToolbar)
  }
}

function onKeyupSpace(ev) {
  // 实时点击期间空格发给真机，不再兼职「按住平移」，否则一次按压既打字又平移
  if (props.liveTouch) return
  if (ev.code === 'Space' && ev.target?.tagName !== 'INPUT' && ev.target?.tagName !== 'TEXTAREA') {
    spaceDown.value = false
  }
}

function onKeydownSpace(ev) {
  if (props.liveTouch) return
  if (ev.code === 'Space' && ev.target?.tagName !== 'INPUT' && ev.target?.tagName !== 'TEXTAREA') {
    spaceDown.value = true
  }
}

let ro = null
onMounted(() => {
  resize()
  ro = new ResizeObserver(() => resize())
  ro.observe(stageRef.value)
  window.addEventListener('keyup', onKeyupSpace)
  window.addEventListener('keydown', onKeydownSpace)
})

onBeforeUnmount(() => {
  ro?.disconnect()
  window.removeEventListener('keyup', onKeyupSpace)
  window.removeEventListener('keydown', onKeydownSpace)
  if (rafId) cancelAnimationFrame(rafId)
  if (sourceCanvas) sourceCanvas = null
})

watch(
  () => props.bitmap,
  (bmp) => {
    if (!bmp) {
      sourceCanvas = null
      sourceCtx = null
      sourceDirty = true
      schedule()
      return
    }
    // 只标脏、不立刻拷贝：真要读像素（放大镜 / 悬停取色）时才重建，录屏 60fps 时省掉每帧一次全图拷贝
    sourceDirty = true
    schedule()
  },
  { immediate: true },
)

watch(
  () => [props.mode, props.region, props.anchor, props.matches, props.bbox, props.frozen, props.offsets, props.offsetPicking, props.colorFormat],
  schedule,
  { deep: true },
)
watch(() => [props.meta?.deviceWidth, props.meta?.deviceHeight], schedule)

// 控件树单独监听、不并进上面那个 deep 监视：一帧树上千个节点，deep 遍历会把框选拖动拖慢
watch(() => props.nodes, schedule)
watch(() => [props.nodeIndex, props.nodeBoxes, props.windows], schedule)
</script>

<style scoped>
.stage {
  position: absolute;
  inset: 0;
  overflow: hidden;
  container-type: inline-size;
}

.stage-canvas {
  display: block;
  width: 100%;
  height: 100%;
  outline: none;
  touch-action: none;
}

.stage.mode-color .stage-canvas {
  cursor: crosshair;
}

.stage.picking-offset .stage-canvas {
  cursor: crosshair;
}

/* 等待画面时（设备还没出第一帧 / 图片还没载入）：保持普通箭头，不暗示可以框选 */
.stage.no-frame .stage-canvas {
  cursor: default;
}

.overlay-toggle {
  position: absolute;
  top: 12px;
  left: 12px;
  width: 28px;
  height: 28px;
  border-radius: 9px;
  border: 1px solid rgba(226, 232, 240, 0.95);
  background: rgba(255, 255, 255, 0.86);
  backdrop-filter: blur(10px);
  color: #64748b;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  z-index: 6;
  opacity: 0.5;
  transition: all 0.15s;
  font-size: 14px;
}

.overlay-toggle:hover {
  opacity: 1;
  color: #0b8480;
  background: #fff;
  box-shadow: 0 4px 12px rgba(15, 23, 42, 0.1);
}

.overlay-toggle.off {
  opacity: 0.75;
  color: #0ea5a0;
  border-color: #b7e6e3;
}

.stage-tools {
  position: absolute;
  top: 14px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 5px 8px;
  background: rgba(255, 255, 255, 0.94);
  backdrop-filter: blur(12px);
  border: 1px solid rgba(226, 232, 240, 0.9);
  border-radius: 12px;
  box-shadow: 0 6px 20px rgba(15, 23, 42, 0.1);
  z-index: 4;
}

.seg {
  display: flex;
  gap: 2px;
  background: #f1f5f9;
  border-radius: 9px;
  padding: 2px;
}

.seg button {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  border: none;
  background: transparent;
  font-size: 12px;
  color: #64748b;
  padding: 5px 10px;
  border-radius: 7px;
  cursor: pointer;
  transition: all 0.15s;
  font-family: inherit;
  white-space: nowrap;
}

.seg button:hover {
  color: #0f766e;
}

.seg button.active {
  background: #fff;
  color: #0b8480;
  font-weight: 600;
  box-shadow: 0 1px 4px rgba(15, 23, 42, 0.12);
}

.tool-sep {
  width: 1px;
  height: 18px;
  background: #e2e8f0;
}

.icon-btn {
  border: none;
  background: transparent;
  color: #64748b;
  width: 26px;
  height: 26px;
  border-radius: 7px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: all 0.15s;
}

.icon-btn:hover {
  background: #f1f5f9;
  color: #0b8480;
}

.icon-btn.active {
  background: #eef8f8;
  color: #0ea5a0;
}

.preset-btn {
  border: 1px solid transparent;
  background: transparent;
  color: #475569;
  font-size: 11.5px;
  line-height: 1;
  padding: 6px 8px;
  border-radius: 7px;
  cursor: pointer;
  font-family: inherit;
  white-space: nowrap;
  transition: all 0.15s;
}

.preset-btn:hover {
  background: #f1f5f9;
  color: #0b8480;
}

.preset-btn.active {
  background: #eef8f8;
  color: #0b8480;
  font-weight: 600;
  border-color: #cdeae8;
}

.zoom-label {
  border: none;
  background: transparent;
  font-size: 11px;
  color: #475569;
  cursor: pointer;
  width: 44px;
  font-family: var(--app-mono);
}

.stage-hint {
  position: absolute;
  bottom: 12px;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  align-items: center;
  justify-content: center;
  flex-wrap: wrap;
  max-width: calc(100% - 24px);
  gap: 7px;
  font-size: 11.5px;
  color: #64748b;
  background: rgba(255, 255, 255, 0.92);
  backdrop-filter: blur(10px);
  padding: 6px 12px;
  border-radius: 9px;
  border: 1px solid rgba(226, 232, 240, 0.9);
  white-space: nowrap;
  z-index: 3;
  pointer-events: none;
}

.stage-hint b {
  color: #0b8480;
  font-weight: 600;
}

.stage-hint .dot {
  color: #cbd5e1;
}

.coord-readout {
  position: absolute;
  bottom: 52px;
  right: 14px;
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  color: #1e293b;
  background: rgba(255, 255, 255, 0.94);
  border: 1px solid rgba(226, 232, 240, 0.9);
  padding: 5px 10px;
  border-radius: 8px;
  z-index: 3;
  pointer-events: none;
}

.coord-readout .c-label {
  color: #94a3b8;
  font-size: 10px;
  margin-right: -2px;
}

.coord-readout .swatch {
  width: 14px;
  height: 14px;
  border-radius: 4px;
}

.coord-readout .c-hex {
  font-weight: 600;
}

.stage-empty {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  color: #94a3b8;
  pointer-events: none;
}

.stage-empty .empty-icon {
  font-size: 42px;
  color: #cbd5e1;
  margin-bottom: 6px;
}

.stage-empty p {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: #64748b;
}

.stage-empty span {
  font-size: 12px;
}

.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.2s;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}

/* 画布区域较窄时：工具条换行、底部提示收紧 */
@container (max-width: 560px) {
  .stage-tools {
    left: 8px;
    right: 8px;
    transform: none;
    flex-wrap: wrap;
    justify-content: center;
    gap: 4px;
    padding: 4px 6px;
  }

  .seg button {
    padding: 5px 8px;
    font-size: 11.5px;
  }

  .stage-hint {
    left: 8px;
    right: 8px;
    transform: none;
    flex-wrap: wrap;
    justify-content: center;
    white-space: normal;
    text-align: center;
    font-size: 10.5px;
    row-gap: 2px;
    padding: 5px 8px;
  }

  .coord-readout {
    bottom: 96px;
  }
}
</style>
