<template>
  <el-dialog
    :model-value="modelValue"
    width="660px"
    top="7vh"
    append-to-body
    class="settings-dialog"
    :show-close="true"
    @update:model-value="(v) => emit('update:modelValue', v)"
  >
    <template #header>
      <div class="dlg-head">
        <span class="dlg-icon"><el-icon><Setting /></el-icon></span>
        <div class="dlg-text">
          <div class="dlg-title">设置</div>
          <div class="dlg-sub">通用选项与快捷键帮助</div>
        </div>
      </div>
    </template>

    <el-tabs v-model="tab" class="dlg-tabs">
      <el-tab-pane label="通用" name="general">
        <div class="set-row">
          <div class="set-text">
            <div class="set-label">画面工具栏</div>
            <div class="set-desc">画面上方浮动的模式 / 缩放工具条是否显示（任何时候都能用 T 键切换）</div>
          </div>
          <el-switch :model-value="toolbar" @update:model-value="(v) => emit('update:toolbar', v)" />
        </div>

        <div class="set-row">
          <div class="set-text">
            <div class="set-label">自动恢复实时画面</div>
            <div class="set-desc">
              框选 / 取色会冻结画面，取消时自动恢复实时：<strong>单击选区外</strong>、按 <strong>Esc</strong> /
              <strong>Delete</strong>、或点右侧「清空」都会解除冻结（单击选区内保持冻结，方便拖动 / 缩放选区）。
              开启后切换模式也会跟着调：带着锚点切到「区域框选」恢复实时，切回「锚点取色」重新冻结。
              关闭后改为按下鼠标立刻冻结，且不再自动恢复。
            </div>
          </div>
          <el-switch :model-value="autoResume" @update:model-value="(v) => emit('update:autoResume', v)" />
        </div>

        <div class="set-row">
          <div class="set-text">
            <div class="set-label">颜色格式</div>
            <div class="set-desc">锚点取色时按 C 复制出来的文本格式，按 Shift 可临时切换</div>
          </div>
          <el-select
            :model-value="colorFormat"
            size="small"
            class="fmt-select"
            @update:model-value="(v) => emit('update:colorFormat', v)"
          >
            <el-option v-for="f in COLOR_FORMATS" :key="f.key" :label="`${f.label} · ${f.example}`" :value="f.key" />
          </el-select>
        </div>

        <div class="set-row">
          <div class="set-text">
            <div class="set-label">坐标格式</div>
            <div class="set-desc">
              区域框选时按 C 复制坐标：已框选复制整块选区 [x, y, w, h]，未框选复制光标位置 [x, y, 0, 0]；Shift 循环切换
            </div>
          </div>
          <el-select
            :model-value="coordFormat"
            size="small"
            class="fmt-select"
            @update:model-value="(v) => emit('update:coordFormat', v)"
          >
            <el-option
              v-for="f in COORD_FORMATS"
              :key="f.key"
              :label="f.example ? `${f.label} · ${f.example}` : f.label"
              :value="f.key"
            />
          </el-select>
        </div>

        <div v-if="coordFormatKey === 'custom'" class="set-block">
          <div class="set-text">
            <div class="set-label">自定义模板</div>
            <div class="set-desc">
              在这里写出要复制的代码，占位符会替换成实际数值，原样输出（不会执行）：
              <span class="ph-list">
                <span v-for="p in COORD_PLACEHOLDERS" :key="p.key" class="ph mono" :title="p.desc">{{ p.key }}</span>
              </span>
            </div>
          </div>
          <el-input
            :model-value="coordTemplate"
            type="textarea"
            :rows="2"
            resize="none"
            class="tpl-input"
            placeholder="在此填写坐标模板…"
            @update:model-value="(v) => emit('update:coordTemplate', v)"
          />
          <div class="tpl-foot">
            <span v-if="!coordTemplate" class="tpl-hint">模板为空时按 C 不会复制任何内容</span>
            <span v-else class="tpl-hint">按 C 会按此模板复制</span>
            <el-button
              v-if="coordTemplate"
              link
              size="small"
              type="primary"
              @click="emit('update:coordTemplate', '')"
            >
              清空
            </el-button>
          </div>
        </div>

        <div class="set-block">
          <div class="set-text">
            <div class="set-label">连接引擎</div>
            <div class="set-desc">
              用哪条路径和手机通信。<strong>USB 接口同一时刻只能被一个程序占用</strong>：
              <span class="mono">ADB 命令</span>由开发服务器起 adb 进程（功能最全，含无线调试 / mDNS），
              <span class="mono">USB 直连</span>直接在浏览器里用 WebUSB 说 ADB 协议 ——
              不需要 platform-tools，也不需要 Node 后端，打包成静态页面照样能用。
              从 adb 切到 USB 直连时会自动执行 <span class="mono">adb kill-server</span> 释放接口。
            </div>
          </div>
          <div class="engine-list">
            <button
              v-for="e in engines"
              :key="e.id"
              type="button"
              class="engine-card"
              :class="{ active: e.id === engine, off: !e.ok }"
              :title="e.ok ? e.detail : e.error || '当前不可用'"
              @click="pickEngine(e)"
            >
              <div class="engine-head">
                <span class="engine-name">{{ e.label }}</span>
                <span class="engine-flag" :class="e.ok ? 'ok' : 'bad'">{{ e.ok ? '可用' : '不可用' }}</span>
                <el-icon v-if="e.id === engine" class="engine-check"><Select /></el-icon>
              </div>
              <div class="engine-desc">{{ e.desc }}</div>
              <div class="engine-meta">{{ e.ok ? e.detail || '已就绪' : e.error || '不可用' }}</div>
            </button>
          </div>
        </div>

        <div class="about-box">
          <div class="about-row">
            <span>{{ engineLabel || 'ADB' }}</span>
            <b class="mono">{{ env?.version || env?.error || '未就绪' }}</b>
          </div>
          <div v-if="env?.adbPath" class="about-row">
            <span>路径</span>
            <b class="mono ellipsis">{{ env.adbPath }}</b>
          </div>
          <div v-if="env?.platform" class="about-row">
            <span>运行时</span>
            <b class="mono">
              {{ env.platformLabel || env.platform }}<template v-if="env.node"> · Node {{ env.node }}</template>
            </b>
          </div>
        </div>
      </el-tab-pane>

      <el-tab-pane label="帮助 · 快捷键" name="help">
        <div class="help-intro">
          把鼠标放到画面里再按键即可生效；<span class="mono">Ctrl</span> 与 <span class="mono">⌘</span> 通用。
        </div>
        <div class="help-scroll">
          <section v-for="group in SHORTCUTS" :key="group.group" class="help-group">
            <h4>{{ group.group }}</h4>
            <div v-for="item in group.items" :key="item.desc" class="help-item">
              <span class="help-keys">
                <template v-for="(k, i) in item.keys" :key="`${k}-${i}`">
                  <span v-if="i > 0" class="help-plus">+</span>
                  <span class="kbd">{{ k }}</span>
                </template>
              </span>
              <span class="help-desc">{{ item.desc }}</span>
            </div>
          </section>
        </div>
      </el-tab-pane>
    </el-tabs>
  </el-dialog>
</template>

<script setup>
import { computed, ref } from 'vue'
import { ElMessage } from 'element-plus'
import { COLOR_FORMATS } from '../utils/color'
import {
  COORD_FORMATS,
  COORD_PLACEHOLDERS,
  DEFAULT_COORD_TEMPLATE,
  normalizeCoordFormat,
} from '../utils/coord'

const props = defineProps({
  modelValue: { type: Boolean, default: false },
  toolbar: { type: Boolean, default: true },
  colorFormat: { type: String, default: 'hex' },
  coordFormat: { type: String, default: 'bracket' },
  coordTemplate: { type: String, default: DEFAULT_COORD_TEMPLATE },
  /** 自动恢复实时画面：取消框选（单击 / Esc / 清空）后解除冻结 */
  autoResume: { type: Boolean, default: true },
  env: { type: Object, default: null },
  /** 当前连接引擎 id：adb / webusb */
  engine: { type: String, default: 'adb' },
  /** 所有可用引擎及其可用性：[{ id, label, desc, ok, detail, error }] */
  engines: { type: Array, default: () => [] },
})

const emit = defineEmits([
  'update:modelValue',
  'update:toolbar',
  'update:colorFormat',
  'update:coordFormat',
  'update:coordTemplate',
  'update:autoResume',
  'update:engine',
])

const tab = ref('general')

const engineLabel = computed(
  () => props.engines.find((e) => e.id === props.engine)?.label || '',
)

/** 不可用的引擎允许点，但只提示原因 —— 用户需要知道为什么切不过去 */
function pickEngine(e) {
  if (!e || e.id === props.engine) return
  if (!e.ok) {
    ElMessage.warning(e.error || `${e.label}当前不可用`)
    return
  }
  emit('update:engine', e.id)
}

const coordFormatKey = computed(() => normalizeCoordFormat(props.coordFormat))

const SHORTCUTS = [
  {
    group: '视图与缩放',
    items: [
      { keys: ['Ctrl', '滚轮'], desc: '放大 / 缩小画面' },
      { keys: ['+'], desc: '放大一级' },
      { keys: ['-'], desc: '缩小一级' },
      { keys: ['F'], desc: '适应屏幕（整屏刚好放进画面区域）' },
      { keys: ['0'], desc: '适应屏幕（同 F）' },
      { keys: ['O'], desc: '原画 1:1，并切换到原画传输' },
      { keys: ['H'], desc: '平移模式开关' },
      { keys: ['G'], desc: '坐标网格开关' },
      { keys: ['右键拖动'], desc: '平移画面（空格 / Alt + 拖动同样可用）' },
      { keys: ['T'], desc: '显示 / 隐藏画面工具栏' },
    ],
  },
  {
    group: '区域框选',
    items: [
      { keys: ['拖拽'], desc: '拖出一个新区域' },
      { keys: ['单击'], desc: '单击选区外取消框选；开启「自动恢复实时画面」时一并恢复实时，单击选区内保持冻结' },
      { keys: ['Ctrl', 'V'], desc: '粘贴坐标文本直接框选（[x, y, w, h] / x= y= w= h=），输入框内粘贴同样生效' },
      { keys: ['框内拖动'], desc: '整体移动区域' },
      { keys: ['拖动边角'], desc: '缩放区域（八向控制点）' },
      { keys: ['↑ ↓ ← →'], desc: '区域微调 1px' },
      { keys: ['Shift', '↑ ↓ ← →'], desc: '区域微调 10px' },
      { keys: ['P'], desc: '开始 / 结束中心点偏移取点' },
      { keys: ['C'], desc: '复制坐标：已框选复制选区 [x, y, w, h]，未框选复制光标位置 [x, y, 0, 0]' },
      { keys: ['Shift'], desc: '切换坐标格式：带括号 [x, y, w, h] / 不带括号 x, y, w, h / 自定义模板' },
      { keys: ['Esc'], desc: '结束取点，或清除当前区域' },
      { keys: ['Delete'], desc: '清除当前区域' },
    ],
  },
  {
    group: '锚点取色',
    items: [
      { keys: ['单击'], desc: '拾取锚点颜色并全屏找色' },
      { keys: ['C'], desc: '复制当前颜色：光标下的像素即可，不必先点击' },
      { keys: ['Shift'], desc: '切换颜色格式（悬停时同样可用）：#ffffff / rgb() / 0xffffff' },
      { keys: ['↑ ↓ ← →'], desc: '锚点微调 1px，Shift 为 10px' },
    ],
  },
  {
    group: '画面与截图',
    items: [
      { keys: ['1'], desc: '切换到区域框选' },
      { keys: ['2'], desc: '切换到锚点取色' },
      { keys: ['R'], desc: '恢复实时画面' },
      { keys: ['L'], desc: '开启 / 关闭「实时点击」（远程触控，需先切到录屏画面）' },
      { keys: ['Esc'], desc: '结束取点 / 清除区域（实时点击期间改为发送真机「返回」）' },
      { keys: ['Ctrl', 'S'], desc: '保存截图（有区域存区域，否则整屏）' },
      { keys: ['Ctrl', 'C'], desc: '复制截图到剪贴板（有区域复制区域；实时点击期间改为发送真机「复制」）' },
      { keys: ['Ctrl', 'V'], desc: '把剪贴板里的坐标粘成框选（实时点击期间改为发送真机「粘贴」）' },
      { keys: ['拖入图片'], desc: '把本地图片拖到画面即可切换为图片模式' },
    ],
  },
  {
    group: '实时点击按键',
    items: [
      { keys: ['Esc'], desc: '真机「返回」；按住不连发，只响应第一次按下' },
      { keys: ['Backspace'], desc: '真机「退格」，删前一个字符；按住可连删' },
      { keys: ['Delete'], desc: '真机「向后删除」，删后一个字符；按住可连删' },
      { keys: ['空格'], desc: '真机空格。此时空格不再兼职「按住平移」，平移请用右键 / 中键 / Alt' },
      { keys: ['Ctrl', 'C'], desc: '真机「复制」（KEYCODE_COPY）。本页已选中文字时仍由浏览器复制，方便把代码取出去' },
      { keys: ['Ctrl', 'V'], desc: '真机「粘贴」（KEYCODE_PASTE），粘的是设备自己的剪贴板' },
      { keys: ['F1'], desc: '真机静音（F 排是多媒体键时直接按；是功能键时按 Fn+F1，两种都认）' },
      { keys: ['F2'], desc: '真机音量 -，按住连调（功能键模式下为 Fn+F2）' },
      { keys: ['F3'], desc: '真机音量 +，按住连调（功能键模式下为 Fn+F3）' },
    ],
  },
]
</script>

<style scoped>
.dlg-head {
  display: flex;
  align-items: center;
  gap: 10px;
}

.dlg-icon {
  width: 30px;
  height: 30px;
  border-radius: 9px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: #eef8f8;
  color: #0ea5a0;
  font-size: 16px;
}

.dlg-text {
  min-width: 0;
}

.dlg-title {
  font-size: 15px;
  font-weight: 700;
  color: #1e293b;
  line-height: 1.2;
}

.dlg-sub {
  font-size: 11.5px;
  color: #94a3b8;
}

.dlg-tabs {
  margin-top: -4px;
}

.set-row {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 10px 12px;
  border: 1px solid var(--app-border);
  border-radius: 10px;
  margin-bottom: 8px;
  background: #fbfcfe;
}

.set-text {
  min-width: 0;
  flex: 1;
}

.set-label {
  font-size: 13px;
  font-weight: 600;
  color: #1e293b;
}

.set-desc {
  font-size: 11.5px;
  color: #94a3b8;
  line-height: 1.5;
  margin-top: 2px;
}

.fmt-select {
  width: 168px;
  flex: 0 0 168px;
}

/* 自定义坐标模板 */
.set-block {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--app-border);
  border-radius: 10px;
  margin-bottom: 8px;
  background: #fbfcfe;
}

/* 连接引擎：两张卡片二选一 */
.engine-list {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.engine-card {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 9px 10px;
  text-align: left;
  border: 1px solid #e2e8f0;
  border-radius: 9px;
  background: #fff;
  cursor: pointer;
  transition: border-color 0.15s, background 0.15s;
  font-family: inherit;
}

.engine-card:hover {
  border-color: #b6e3e1;
  background: #fbfefe;
}

.engine-card.active {
  border-color: #0ea5a0;
  background: #f2fbfb;
  box-shadow: inset 0 0 0 1px #0ea5a0;
}

.engine-card.off {
  background: #fafafa;
  border-style: dashed;
}

.engine-head {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.engine-name {
  font-size: 12.5px;
  font-weight: 700;
  color: #1e293b;
}

.engine-flag {
  font-size: 10px;
  line-height: 1;
  padding: 2px 5px;
  border-radius: 4px;
  border: 1px solid transparent;
}

.engine-flag.ok {
  color: #0b8480;
  background: #eef8f8;
  border-color: #d5eeed;
}

.engine-flag.bad {
  color: #b45309;
  background: #fef6e7;
  border-color: #f6e2b8;
}

.engine-check {
  margin-left: auto;
  color: #0ea5a0;
  font-size: 13px;
}

.engine-desc {
  font-size: 11px;
  color: #94a3b8;
  line-height: 1.5;
}

.engine-meta {
  font-size: 10.5px;
  color: #b6c2d2;
  line-height: 1.4;
  word-break: break-all;
}

.ph-list {
  display: inline-flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-top: 4px;
}.ph {
  font-size: 10.5px;
  line-height: 1;
  padding: 3px 5px;
  border-radius: 4px;
  background: #eef8f8;
  color: #0b8480;
  border: 1px solid #d5eeed;
  cursor: help;
}

.tpl-input :deep(.el-textarea__inner) {
  font-family: var(--app-mono);
  font-size: 11.5px;
  line-height: 1.6;
}

.tpl-foot {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 11px;
  color: #94a3b8;
  min-width: 0;
}

.tpl-hint {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: #cbd5e1;
}

.about-box {
  margin-top: 10px;
  padding: 9px 12px;
  border-radius: 10px;
  background: #f8fafc;
  border: 1px dashed #e2e8f0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.about-row {
  display: flex;
  gap: 10px;
  font-size: 11.5px;
  min-width: 0;
}

.about-row span {
  color: #94a3b8;
  flex: 0 0 44px;
}

.about-row b {
  color: #475569;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.help-intro {
  font-size: 11.5px;
  color: #94a3b8;
  margin-bottom: 8px;
}

.help-scroll {
  max-height: 56vh;
  overflow-y: auto;
  padding-right: 4px;
}

.help-group {
  margin-bottom: 14px;
}

.help-group h4 {
  margin: 0 0 6px;
  font-size: 12px;
  font-weight: 700;
  color: #0b8480;
  letter-spacing: 0.3px;
}

.help-item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 5px 8px;
  border-radius: 7px;
}

.help-item:nth-child(even) {
  background: #fafbfd;
}

.help-keys {
  flex: 0 0 168px;
  display: flex;
  align-items: center;
  gap: 3px;
  flex-wrap: wrap;
}

.help-plus {
  color: #cbd5e1;
  font-size: 10px;
}

.help-desc {
  font-size: 12px;
  color: #475569;
}
</style>
