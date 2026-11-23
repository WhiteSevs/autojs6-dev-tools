<template>
  <div class="panel-card">
    <div class="panel-head">
      <span class="panel-head-icon"><el-icon><Iphone /></el-icon></span>
      <span class="panel-title">设备与操作</span>
      <span class="panel-head-extra">
        <el-tag v-if="info?.demo" size="small" type="info" effect="plain" round>演示</el-tag>
      </span>
    </div>

    <div class="info-grid">
      <div class="info-item">
        <span>型号</span>
        <b>{{ info?.model || '—' }}</b>
      </div>
      <div class="info-item">
        <span>Android</span>
        <b>{{ info?.androidVersion || '—' }}<em v-if="info?.sdk"> · API {{ info.sdk }}</em></b>
      </div>
      <div class="info-item">
        <span>分辨率</span>
        <b class="mono">{{ info?.screen?.width || 0 }} × {{ info?.screen?.height || 0 }}</b>
      </div>
      <div class="info-item">
        <span>密度</span>
        <b class="mono">{{ info?.density || '—' }} dpi</b>
      </div>
    </div>

    <div class="op-row">
      <el-button size="small" :loading="saving" @click="saveShot">
        <el-icon><Download /></el-icon>&nbsp;保存整屏
      </el-button>
      <el-button size="small" :disabled="!anchor || isDemo" @click="tapAnchor">
        <el-icon><Pointer /></el-icon>&nbsp;点击锚点
      </el-button>
      <el-button size="small" :disabled="isDemo" @click="sendKey('back')">返回</el-button>
      <el-button size="small" :disabled="isDemo" @click="sendKey('home')">Home</el-button>
      <el-button size="small" :disabled="isDemo" @click="sendKey('recents')">任务</el-button>
      <el-button
        size="small"
        :disabled="isDemo"
        :loading="screenBusy === 'lock'"
        title="关闭屏幕并锁屏（设了密码 / 图案时解锁需要手动输入）"
        @click="screenAction('lock')"
      >
        <el-icon><Lock /></el-icon>&nbsp;锁屏
      </el-button>
      <el-button
        size="small"
        :disabled="isDemo"
        :loading="screenBusy === 'unlock'"
        title="亮屏并划开通知锁；有密码 / 图案时只会送到解锁界面"
        @click="screenAction('unlock')"
      >
        <el-icon><Unlock /></el-icon>&nbsp;解锁
      </el-button>
    </div>

    <div class="touch-block" :class="{ enabled: recordMode, active: liveTouch }">
      <div class="touch-head">
        <span class="touch-title">
          <el-icon><Position /></el-icon>
          远程触控
        </span>
        <span class="touch-hint">
          {{ recordMode ? '在画面上点 / 按住 / 拖动，直接操作真机' : '切到「录屏」画面后可用' }}
        </span>
      </div>
      <div class="op-row">
        <el-button
          size="small"
          :type="liveTouch ? 'primary' : ''"
          :plain="!liveTouch"
          :disabled="!recordMode"
          @click="toggleLiveTouch"
        >
          <el-icon><Pointer /></el-icon>&nbsp;实时点击
        </el-button>
        <el-button v-if="liveTouch" size="small" text @click="emit('update:liveTouch', false)">退出触控</el-button>
      </div>
      <div v-if="liveTouch" class="touch-tips">
        按下 = 按下 · 拖动实时跟随 · 松开 = 抬起<br />
        键盘：<b>Esc</b> 返回 · <b>⌫</b> 退格 · <b>Del</b> 删除 · <b>空格</b> 空格<br />
        <b>Ctrl+C</b> 复制 · <b>Ctrl+V</b> 粘贴（作用于真机）<br />
        <b>F1</b> 静音 · <b>F2</b> 音量- · <b>F3</b> 音量+
      </div>

      <div v-if="liveTouch" class="clip-block" :class="{ on: clipOn }">
        <div class="clip-head">
          <span class="clip-title">
            <el-icon><DocumentCopy /></el-icon>
            剪贴板共享
          </span>
          <el-switch v-model="clipOn" size="small" />
        </div>
        <template v-if="clipOn">
          <div class="clip-row">
            <span class="clip-side">设备 → 本机</span>
            <span class="clip-state">{{ stateText }}</span>
            <el-button size="small" text @click="pull({ force: true })">读一次</el-button>
          </div>
          <div v-if="previewFull" class="clip-preview">
            <span class="mono">{{ preview }}</span>
            <el-button size="small" text title="把这段文本再复制一次" @click="copyPreview">复制</el-button>
          </div>
          <div class="clip-row">
            <span class="clip-side">本机 → 设备</span>
            <span class="clip-state">{{ localBlocked ? '读剪贴板未授权' : '复制后自动发送' }}</span>
            <el-button size="small" text @click="sendLocal">发送剪贴板</el-button>
          </div>
          <div v-if="notice" class="clip-tip">{{ notice }}</div>
          <div v-if="clipError" class="clip-tip error">{{ clipError }}</div>
          <div class="clip-tip muted">
            设备上复制的内容会自动写进本机剪贴板；反方向受 Android 限制，只能把文本注入设备当前输入框（仅英文 / 数字），
            中文请在设备上手动粘贴。
          </div>
        </template>
      </div>
    </div>

    <div class="hint-text">
      提示：坐标与颜色均基于设备物理像素；若脚本在真机运行结果与预览不一致，请确认 AutoJs6 的
      <span class="mono">device.width</span> 与上方分辨率相同。
    </div>
  </div>
</template>

<script setup>
import { computed, ref, watch } from 'vue'
import { ElMessage } from 'element-plus'
import { api, copyText, downloadBlob, shotBlob } from '../api'
import { useClipboardSync } from '../composables/useClipboardSync'

const props = defineProps({
  serial: { type: String, default: '' },
  info: { type: Object, default: null },
  anchor: { type: Object, default: null },
  /** 是否处于录屏画面：远程触控只在实时画面下有意义 */
  recordMode: { type: Boolean, default: false },
  /** 远程触控开关 */
  liveTouch: { type: Boolean, default: false },
})

const emit = defineEmits(['update:liveTouch'])

const isDemo = computed(() => props.serial === 'demo' || props.info?.demo)
const saving = ref(false)

function toggleLiveTouch() {
  emit('update:liveTouch', !props.liveTouch)
}

/* ------------------------------ 剪贴板共享 ------------------------------ */
const CLIP_KEY = 'autojs6.clipShare.v1'
const clipOn = ref(localStorage.getItem(CLIP_KEY) !== '0')
/** 只有「实时点击」开着的时候才有剪贴板共享可言：此时画面实时，用户正在操作真机 */
const clipEnabled = computed(() => props.liveTouch && clipOn.value && !isDemo.value)

watch(clipOn, (value) => localStorage.setItem(CLIP_KEY, value ? '1' : '0'))

const {
  preview,
  previewFull,
  lastFrom,
  lastAt,
  error: clipError,
  notice,
  localBlocked,
  pull,
  readLocalNow,
} = useClipboardSync({ serial: computed(() => props.serial), enabled: clipEnabled })

const stateText = computed(() => {
  if (!previewFull.value) return '等待内容…'
  // 方向左边那列已经写了，这里只补字数和时间
  const time = new Date(lastAt.value).toLocaleTimeString('zh-CN', { hour12: false })
  const sent = lastFrom.value === 'local' ? ' · 已发送' : ''
  return `${previewFull.value.length} 字 · ${time}${sent}`
})

async function copyPreview() {
  const ok = await copyText(previewFull.value)
  if (ok) ElMessage.success({ message: '已复制', duration: 1200 })
  else ElMessage.warning('浏览器不允许写剪贴板，请手动选中复制')
}

async function sendLocal() {
  try {
    await readLocalNow()
    ElMessage.success({ message: '已发送到设备当前输入框', duration: 1500 })
  } catch (err) {
    ElMessage.error(err.message || '发送失败')
  }
}

async function saveShot() {
  if (saving.value) return
  saving.value = true
  try {
    const blob = await shotBlob({ serial: props.serial || 'demo', fresh: true })
    const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)
    downloadBlob(blob, `screenshot-${props.serial || 'demo'}-${stamp}.png`)
    ElMessage.success('已保存整屏截图（原始像素）')
  } catch (err) {
    ElMessage.error(`保存失败：${err.message}`)
  } finally {
    saving.value = false
  }
}

async function tapAnchor() {
  if (!props.anchor) return
  try {
    const r = await api.tap(props.serial, props.anchor.x, props.anchor.y)
    ElMessage.success(r.message || '已发送点击')
  } catch (err) {
    ElMessage.error(err.message)
  }
}

async function sendKey(key) {
  try {
    const r = await api.key(props.serial, key)
    ElMessage.success(r.message || `已发送 ${key}`)
  } catch (err) {
    ElMessage.error(err.message)
  }
}

/** 锁屏 / 解锁：同一时刻只允许一个动作在跑，避免连点把屏幕来回开关 */
const screenBusy = ref('')

async function screenAction(action) {
  if (screenBusy.value) return
  screenBusy.value = action
  try {
    const r = await api.screen(props.serial, action)
    ElMessage.success(r.message || (action === 'lock' ? '已锁屏' : '已解锁'))
  } catch (err) {
    ElMessage.error(err.message)
  } finally {
    screenBusy.value = ''
  }
}
</script>

<style scoped>
.touch-block {
  margin-bottom: 10px;
  padding: 8px 9px;
  border: 1px dashed #dbe3ec;
  border-radius: 9px;
  background: #fbfdff;
  transition: border-color 0.15s, background 0.15s;
}

.touch-block.enabled {
  border-color: #c7e9e7;
  background: #f6fbfb;
}

.touch-block.active {
  border-style: solid;
  border-color: #0ea5a0;
  background: #eef8f8;
}

.touch-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 7px;
}

.touch-title {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 600;
  color: #0f172a;
  white-space: nowrap;
}

.touch-hint {
  font-size: 11px;
  color: #94a3b8;
  text-align: right;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.touch-block .op-row {
  margin-bottom: 0;
}

.touch-tips {
  margin-top: 6px;
  font-size: 11px;
  color: #0b8480;
  background: #e7f6f5;
  border-radius: 6px;
  padding: 4px 8px;
  line-height: 1.5;
}

.clip-block {
  margin-top: 8px;
  padding-top: 7px;
  border-top: 1px dashed #dbe3ec;
}

.clip-block.on {
  border-top-color: #c7e9e7;
}

.clip-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 4px;
}

.clip-title {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  font-weight: 600;
  color: #0f172a;
}

.clip-row {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 26px;
  /* 侧栏最窄只有 344px：宁可让按钮换行，也别把整块撑出卡片 */
  flex-wrap: wrap;
  row-gap: 2px;
}

.clip-side {
  font-size: 11.5px;
  color: #0b8480;
  white-space: nowrap;
}

.clip-state {
  flex: 1;
  min-width: 0;
  font-size: 11px;
  color: #94a3b8;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.clip-row .el-button {
  margin-left: 0;
  padding: 0 4px;
  height: auto;
  font-size: 11.5px;
}

.clip-preview {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  background: #f8fafc;
  border: 1px solid #eef2f7;
  border-radius: 6px;
  padding: 4px 7px;
  margin: 2px 0 3px;
}

.clip-preview .mono {
  flex: 1;
  min-width: 0;
  font-size: 11px;
  color: #334155;
  line-height: 1.5;
  max-height: 63px;
  overflow: hidden;
  white-space: pre-wrap;
  word-break: break-all;
}

.clip-tip {
  margin-top: 4px;
  font-size: 11px;
  line-height: 1.5;
  color: #b45309;
  background: #fffbeb;
  border-radius: 6px;
  padding: 4px 8px;
}

.clip-tip.error {
  color: #b91c1c;
  background: #fef2f2;
}

.clip-tip.muted {
  color: #94a3b8;
  background: transparent;
  padding: 2px 0 0;
}

.info-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 6px;
  margin-bottom: 10px;
}

.info-item {
  display: flex;
  flex-direction: column;
  gap: 1px;
  background: #f8fafc;
  border: 1px solid #eef2f7;
  border-radius: 8px;
  padding: 6px 9px;
  min-width: 0;
}

.info-item span {
  font-size: 10.5px;
  color: #94a3b8;
}

.info-item b {
  font-size: 12px;
  color: #1e293b;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.info-item em {
  font-style: normal;
  color: #94a3b8;
  font-weight: 400;
}

.op-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-bottom: 10px;
}

.op-row .el-button {
  margin-left: 0;
}
</style>
