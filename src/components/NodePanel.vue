<template>
  <div class="panel-card">
    <div class="panel-head">
      <span class="panel-head-icon"><el-icon><Share /></el-icon></span>
      <span class="panel-title">控件属性</span>
      <span class="panel-head-extra">
        <el-tag v-if="node" size="small" type="info" effect="plain" round class="mono">
          #{{ index }} / {{ total }}
        </el-tag>
      </span>
    </div>

    <template v-if="node">
      <div class="field-row">
        <span class="field-label">类名</span>
        <b class="mono field-grow ellipsis" :title="node.cls">{{ node.cls }}</b>
      </div>
      <div v-if="label" class="field-row">
        <span class="field-label">{{ node.text ? '文本' : '描述' }}</span>
        <span class="field-grow wrap-text">{{ label }}</span>
      </div>
      <div v-if="node.idName" class="field-row">
        <span class="field-label">id</span>
        <b class="mono field-grow ellipsis" :title="node.id">{{ node.idName }}</b>
      </div>
      <div v-if="node.pkg" class="field-row">
        <span class="field-label">包名</span>
        <span class="field-grow ellipsis mono faint" :title="node.pkg">{{ node.pkg }}</span>
      </div>
      <div class="field-row">
        <span class="field-label">位置</span>
        <b class="mono">{{ boundsText(node) }}</b>
      </div>
      <div class="field-row">
        <span class="field-label">中心</span>
        <b class="mono">{{ node.cx }}, {{ node.cy }}</b>
        <span class="hint-text">· {{ node.bounds.w }} × {{ node.bounds.h }}</span>
      </div>
      <div class="field-row">
        <span class="field-label">层级</span>
        <span class="mono">第 {{ node.depth + 1 }} 层</span>
        <span v-if="parentShort" class="hint-text">· 父级 {{ parentShort }}</span>
      </div>

      <div v-if="flags.length" class="flag-row">
        <span v-for="f in flags" :key="f" class="flag-chip" :class="f">{{ f }}</span>
      </div>

      <div class="op-row">
        <el-button size="small" @click="emit('use-region')">
          <el-icon><Crop /></el-icon>&nbsp;设为选区
        </el-button>
        <el-tooltip content="用控件中心当锚点取色" placement="top">
          <el-button size="small" @click="emit('use-anchor')">
            <el-icon><Aim /></el-icon>&nbsp;锚点
          </el-button>
        </el-tooltip>
        <el-tooltip :content="demo ? '演示模式没有真机' : '直接点这个控件（input tap）'" placement="top">
          <el-button size="small" :disabled="demo" @click="emit('tap')">点它</el-button>
        </el-tooltip>
        <el-tooltip
          :content="demo ? '演示模式没有真机' : '长按 0.8s（input swipe 原地不动），用来触发长按菜单 / 拖拽前的抬起'"
          placement="top"
        >
          <el-button size="small" :disabled="demo" @click="emit('long-press')">长按</el-button>
        </el-tooltip>
        <el-tooltip
          :content="demo ? '演示模式没有真机' : '先点一下聚焦，再把文本注入输入框（只对 ASCII 有效）'"
          placement="top"
        >
          <el-button size="small" :disabled="demo || !node.editable" @click="promptInput">输入</el-button>
        </el-tooltip>
      </div>

      <div class="sel-head">
        <span class="sel-title">选择器</span>
        <span class="sel-verdict" :class="verdict.level">{{ verdict.text }}</span>
      </div>
      <ul class="sel-list">
        <li
          v-for="(s, i) in selectors"
          :key="s.kind"
          class="sel-item"
          :class="{ on: i === active, ok: s.matches === 1 }"
          @click="active = i"
        >
          <span class="sel-cond mono">{{ s.cond }}</span>
          <span class="sel-meta">
            <em class="sel-label">{{ s.label }}</em>
            <i class="sel-count" :class="{ bad: s.matches !== 1 }">{{ s.matches }} 命中</i>
          </span>
        </li>
        <li v-if="!selectors.length" class="sel-empty">
          这个控件没有 id / 文本 / 描述，只能用类名序号或坐标
        </li>
      </ul>
      <p v-if="activeHint" class="hint-text sel-hint">{{ activeHint }}</p>

      <CodeCard title="AutoJs6 选择器代码" :code="code" />
    </template>

    <div v-else class="empty-hint">
      还没有选中控件<br />
      在画面上<b>单击</b>一个控件，或从下面的控件树里点一行
    </div>

    <!-- 当前页面：抓树时顺手从 dumpsys window 拿的，用来做「确认自己在哪个 App」和启动代码 -->
    <div class="page-box">
      <div class="page-row">
        <span class="field-label">当前页面</span>
        <span class="mono ellipsis page-pkg" :title="focus.package">{{ focus.package || '未知' }}</span>
        <el-button link size="small" type="primary" :disabled="!focus.package" @click="copyLaunch">
          复制启动代码
        </el-button>
      </div>
      <div v-if="focus.activity" class="hint-text mono ellipsis" :title="focus.activity">{{ focus.activity }}</div>
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import CodeCard from './CodeCard.vue'
import { copyText } from '../api'
import { boundsText, buildNodeCode, buildSelectors, nodeFlags, nodeLabel, selectorVerdict } from '../utils/hierarchy'

const props = defineProps({
  node: { type: Object, default: null },
  index: { type: Number, default: -1 },
  total: { type: Number, default: 0 },
  nodes: { type: Array, default: () => [] },
  /** 抓树时拿到的当前包名 / Activity */
  focus: { type: Object, default: () => ({ package: '', activity: '' }) },
  demo: { type: Boolean, default: false },
})

const emit = defineEmits(['use-region', 'use-anchor', 'tap', 'long-press', 'input-text'])

const active = ref(0)

const selectors = computed(() => (props.node ? buildSelectors(props.node, props.nodes) : []))
const activeSel = computed(() => selectors.value[active.value] || null)
const code = computed(() => (props.node ? buildNodeCode(props.node, props.nodes, activeSel.value) : ''))
const verdict = computed(() => selectorVerdict(activeSel.value))
const activeHint = computed(() => activeSel.value?.hint || '')

const label = computed(() => nodeLabel(props.node))
const flags = computed(() => nodeFlags(props.node))
const parentShort = computed(() => {
  const p = props.node?.parent ?? -1
  return p >= 0 ? props.nodes[p]?.short || '' : ''
})

// 换控件时自动落到「唯一命中」那条，命中多个的留给用户自己挑
watch(
  () => props.node,
  () => {
    const idx = selectors.value.findIndex((s) => s.matches === 1)
    active.value = idx >= 0 ? idx : 0
  },
)

/** 输入文本：设备只接受 ASCII（input text 走 KeyCharacterMap），提前说清楚 */
async function promptInput() {
  let value = ''
  try {
    const res = await ElMessageBox.prompt(
      '会先点一下这个控件让它获得焦点，再把文本输进去。只对英文 / 数字 / 符号有效 —— 中文会直接抛异常，请在设备上手动粘贴。',
      '向控件输入文本',
      { confirmButtonText: '输入', cancelButtonText: '取消', inputPlaceholder: '要输入的内容' },
    )
    value = (res?.value || '').trim()
  } catch {
    return
  }
  if (value) emit('input-text', value)
}

/** 当前页面的启动代码：调脚本时经常要先保证 App 在前台 */
async function copyLaunch() {
  const pkg = props.focus?.package
  if (!pkg) return
  const ok = await copyText(`app.launchPackage(${JSON.stringify(pkg)});`)
  if (ok) ElMessage.success({ message: '启动代码已复制', duration: 1200 })
  else ElMessage.warning('浏览器不允许写剪贴板，请手动复制')
}
</script>

<style scoped>
.ellipsis {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.wrap-text {
  word-break: break-all;
  line-height: 1.5;
}

.faint {
  color: var(--app-text-weak);
  font-size: 11.5px;
}

.flag-row {
  display: flex;
  flex-wrap: wrap;
  gap: 5px;
  margin: 10px 0 4px;
}

.flag-chip {
  font-size: 10.5px;
  font-family: var(--app-mono);
  color: #0b8480;
  background: #eef8f8;
  border-radius: 4px;
  padding: 2px 6px;
}

.flag-chip.scrollable,
.flag-chip.long-clickable {
  color: #b45309;
  background: #fef6e7;
}

.flag-chip.disabled,
.flag-chip.password {
  color: #b91c1c;
  background: #fef2f2;
}

.op-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 10px 0 12px;
}

.op-row .el-button {
  margin-left: 0;
}

.page-box {
  margin-top: 12px;
  padding-top: 10px;
  border-top: 1px dashed var(--app-border);
}

.page-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.page-row .el-button {
  margin-left: 0;
  flex: 0 0 auto;
}

.page-pkg {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  color: #0b8480;
}

.sel-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin-bottom: 6px;
}

.sel-title {
  font-size: 12px;
  font-weight: 650;
}

.sel-verdict {
  font-size: 11px;
  color: #b45309;
}

.sel-verdict.ok {
  color: #0b8480;
}

.sel-list {
  list-style: none;
  margin: 0 0 8px;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.sel-item {
  border: 1px solid var(--app-border);
  border-radius: 8px;
  padding: 5px 8px;
  cursor: pointer;
  transition: all 0.15s;
}

.sel-item:hover {
  border-color: #b7e6e3;
  background: #f7fdfd;
}

.sel-item.on {
  border-color: #7fd4d0;
  background: #eef8f8;
}

.sel-cond {
  display: block;
  font-size: 11px;
  color: #1f2937;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.sel-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 2px;
}

.sel-label {
  font-size: 10.5px;
  color: var(--app-text-weak);
  font-style: normal;
}

.sel-count {
  font-size: 10.5px;
  font-style: normal;
  color: #0b8480;
}

.sel-count.bad {
  color: #b45309;
}

.sel-empty {
  font-size: 11.5px;
  color: var(--app-text-weak);
  line-height: 1.6;
}

.sel-hint {
  margin: 0 0 8px;
}
</style>
