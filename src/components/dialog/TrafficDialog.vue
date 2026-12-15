<template>
  <n-modal
    v-model:show="show"
    preset="card"
    :title="t('trafficDialog.title')"
    :bordered="false"
    :class="$style.dialog"
    style="width: 680px; max-width: 94vw"
  >
    <n-spin :show="loading">
      <n-el tag="div" :class="$style.body">
        <template v-if="hasData">
          <!-- 两次登录的位置关系，一眼看清差值的起止 -->
          <div :class="$style.head">
            <div :class="$style.headItem">
              <span :class="$style.headLabel">{{ t('trafficDialog.thisLogin') }}</span>
              <span :class="$style.headValue">{{ formatTime(nowStart) }}</span>
              <span v-if="todayLogins > 1" :class="$style.headNote">
                {{ t('trafficDialog.loginCount', { n: todayLogins }) }}
              </span>
            </div>
            <div :class="$style.headItem">
              <span :class="$style.headLabel">{{ t('trafficDialog.lastLogin') }}</span>
              <span :class="$style.headValue">{{ lastInterval ? formatTime(lastInterval.from) : '—' }}</span>
              <span v-if="lastInterval" :class="$style.headNote">{{ t('trafficDialog.gap', { v: fmtDuration(lastInterval.ms) }) }}</span>
            </div>
          </div>

          <div :class="$style.cards">
            <!-- 上次登录区间：本次最关心的差值 -->
            <section :class="$style.card">
              <div :class="$style.cardHead">
                <span :class="$style.cardTitle">{{ t('trafficDialog.lastInterval') }}</span>
                <span :class="$style.cardSub">{{ lastInterval ? rangeText(lastInterval) : t('trafficDialog.noPrevious') }}</span>
              </div>
              <template v-if="lastInterval">
                <div :class="$style.metrics">
                  <div :class="$style.metric">
                    <span :class="$style.metricLabel">{{ t('trafficDialog.download') }}</span>
                    <span :class="$style.metricValue" :style="{ color: DOWN_COLOR }">{{
                      lastInterval.broken ? '—' : formatSize(lastInterval.down)
                    }}</span>
                  </div>
                  <div :class="$style.metric">
                    <span :class="$style.metricLabel">{{ t('trafficDialog.upload') }}</span>
                    <span :class="$style.metricValue" :style="{ color: UP_COLOR }">{{
                      lastInterval.broken ? '—' : formatSize(lastInterval.up)
                    }}</span>
                  </div>
                  <div :class="$style.metric">
                    <span :class="$style.metricLabel">{{ t('trafficDialog.perDayDown') }}</span>
                    <span :class="$style.metricValue" :style="{ color: DOWN_COLOR }">{{
                      lastInterval.broken ? '—' : perDay(lastInterval.down, lastInterval.ms)
                    }}</span>
                  </div>
                  <div :class="$style.metric">
                    <span :class="$style.metricLabel">{{ t('trafficDialog.perDayUp') }}</span>
                    <span :class="$style.metricValue" :style="{ color: UP_COLOR }">{{
                      lastInterval.broken ? '—' : perDay(lastInterval.up, lastInterval.ms)
                    }}</span>
                  </div>
                </div>
                <div :class="$style.meta">
                  <span>{{ t('trafficDialog.activeTime', { v: fmtDuration(lastInterval.active * 1000) }) }}</span>
                  <span v-if="lastInterval.restarts">{{ t('trafficDialog.restarts', { n: lastInterval.restarts }) }}</span>
                  <span v-if="lastInterval.broken" :class="$style.warn">{{ t('trafficDialog.broken') }}</span>
                </div>
              </template>
              <div v-else :class="$style.cardEmpty">{{ t('trafficDialog.noPreviousHint') }}</div>
            </section>

            <!-- 今天以来：本次登录的实时增量 -->
            <section :class="$style.card">
              <div :class="$style.cardHead">
                <span :class="$style.cardTitle">{{ t('trafficDialog.currentSession') }}</span>
                <span :class="$style.cardSub">{{ t('trafficDialog.since', { time: formatTime(nowStart) }) }}</span>
              </div>
              <div :class="$style.metrics">
                <div :class="$style.metric">
                  <span :class="$style.metricLabel">{{ t('trafficDialog.download') }}</span>
                  <span :class="$style.metricValue" :style="{ color: DOWN_COLOR }">{{ formatSize(current.down) }}</span>
                </div>
                <div :class="$style.metric">
                  <span :class="$style.metricLabel">{{ t('trafficDialog.upload') }}</span>
                  <span :class="$style.metricValue" :style="{ color: UP_COLOR }">{{ formatSize(current.up) }}</span>
                </div>
                <div :class="$style.metric">
                  <span :class="$style.metricLabel">{{ t('trafficDialog.duration') }}</span>
                  <span :class="$style.metricValue">{{ fmtDuration(current.ms) }}</span>
                </div>
              </div>
            </section>
          </div>

          <!-- 平均每天：覆盖全部记录期 -->
          <section :class="[$style.card, $style.cardWide]">
            <div :class="$style.cardHead">
              <span :class="$style.cardTitle">{{ t('trafficDialog.average') }}</span>
              <span :class="$style.cardSub">{{ coverageText }}</span>
            </div>
            <div :class="$style.metrics">
              <div :class="$style.metric">
                <span :class="$style.metricLabel">{{ t('trafficDialog.perDayDown') }}</span>
                <span :class="$style.metricValue" :style="{ color: DOWN_COLOR }">{{
                  overall?.enough ? perDay(overall.down, overall.ms) : '—'
                }}</span>
              </div>
              <div :class="$style.metric">
                <span :class="$style.metricLabel">{{ t('trafficDialog.perDayUp') }}</span>
                <span :class="$style.metricValue" :style="{ color: UP_COLOR }">{{
                  overall?.enough ? perDay(overall.up, overall.ms) : '—'
                }}</span>
              </div>
              <div :class="$style.metric">
                <span :class="$style.metricLabel">{{ t('trafficDialog.perDayTotal') }}</span>
                <span :class="$style.metricValue">{{
                  overall?.enough ? perDay(overall.total, overall.ms) : '—'
                }}</span>
              </div>
              <div :class="$style.metric">
                <span :class="$style.metricLabel">{{ t('trafficDialog.total') }}</span>
                <span :class="$style.metricValue">{{ formatSize(overall?.total ?? 0) }}</span>
              </div>
            </div>
          </section>

          <!-- 每日记录：一天一条 -->
          <section :class="$style.history">
            <div :class="$style.historyHead">
              <span :class="$style.cardTitle">{{ t('trafficDialog.history') }}</span>
              <span :class="$style.cardSub">{{ t('trafficDialog.historyHint') }}</span>
            </div>
            <div :class="$style.table">
              <div :class="[$style.row, $style.rowHead]">
                <span :class="$style.colDay">{{ t('trafficDialog.colDay') }}</span>
                <span :class="$style.colNum">{{ t('trafficDialog.colLogins') }}</span>
                <span :class="$style.colNum">{{ t('trafficDialog.colDown') }}</span>
                <span :class="$style.colNum">{{ t('trafficDialog.colUp') }}</span>
                <span :class="$style.colNum">{{ t('trafficDialog.colGap') }}</span>
                <span :class="[$style.colNum, $style.colPerDay]">{{ t('trafficDialog.colPerDay') }}</span>
              </div>
              <div v-for="item in historyIntervals" :key="item.day + item.to" :class="$style.row">
                <span :class="$style.colDay">{{ item.day.slice(5) }}</span>
                <span :class="$style.colNum">{{ item.logins }}</span>
                <span :class="[$style.colNum, $style.numDown]">{{ item.broken ? '—' : formatSize(item.down) }}</span>
                <span :class="[$style.colNum, $style.numUp]">{{ item.broken ? '—' : formatSize(item.up) }}</span>
                <span :class="$style.colNum">{{ fmtDuration(item.ms) }}</span>
                <span :class="[$style.colNum, $style.colPerDay]">{{
                  item.broken ? '—' : perDay(item.up + item.down, item.ms)
                }}</span>
                <span v-if="item.broken" :class="$style.rowWarn">{{ t('trafficDialog.broken') }}</span>
              </div>
            </div>
          </section>

          <div :class="$style.notes">
            <span>{{ t('trafficDialog.basis') }}</span>
            <span v-if="skewText">{{ skewText }}</span>
          </div>
        </template>

        <div v-else :class="$style.empty">
          <div :class="$style.emptyTitle">{{ t('trafficDialog.empty') }}</div>
          <div :class="$style.emptyHint">{{ t('trafficDialog.emptyHint') }}</div>
        </div>
      </n-el>
    </n-spin>
  </n-modal>
</template>

<script setup lang="ts">
import { useTrafficStore, type ITrafficInterval } from '@/store/traffic'
import { formatSize } from '@/utils'
import { useI18n } from 'vue-i18n'

const DOWN_COLOR = '#16a34a'
const UP_COLOR = '#3b82f6'
const DAY_MS = 24 * 60 * 60 * 1000

const show = defineModel<boolean>('show', { default: false })
const { t, locale } = useI18n()
const trafficStore = useTrafficStore()
const loading = ref(false)

const hasData = computed(() => trafficStore.snapshots.length > 0)
const lastInterval = computed(() => trafficStore.lastInterval)
const historyIntervals = computed(() => trafficStore.historyIntervals)
const overall = computed(() => trafficStore.overall)
const current = computed(
  () => trafficStore.currentSession ?? { from: 0, to: 0, ms: 0, up: 0, down: 0, active: 0, broken: false }
)
/** 今天首次登录的时刻（本次记录的基线） */
const nowStart = computed(() => trafficStore.snapshots[trafficStore.snapshots.length - 1]?.t ?? 0)
const todayLogins = computed(() => trafficStore.snapshots[trafficStore.snapshots.length - 1]?.logins ?? 0)

const coverageText = computed(() => {
  const info = overall.value
  if (!info || !info.enough) {
    return t('trafficDialog.coveragePending')
  }
  return t('trafficDialog.coverage', { days: info.days.toFixed(1), date: formatTime(info.since) })
})

/** 服务器与本机时钟偏差超过 1 分钟才提示，秒级抖动属正常 */
const skewText = computed(() => {
  const skew = trafficStore.clockSkew
  if (!skew || Math.abs(skew) < 60 * 1000) {
    return ''
  }
  const minutes = Math.round(Math.abs(skew) / 60000)
  return t(skew > 0 ? 'trafficDialog.clockSkewAhead' : 'trafficDialog.clockSkewBehind', { minutes })
})

watch(show, async (val) => {
  if (!val) {
    return
  }
  // 打开时补一次采样，避免显示上一次轮询之后的数据
  loading.value = true
  try {
    await trafficStore.sample()
  } catch {
    // 采样失败时沿用已有本地数据，不阻塞展示
  } finally {
    loading.value = false
  }
})

function formatTime(ts: number) {
  if (!ts) {
    return '—'
  }
  return new Date(ts).toLocaleString(locale.value, {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false
  })
}

function rangeText(item: ITrafficInterval) {
  return `${formatTime(item.from)} → ${formatTime(item.to)}`
}

/** 时长：天/小时/分钟按需拼接；不足 1 分钟给秒，避免出现 "0 分钟" */
function fmtDuration(ms: number) {
  if (!Number.isFinite(ms) || ms <= 0) {
    return '—'
  }
  const seconds = Math.round(ms / 1000)
  if (seconds < 60) {
    return t('trafficDialog.durSec', { n: seconds })
  }
  const totalMinutes = Math.floor(seconds / 60)
  const days = Math.floor(totalMinutes / 1440)
  const hours = Math.floor((totalMinutes % 1440) / 60)
  const minutes = totalMinutes % 60
  const parts: string[] = []
  if (days) {
    parts.push(t('trafficDialog.durDay', { n: days }))
  }
  if (hours) {
    parts.push(t('trafficDialog.durHour', { n: hours }))
  }
  if (!days && minutes) {
    parts.push(t('trafficDialog.durMin', { n: minutes }))
  }
  return parts.join(' ')
}

/** 日均：同一个精确总量除以真实时长；时长过短时不猜，显示占位符 */
function perDay(bytes: number | undefined | null, ms: number | undefined | null) {
  const days = (ms ?? 0) / DAY_MS
  if (!bytes || !days || days < 0.02) {
    return '—'
  }
  return formatSize(bytes / days)
}
</script>

<style lang="less" module>
.dialog {
  :global(.n-card__content) {
    padding-top: 8px;
    max-height: 72vh;
    overflow-y: auto;
  }
}

.body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.head {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--action-color, rgba(128, 128, 128, 0.08));
}

.headItem {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.headLabel {
  font-size: 11px;
  opacity: 0.6;
}

.headValue {
  font-size: 14px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}

.headNote {
  font-size: 11px;
  opacity: 0.55;
}

.cards {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}

.card {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--border-color);
  border-radius: 8px;
  min-width: 0;
}

.cardWide {
  width: 100%;

  .metrics {
    grid-template-columns: repeat(auto-fit, minmax(110px, 1fr));
  }
}

.cardHead {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.cardTitle {
  font-size: 13px;
  font-weight: 600;
}

.cardSub {
  font-size: 11px;
  opacity: 0.55;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.metrics {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px 10px;
}

.metric {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.metricLabel {
  font-size: 11px;
  opacity: 0.6;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.metricValue {
  font-size: 15px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.meta {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 12px;
  font-size: 11px;
  opacity: 0.55;
}

.warn {
  color: #d97706;
  opacity: 1;
}

.cardEmpty {
  font-size: 12px;
  line-height: 1.6;
  opacity: 0.55;
}

.history {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.historyHead {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.table {
  display: flex;
  flex-direction: column;
  max-height: 216px;
  overflow-y: auto;
  border: 1px solid var(--border-color);
  border-radius: 8px;
}

.row {
  display: grid;
  grid-template-columns: 52px 40px minmax(0, 1fr) minmax(0, 1fr) 82px minmax(0, 1fr);
  align-items: center;
  gap: 6px;
  padding: 5px 10px;
  font-size: 12px;
  border-bottom: 1px solid var(--border-color);

  &:last-child {
    border-bottom: none;
  }
}

.rowHead {
  position: sticky;
  top: 0;
  z-index: 1;
  font-size: 11px;
  color: var(--text-color-3);
  background: var(--card-color);
}

.colDay,
.colNum {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}

.colNum {
  text-align: right;
}

.numDown {
  color: #16a34a;
}

.numUp {
  color: #3b82f6;
}

.rowWarn {
  grid-column: 1 / -1;
  font-size: 11px;
  color: #d97706;
}

.notes {
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: 11px;
  line-height: 1.5;
  opacity: 0.45;
}

.empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 40px 0;
  text-align: center;
}

.emptyTitle {
  font-size: 13px;
  font-weight: 500;
  opacity: 0.75;
}

.emptyHint {
  font-size: 11px;
  opacity: 0.45;
  max-width: 320px;
}

@media (max-width: 640px) {
  .head,
  .cards {
    grid-template-columns: minmax(0, 1fr);
  }

  .row {
    grid-template-columns: 46px 32px minmax(0, 1fr) minmax(0, 1fr) 68px;

    .colPerDay {
      display: none;
    }
  }

  .metrics {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
</style>
