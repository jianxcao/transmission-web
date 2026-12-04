<template>
  <footer :class="[$style.footer, props.class]">
    <div :class="$style.info">
      <template v-if="activeFilterTags.length > 0">
        <n-tag
          v-for="tag in activeFilterTags"
          :key="tag.key"
          :type="tag.type"
          size="small"
          closable
          :class="$style.filterTag"
          :title="clearFilterTip(tag)"
          :aria-label="clearFilterTip(tag)"
          role="button"
          tabindex="0"
          @click="onClearFilter(tag.key)"
          @keydown.enter.prevent="onClearFilter(tag.key)"
          @keydown.space.prevent="onClearFilter(tag.key)"
          @close="onClearFilter(tag.key)"
        >
          <span :class="$style.filterTagText">{{ filterTagText(tag) }}</span>
        </n-tag>
        <span :class="$style.divider" aria-hidden="true" />
      </template>
      <n-tag v-for="(item, i) in infoTags" :key="i" :type="item.type" size="small">{{ item.text }}</n-tag>
    </div>
    <div :class="$style.actions">
      <button
        v-for="item in transferItems"
        :key="item.direction"
        type="button"
        :class="$style.transfer"
        :title="item.title"
        @click="openSpeedLimitDialog(item.direction)"
      >
        <n-icon :component="item.icon" :color="item.color" size="19" :class="$style.transferIcon" />
        <span :class="$style.transferSpeed">
          <span>{{ item.rate }}</span>
          <span v-if="item.limit" :class="$style.limit">[{{ item.limit }}]</span>
        </span>
        <span :class="$style.total">({{ item.total }})</span>
      </button>
      <n-button
        :type="altSpeedEnabled ? 'warning' : 'default'"
        :secondary="altSpeedEnabled"
        :quaternary="!altSpeedEnabled"
        circle
        size="small"
        :disabled="!session"
        :loading="togglingAltSpeed"
        :title="altSpeedTooltip"
        :aria-label="altSpeedTooltip"
        :aria-pressed="altSpeedEnabled"
        class="flex items-center justify-center"
        @click="onToggleAltSpeed"
      >
        <template #icon>
          <n-icon :component="SpeedometerIcon" />
        </template>
      </n-button>
      <n-popover v-if="trackerSpeedStats.length > 0" trigger="click" placement="top-end">
        <template #trigger>
          <n-button
            quaternary
            circle
            size="small"
            :title="$t('statusBar.trackerSpeed')"
            :aria-label="$t('statusBar.trackerSpeed')"
          >
            <template #icon>
              <n-icon :component="WifiSharp" />
            </template>
          </n-button>
        </template>
        <div :class="$style.trackerStats">
          <div :class="$style.trackerStatsTitle">{{ $t('statusBar.trackerSpeed') }}</div>
          <div v-for="item in trackerSpeedStats" :key="item.id" :class="$style.trackerStatsRow">
            <span :class="$style.trackerStatsName">{{ item.site }}</span>
            <span v-if="item.limit">{{ item.limit }}</span>
            <span>↑ {{ formatSpeed(item.upload) }}</span>
            <span>↓ {{ formatSpeed(item.download) }}</span>
          </div>
        </div>
      </n-popover>
      <n-button
        quaternary
        circle
        size="small"
        @click="onToggleTheme"
        :title="$t('statusBar.toggleTheme')"
        class="flex items-center justify-center"
      >
        <template #icon>
          <n-icon :component="isDark ? MoonIcon : SunIcon" />
        </template>
      </n-button>
      <n-button
        quaternary
        circle
        size="small"
        @click="onShowAbout"
        :title="$t('statusBar.about')"
        class="flex items-center justify-center"
      >
        <template #icon>
          <n-icon :component="InfoIcon" />
        </template>
      </n-button>
    </div>
  </footer>
  <AboutDialog v-model:show="showAbout" />
  <GlobalSpeedLimitDialog
    v-model:show="showSpeedLimitDialog"
    :direction="speedLimitDirection"
    @saved="statsStore.fetchStats()"
  />
</template>
<script setup lang="ts">
import DoubleArrowDown from '@/assets/icons/doubleArrowDown.svg?component'
import DoubleArrowUp from '@/assets/icons/doubleArrowUp.svg?component'
import GlobalSpeedLimitDialog from '@/components/dialog/GlobalSpeedLimitDialog.vue'
import { useSessionStore, useSettingStore, useSiteLimitStore, useStatsStore, useTorrentStore } from '@/store'
import { formatSize, formatSpeed } from '@/utils'
import { toSiteGroupName } from '@/utils/siteLimitRules'
import {
  InformationCircle as InfoIcon,
  Moon as MoonIcon,
  SpeedometerOutline as SpeedometerIcon,
  Sunny as SunIcon,
  WifiSharp
} from '@vicons/ionicons5'
import { useMessage } from 'naive-ui'
import { useI18n } from 'vue-i18n'
import {
  getTorrentTrackerSites,
  getTrackerSiteKey,
  matchesTrackerHost,
  type ITorrentFilterTag,
  type TorrentFilterKey
} from '@/store/torrentUtils'

const props = defineProps<{
  class?: string
}>()

const sessionStore = useSessionStore()
const torrentStore = useTorrentStore()
const settingStore = useSettingStore()
const siteLimitStore = useSiteLimitStore()
const statsStore = useStatsStore()
const message = useMessage()
const { t: $t } = useI18n()

const session = computed(() => sessionStore.session)
const torrents = computed(() => torrentStore.torrents)
const transferSummary = computed(() =>
  torrents.value.reduce(
    (prev, t) => {
      prev.totalSize += t.sizeWhenDone || 0
      prev.downRate += t.rateDownload || 0
      prev.upRate += t.rateUpload || 0
      return prev
    },
    {
      totalSize: 0,
      downRate: 0,
      upRate: 0
    }
  )
)
const totalSize = computed(() => transferSummary.value.totalSize)
const computedFields = computed(() => transferSummary.value)
const selectedKeys = computed(() => torrentStore.selectedKeys || [])
const selectedSize = computed(() => {
  if (!selectedKeys.value.length) {
    return 0
  }
  return torrents.value
    .filter((t) => selectedKeys.value.includes(t.id))
    .reduce((sum, t) => sum + (t.sizeWhenDone || 0), 0)
})

const formatSiteLimit = (rule: { uploadLimit: number | null; downloadLimit: number | null }) => {
  const parts: string[] = []
  if (rule.uploadLimit) {
    parts.push(`↑ ${formatSpeed(rule.uploadLimit * 1024)}`)
  }
  if (rule.downloadLimit) {
    parts.push(`↓ ${formatSpeed(rule.downloadLimit * 1024)}`)
  }
  return parts.join(' / ')
}

const trackerSpeedStats = computed(() => {
  // Transmission 4.0+：规则存放在服务端带宽组里，按种子所属组统计
  if (siteLimitStore.serverMode) {
    const stats = siteLimitStore.speedByGroup
    return siteLimitStore.enabledRules.map((rule) => {
      const group = toSiteGroupName(rule.key)
      const current = stats.get(group)
      return {
        id: group,
        site: rule.key,
        limit: formatSiteLimit(rule),
        upload: current?.upload || 0,
        download: current?.download || 0
      }
    })
  }
  const rules = (settingStore.setting.trackerLimitRules || []).filter(
    (rule) =>
      rule &&
      rule.enabled &&
      typeof rule.pattern === 'string' &&
      rule.pattern.trim() &&
      (rule.uploadLimit != null || rule.downloadLimit != null)
  )
  const stats = rules.map((rule) => ({
    id: rule.id,
    site: getTrackerSiteKey(rule.pattern, settingStore.setting.ignoredTrackerPrefixes),
    limit: formatSiteLimit(rule),
    upload: 0,
    download: 0
  }))
  torrents.value.forEach((torrent) => {
    const sites = getTorrentTrackerSites(torrent, settingStore.setting.ignoredTrackerPrefixes)
    const ruleIndex = rules.findIndex((rule) => {
      const site = getTrackerSiteKey(rule.pattern, settingStore.setting.ignoredTrackerPrefixes)
      return matchesTrackerHost(sites, site)
    })
    if (ruleIndex < 0) {
      return
    }
    stats[ruleIndex].upload += torrent.rateUpload || 0
    stats[ruleIndex].download += torrent.rateDownload || 0
  })
  return stats
})

const limit = computed(() => {
  // 提前判断 session，不存在则返回默认值
  if (!session.value) {
    return {
      downRateLimit: null,
      upRateLimit: null,
      freeSpace: 0
    }
  }

  const altSpeedEnabled = Boolean(session.value['alt-speed-enabled'])
  const getEnabledLimit = (enabled: boolean, value: unknown) => {
    const numericValue = Number(value)
    return enabled && Number.isFinite(numericValue) && numericValue > 0 ? numericValue : null
  }
  const downRateLimit = getEnabledLimit(
    altSpeedEnabled || Boolean(session.value['speed-limit-down-enabled']),
    altSpeedEnabled ? session.value['alt-speed-down'] : session.value['speed-limit-down']
  )
  const upRateLimit = getEnabledLimit(
    altSpeedEnabled || Boolean(session.value['speed-limit-up-enabled']),
    altSpeedEnabled ? session.value['alt-speed-up'] : session.value['speed-limit-up']
  )

  const freeSpace = session.value['download-dir-free-space'] || 0

  return {
    downRateLimit,
    upRateLimit,
    freeSpace
  }
})

// 主题切换（naive-ui）
const isDark = computed(() => settingStore.setting.theme === 'dark')
function onToggleTheme() {
  settingStore.setTheme(isDark.value ? 'light' : 'dark')
}

const togglingAltSpeed = ref(false)
const altSpeedEnabled = computed(() => Boolean(session.value?.['alt-speed-enabled']))
const altSpeedTooltip = computed(() => {
  const down = formatSpeed((Number(session.value?.['alt-speed-down']) || 0) * 1024)
  const up = formatSpeed((Number(session.value?.['alt-speed-up']) || 0) * 1024)
  return $t(altSpeedEnabled.value ? 'statusBar.altSpeedOn' : 'statusBar.altSpeedOff', { down, up })
})
async function onToggleAltSpeed() {
  if (togglingAltSpeed.value) {
    return
  }
  togglingAltSpeed.value = true
  try {
    const enabled = await sessionStore.toggleAltSpeed()
    statsStore.fetchStats()
    message.success($t(enabled ? 'statusBar.altSpeedEnabledMsg' : 'statusBar.altSpeedDisabledMsg'))
  } catch {
    message.error($t('statusBar.altSpeedToggleFailed'))
  } finally {
    togglingAltSpeed.value = false
  }
}

// 关于弹窗（naive-ui n-dialog）
const showAbout = ref(false)
function onShowAbout() {
  showAbout.value = true
}

const speedLimitDirection = ref<'download' | 'upload'>('download')
const showSpeedLimitDialog = ref(false)
function openSpeedLimitDialog(direction: 'download' | 'upload') {
  speedLimitDirection.value = direction
  showSpeedLimitDialog.value = true
}

const currentStats = computed(() => statsStore.stats?.['current-stats'])
const transferItems = computed(() => [
  {
    direction: 'download' as const,
    icon: DoubleArrowDown,
    color: '#16a34a',
    rate: formatSpeed(statsStore.stats?.downloadSpeed ?? computedFields.value.downRate),
    limit: limit.value.downRateLimit === null ? '' : formatSpeed(limit.value.downRateLimit * 1024),
    total: formatSize(currentStats.value?.downloadedBytes ?? 0),
    title: $t('statusBar.setDownloadLimit')
  },
  {
    direction: 'upload' as const,
    icon: DoubleArrowUp,
    color: '#3b82f6',
    rate: formatSpeed(statsStore.stats?.uploadSpeed ?? computedFields.value.upRate),
    limit: limit.value.upRateLimit === null ? '' : formatSpeed(limit.value.upRateLimit * 1024),
    total: formatSize(currentStats.value?.uploadedBytes ?? 0),
    title: $t('statusBar.setUploadLimit')
  }
])

const infoTags = computed(() => [
  { text: $t('statusBar.totalSize', { size: formatSize(totalSize.value) }), type: 'info' as const },
  ...(selectedSize.value > 0
    ? [{ text: $t('statusBar.selectedSize', { size: formatSize(selectedSize.value) }), type: 'info' as const }]
    : []),
  { text: $t('statusBar.freeSpace', { size: formatSize(limit.value.freeSpace) }), type: 'info' as const }
])

// 当前生效的筛选条件（TR 版本、服务器地址已移至「关于」）
const activeFilterTags = computed(() => torrentStore.activeFilterTags)
const filterTagText = (tag: ITorrentFilterTag) => $t('statusBar.filterTag', { name: tag.name, value: tag.value })
const clearFilterTip = (tag: ITorrentFilterTag) =>
  $t('statusBar.clearFilter', { name: tag.name, value: tag.value })

function onClearFilter(key: TorrentFilterKey) {
  torrentStore.clearFilter(key)
}
</script>

<style module lang="less">
.footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  overflow: hidden;
  white-space: nowrap;
  width: 100%;
  height: 100%;
  padding: 0 8px;
  border-top: 1px solid var(--border-color);
  gap: 16px;
}

.info {
  display: flex;
  flex: 1;
  align-items: center;
  gap: 4px;
  min-width: 0;
  height: 100%;
  padding: 5px 0;
  overflow-x: auto;
  overflow-y: hidden;
  scrollbar-width: none;

  &::-webkit-scrollbar {
    display: none;
  }

  > * {
    flex: none;
  }
}

// 可点击移除的筛选标签
.filterTag {
  cursor: pointer;

  &:hover {
    opacity: 0.8;
  }

  &:focus-visible {
    outline: 2px solid var(--primary-color);
    outline-offset: 1px;
  }
}

.filterTagText {
  display: block;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.divider {
  width: 1px;
  height: 14px;
  margin: 0 2px;
  background: var(--border-color);
}

.actions {
  display: flex;
  align-items: center;
  flex-shrink: 0;
  height: 100%;
}

// 窄屏：状态栏整体横向滚动，保证筛选标签与右侧速度信息都能看到（不再是标签被挤成 0 宽）
@media (max-width: 768px) {
  .footer {
    gap: 8px;
    overflow-x: auto;
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }
  }

  .info {
    flex: 0 0 auto;
    overflow: visible;
  }

  .filterTagText {
    max-width: 140px;
  }
}

.trackerStats {
  min-width: 300px;
  max-width: min(560px, calc(100vw - 32px));
}

.trackerStatsTitle {
  font-weight: 600;
  margin-bottom: 6px;
}

.trackerStatsRow {
  display: grid;
  grid-template-columns: minmax(120px, 1fr) auto auto;
  gap: 10px;
  font-size: 12px;
  line-height: 1.8;
}

.trackerStatsName {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.transfer {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 22px;
  padding: 0 10px;
  border: 0;
  border-left: 1px solid var(--border-color);
  color: var(--text-color-2, inherit);
  background: transparent;
  font: inherit;
  white-space: nowrap;
  cursor: pointer;

  &:hover {
    color: var(--primary-color);
    background: var(--hover-color, rgb(128 128 128 / 10%));
  }

  &:focus-visible {
    outline: 2px solid var(--primary-color);
    outline-offset: -2px;
  }
}

.transferIcon {
  flex-shrink: 0;
}

.transferSpeed {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.limit {
  margin-left: 4px;
  color: var(--warning-color, #d97706);
}

@media (max-width: 720px) {
  .actions {
    min-width: 0;
    flex-shrink: 1;

    > :not(.transfer) {
      flex-shrink: 0;
    }
  }

  .total {
    display: none;
  }

  .transfer {
    min-width: 0;
    padding: 0 6px;
  }
}
</style>
