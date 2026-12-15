import type { Torrent } from '@/api/rpc'
import { rpc } from '@/api/rpc'
import { useColumns } from '@/composables/useColumns'
import { useSelection } from '@/composables/useSelection'
import i18n from '@/i18n'
import { useSettingStore } from '@/store/setting'
import { useSessionStore } from './session'
import { defineStore } from 'pinia'
import { computed, ref, watch, type Ref } from 'vue'
import {
  buildDirMenuList,
  buildDirMenuTree,
  buildFilterTags,
  detailFilterOptions,
  getTorrentTrackerSites,
  getTrackerSiteKey,
  isFilterActive,
  matchesTrackerHost,
  normalizeTorrent,
  pruneTrackerSitesCache,
  isFilterTorrents,
  mapToOptions,
  sortTorrents,
  torrentFilterKeys,
  withDerivedFields,
  type IMenuItem,
  type ITorrentFilterState,
  type TorrentFilterKey
} from './torrentUtils'

const listFields = [
  'activityDate',
  'addedDate',
  'bandwidthPriority',
  'doneDate',
  'downloadDir',
  'downloadedEver',
  'error',
  'errorString',
  'eta',
  'file-count',
  'group',
  'haveValid',
  'id',
  'isPrivate',
  'labels',
  'leftUntilDone',
  'magnetLink',
  'metadataPercentComplete',
  'name',
  'peersGettingFromUs',
  'peersSendingToUs',
  'percentDone',
  'recheckProgress',
  'pieceCount',
  'pieceSize',
  'queuePosition',
  'rateDownload',
  'rateUpload',
  'secondsSeeding',
  'sizeWhenDone',
  'status',
  'totalSize',
  'trackerStats',
  'uploadRatio',
  'uploadedEver',
  'trackerList',
  'seedIdleLimit',
  'seedIdleMode',
  'seedRatioLimit',
  'seedRatioMode',
  'sequential_download',
  'honorsSessionLimits',
  'downloadLimited',
  'uploadLimited',
  'downloadLimit',
  'uploadLimit',
  'peer-limit'
]

// 轮询只读取高频变化字段，静态元数据和 tracker 列表按较低频率刷新。
// Transmission 的 torrent-get 不提供分页参数，因此减少重复字段传输比前端分页更可靠。
const pollingFields = [
  'id',
  'name',
  'labels',
  'group',
  'downloadDir',
  'bandwidthPriority',
  'activityDate',
  'downloadedEver',
  'error',
  'errorString',
  'eta',
  'haveValid',
  'leftUntilDone',
  'metadataPercentComplete',
  'peersGettingFromUs',
  'peersSendingToUs',
  'percentDone',
  'queuePosition',
  'rateDownload',
  'rateUpload',
  'secondsSeeding',
  'sizeWhenDone',
  'status',
  'totalSize',
  'uploadRatio',
  'uploadedEver',
  'honorsSessionLimits',
  'downloadLimited',
  'downloadLimit',
  'uploadLimited',
  'uploadLimit',
  'peer-limit',
  'seedIdleLimit',
  'seedIdleMode',
  'seedRatioLimit',
  'seedRatioMode',
  'sequential_download'
]

const metadataRefreshInterval = 60_000

const detailFields = [
  'hashString',
  'recheckProgress',
  'files',
  'fileStats',
  'peers',
  'peersFrom',
  'creator',
  'comment',
  'dateCreated',
  'maxConnectedPeers'
]

export const useTorrentStore = defineStore('torrent', () => {
  const torrents = ref<Torrent[]>([])
  const settingStore = useSettingStore()
  const sessionStore = useSessionStore()
  const applyingTrackerRules = ref(false)
  // 每次种子轮询结束后自增，供其它 store 挂载轻量同步逻辑（如站点限速归组）
  const fetchTick = ref(0)
  const trackerRuleSignatures = new Map<number, string>()
  const fetching = ref(false)
  let trackerRuleApplyPending = false
  let lastMetadataFetchAt = 0
  // 排序相关
  const sortKey = ref<string>('id') // 默认按添加时间排序
  const sortOrder = ref<'asc' | 'desc'>('desc') // 默认降序
  function setSort(key: string) {
    if (sortKey.value === key) {
      sortOrder.value = sortOrder.value === 'asc' ? 'desc' : 'asc'
    } else {
      sortKey.value = key
      sortOrder.value = 'desc' // 新字段默认降序
    }
  }

  // 搜索关键字
  const search = ref('')

  // 过滤条件（单选，'all' 表示该维度不参与筛选）
  const statusFilter = ref<string>('all')
  const labelsFilter = ref<string>('all')
  const trackerFilter = ref<string>('all')
  const errorStringFilter = ref<string>('all')
  const downloadDirFilter = ref<string>('all')

  // 各筛选维度的 ref，供「清除单个筛选」与状态栏标签复用，避免多处手写映射
  const filterRefs = {
    status: statusFilter,
    labels: labelsFilter,
    downloadDir: downloadDirFilter,
    tracker: trackerFilter,
    error: errorStringFilter
  } satisfies Record<TorrentFilterKey, Ref<string>>

  // 列显示相关逻辑抽离
  const {
    columns,
    setVisibleColumns,
    updateColumnWidth,
    toggleColumnVisible,
    moveColumn,
    visibleColumns,
    tableMinWidth,
    mapColumnWidth,
    getColumnTitle
  } = useColumns()

  // 统计各筛选维度的可选值（标签/站点/错误/目录/状态）。
  // 只依赖种子数据与相关设置，与筛选条件解耦：切换筛选时不重算整表统计。
  const filterFacets = computed(() => {
    const labelsSet = new Map<string, IMenuItem>()
    const trackerSet = new Map<string, IMenuItem>()
    const errorStringSet = new Map<string, IMenuItem>()
    const downloadDirSet = new Map<string, IMenuItem>()
    const statusSet = new Map<string, IMenuItem>()

    // 目录菜单当前模式（read once，使其参与依赖收集）
    const dirMenuMode = settingStore.setting.dirMenuMode
    const ignoredTrackerPrefixes = settingStore.setting.ignoredTrackerPrefixes

    torrents.value.forEach((t) => {
      detailFilterOptions(t, labelsSet, trackerSet, errorStringSet, downloadDirSet, statusSet, ignoredTrackerPrefixes)
    })

    // 根据用户配置生成目录菜单：扁平 (list) 或 树形 (tree)
    // validKeys 用于校验当前过滤值是否仍然有效（数据/模式变化后失效则重置）
    const dirMenu = dirMenuMode === 'tree' ? buildDirMenuTree(downloadDirSet) : buildDirMenuList(downloadDirSet)
    const total = torrents.value.length
    return {
      labelsSet,
      trackerSet,
      errorStringSet,
      downloadDirSet,
      statusSet,
      dirValidKeys: dirMenu.validKeys,
      options: {
        labelsOptions: mapToOptions(labelsSet, total),
        trackerOptions: mapToOptions(trackerSet, total),
        errorStringOptions: mapToOptions(errorStringSet, total),
        downloadDirOptions: mapToOptions(downloadDirSet, total),
        downloadDirMenuOptions: dirMenu.options,
        statusOptions: mapToOptions(statusSet, total)
      }
    }
  })

  const options = computed(() => filterFacets.value.options)

  // 当前真正生效的筛选值：数据变化后某个筛选值已不存在时回退为「全部」。
  // 列表、侧边栏选中态与状态栏标签都读这一份结果，三者不会再出现不同步。
  const effectiveFilters = computed<ITorrentFilterState>(() => {
    const facets = filterFacets.value
    return {
      search: search.value,
      status: facets.statusSet.has(statusFilter.value) ? statusFilter.value : 'all',
      labels: facets.labelsSet.has(labelsFilter.value) ? labelsFilter.value : 'all',
      downloadDir: facets.dirValidKeys.has(downloadDirFilter.value) ? downloadDirFilter.value : 'all',
      tracker: facets.trackerSet.has(trackerFilter.value) ? trackerFilter.value : 'all',
      error: facets.errorStringSet.has(errorStringFilter.value) ? errorStringFilter.value : 'all',
      dirMenuMode: settingStore.setting.dirMenuMode,
      ignoredTrackerPrefixes: settingStore.setting.ignoredTrackerPrefixes
    }
  })

  // 把生效值写回 ref（不在 computed 内改状态，避免派生计算产生副作用）
  watch(
    effectiveFilters,
    (filters) => {
      for (const key of torrentFilterKeys) {
        if (filterRefs[key].value !== filters[key]) {
          filterRefs[key].value = filters[key]
        }
      }
    },
    { immediate: true }
  )

  // 过滤 + 排序：只在种子数据或筛选条件变化时重新计算
  const filterTorrents = computed(() => {
    const filters = effectiveFilters.value
    const filtered = torrents.value.filter((torrent) => isFilterTorrents(torrent, filters))
    if (sortKey.value) {
      sortTorrents(filtered, sortKey.value, sortOrder.value)
    }
    return filtered
  })

  const mapFilterTorrentsIndex = computed(() => {
    const index: Record<number, number> = {}
    filterTorrents.value.forEach((torrent, idx) => {
      index[torrent.id] = idx
    })
    return index
  })

  // 全量种子索引，与筛选无关，轮询时不必为了拿到索引而重算筛选结果
  const mapTorrentsIndex = computed(() => {
    const index: Record<number, number> = {}
    torrents.value.forEach((torrent, idx) => {
      index[torrent.id] = idx
    })
    return index
  })

  // 状态栏展示用：当前生效的筛选条件（多个筛选同时存在时全部列出）
  const activeFilterTags = computed(() => buildFilterTags(effectiveFilters.value, i18n.global.t))

  /** 只清除指定维度的筛选（恢复为「全部」），其它筛选条件与列表结果保持不变。 */
  function clearFilter(key: TorrentFilterKey) {
    const target = filterRefs[key]
    if (target && isFilterActive(target.value)) {
      target.value = 'all'
    }
  }

  const scrollToTorrentId = ref<number | null>(null)
  const scrollToTorrentRequest = ref(0)

  // selection 相关逻辑拆分
  const {
    mapSelectedKeys,
    selectedKeys,
    setSelectedKeys,
    toggleSelectedKey,
    clearSelectedKeys,
    selectRange,
    lastSelectedKey,
    setLastSelectedKey
  } = useSelection(() => filterTorrents.value)

  function requestScrollToTorrent(id: number | null) {
    if (id === null || mapFilterTorrentsIndex.value[id] === undefined) {
      return
    }
    scrollToTorrentId.value = id
    scrollToTorrentRequest.value += 1
  }

  function keepVisibleSelectionAndRequestScroll() {
    if (selectedKeys.value.length === 0) {
      return
    }
    const visibleSelectedKeys = selectedKeys.value.filter((id) => mapFilterTorrentsIndex.value[id] !== undefined)
    if (visibleSelectedKeys.length === 0) {
      clearSelectedKeys()
      return
    }
    const targetId =
      lastSelectedKey.value !== null && visibleSelectedKeys.includes(lastSelectedKey.value)
        ? lastSelectedKey.value
        : visibleSelectedKeys[visibleSelectedKeys.length - 1]
    setSelectedKeys(visibleSelectedKeys)
    setLastSelectedKey(targetId)
    requestScrollToTorrent(targetId)
  }

  /**
   * 种子状态变化（例如执行校验后变成「校验中」）会让它不再匹配当前筛选条件、
   * 从列表中消失，但它仍留在选中集合里：工具栏的删除/暂停等操作会作用到一个
   * 看不见的种子上。列表结果一变化就把不可见的选中项剔掉。
   */
  function pruneInvisibleSelection() {
    if (selectedKeys.value.length === 0) {
      return
    }
    const visibleKeys = selectedKeys.value.filter((id) => mapFilterTorrentsIndex.value[id] !== undefined)
    if (visibleKeys.length === selectedKeys.value.length) {
      return
    }
    if (visibleKeys.length === 0) {
      clearSelectedKeys()
      return
    }
    const preservedLastKey =
      lastSelectedKey.value !== null && visibleKeys.includes(lastSelectedKey.value)
        ? lastSelectedKey.value
        : visibleKeys[visibleKeys.length - 1]
    setSelectedKeys(visibleKeys)
    setLastSelectedKey(preservedLastKey)
  }

  watch(mapFilterTorrentsIndex, () => {
    pruneInvisibleSelection()
  })

  function getTrackerHosts(torrent: Torrent) {
    return getTorrentTrackerSites(torrent, settingStore.setting.ignoredTrackerPrefixes)
  }

  async function applyTrackerLimitRules(items: Torrent[]) {
    // Transmission 4.0+ 由服务端带宽组（site: 组）执行站点限速，前端不再写种子级限速
    if (settingStore.siteLimitServerEnabled !== false) {
      return
    }
    if (applyingTrackerRules.value) {
      trackerRuleApplyPending = true
      return
    }
    const rules = (settingStore.setting.trackerLimitRules || []).filter(
      (rule) =>
        rule &&
        rule.enabled &&
        typeof rule.pattern === 'string' &&
        rule.pattern.trim() &&
        (rule.uploadLimit != null || rule.downloadLimit != null)
    )
    const itemById = new Map(items.map((item) => [item.id, item]))
    const grouped = new Map<string, { ids: number[]; args: Record<string, unknown> }>()
    for (const torrent of items) {
      const hosts = getTrackerHosts(torrent)
      const rule = rules.find((candidate) => {
        const pattern = getTrackerSiteKey(candidate.pattern, settingStore.setting.ignoredTrackerPrefixes)
        return matchesTrackerHost(hosts, pattern)
      })
      const args: Record<string, unknown> = {}
      if (rule?.uploadLimit != null) {
        args.uploadLimited = true
        args.uploadLimit = Math.max(1, Math.round(rule.uploadLimit))
        args.honorsSessionLimits = true
      }
      if (rule?.downloadLimit != null) {
        args.downloadLimited = true
        args.downloadLimit = Math.max(1, Math.round(rule.downloadLimit))
        args.honorsSessionLimits = true
      }
      if (Object.keys(args).length === 0) {
        if (!rule) {
          trackerRuleSignatures.delete(torrent.id)
        }
        continue
      }
      const signature = `${rule?.id || 'none'}:${JSON.stringify(args)}`
      const ruleAlreadyApplied =
        !!rule &&
        torrent.honorsSessionLimits === true &&
        (rule.uploadLimit == null || (torrent.uploadLimited === true && torrent.uploadLimit === args.uploadLimit)) &&
        (rule.downloadLimit == null ||
          (torrent.downloadLimited === true && torrent.downloadLimit === args.downloadLimit))
      if (trackerRuleSignatures.get(torrent.id) === signature && ruleAlreadyApplied) {
        continue
      }
      if (!rule) {
        continue
      }
      const key = JSON.stringify(args)
      const group = grouped.get(key) || { ids: [], args }
      group.ids.push(torrent.id)
      grouped.set(key, group)
    }
    if (grouped.size === 0) {
      return
    }

    applyingTrackerRules.value = true
    try {
      for (const group of grouped.values()) {
        await rpc.torrentSet({ ids: group.ids, ...group.args })
        const argsSignature = JSON.stringify(group.args)
        for (const id of group.ids) {
          const item = itemById.get(id)
          if (item) {
            Object.assign(item, group.args)
          }
          const torrent = item
          const hosts = torrent ? getTrackerHosts(torrent) : new Set<string>()
          const rule = torrent
            ? rules.find((candidate) => {
                const pattern = getTrackerSiteKey(candidate.pattern, settingStore.setting.ignoredTrackerPrefixes)
                return matchesTrackerHost(hosts, pattern)
              })
            : undefined
          if (rule) {
            trackerRuleSignatures.set(id, `${rule.id}:${argsSignature}`)
          } else {
            trackerRuleSignatures.delete(id)
          }
        }
      }
    } catch (error) {
      console.warn('Failed to apply tracker limit rules', error)
    } finally {
      applyingTrackerRules.value = false
      if (trackerRuleApplyPending) {
        trackerRuleApplyPending = false
        void applyTrackerLimitRules(torrents.value)
      }
    }
  }

  async function fetchTorrents(forceMetadata = false) {
    if (fetching.value) {
      return
    }
    fetching.value = true
    try {
      const refreshMetadata =
        forceMetadata || torrents.value.length === 0 || Date.now() - lastMetadataFetchAt >= metadataRefreshInterval
      const listFormat = sessionStore.rpcVersion >= 18 || sessionStore.session?.version?.startsWith('4.') ? 'table' : 'objects'
      let res = await rpc.torrentGet(refreshMetadata ? listFields : pollingFields, undefined, undefined, listFormat)
      let fullFetch = refreshMetadata
      const oldIds = new Set(torrents.value.map((torrent) => torrent.id))
      // 新增种子可能在轻量轮询期间出现，补一次完整数据，避免列表出现空名称。
      if (
        !fullFetch &&
        res?.arguments?.torrents?.some((torrent) => !oldIds.has(torrent.id) || !torrent.name)
      ) {
        res = await rpc.torrentGet(listFields, undefined, undefined, listFormat)
        fullFetch = true
      }
      const old = torrents.value
      const oldIndex = mapTorrentsIndex.value
      let newRes = res?.arguments?.torrents || []
      newRes = newRes.map((t) => {
        const incoming = normalizeTorrent(t)
        const index = oldIndex[incoming.id]
        if (index === undefined) {
          return withDerivedFields(incoming)
        }
        if (fullFetch) {
          return withDerivedFields({ ...old[index], ...incoming })
        }
        // 轻量轮询只合并高频字段；仅依赖高频字段与已有 trackerStats 的错误和 tracker 状态
        // 需在合并后重算，其余仅依赖 trackerStats 的站点统计保留上次全量刷新结果。
        const updates = Object.fromEntries(
          pollingFields
            .filter((field) => field in incoming)
            .map((field) => [field, incoming[field as keyof Torrent]])
        )
        return withDerivedFields({ ...old[index], ...updates }, false)
      })
      torrents.value = newRes
      const activeIds = new Set(newRes.map((t) => t.id))
      for (const id of trackerRuleSignatures.keys()) {
        if (!activeIds.has(id)) {
          trackerRuleSignatures.delete(id)
        }
      }
      pruneTrackerSitesCache(activeIds)
      if (fullFetch) {
        lastMetadataFetchAt = Date.now()
      }
      fetchTick.value += 1
      void applyTrackerLimitRules(newRes)
    } finally {
      fetching.value = false
    }
  }

  async function fetchDetails() {
    if (selectedKeys.value.length === 0) {
      return
    }
    const id = lastSelectedKey.value
    if (id === null) {
      return
    }
    const res = await rpc.torrentGet([...detailFields, ...listFields], [id], {
      params: {
        type: 'detail'
      }
    })
    const index = mapTorrentsIndex.value[id]
    const detail = res?.arguments?.torrents?.[0]
    if (index !== undefined && detail) {
      Object.assign(torrents.value[index], withDerivedFields({ ...torrents.value[index], ...normalizeTorrent(detail) }))
    }
  }

  const interval = computed(() => settingStore.setting.polling.torrentInterval * 1000)
  const { pause: stopPolling, resume: startPolling } = useIntervalFn(fetchTorrents, interval, { immediate: false })
  const detailInterval = computed(() => settingStore.setting.polling.torrentDetailInterval * 1000)
  const { pause: stopDetailPolling, resume: startDetailPolling } = useIntervalFn(fetchDetails, detailInterval, {
    immediate: false
  })

  watch([search, statusFilter, labelsFilter, trackerFilter, errorStringFilter, downloadDirFilter, sortKey, sortOrder], () => {
    keepVisibleSelectionAndRequestScroll()
  })
  watch(
    () => settingStore.setting.trackerLimitRules,
    () => {
      if (torrents.value.length > 0) {
        void applyTrackerLimitRules(torrents.value)
      }
    },
    { deep: true }
  )
  ;(window as any).torrents = torrents
  return {
    getColumnTitle,
    torrents,
    fetchTick,
    filterTorrents,
    mapFilterTorrentsIndex,
    activeFilterTags,
    clearFilter,
    statusFilter,
    labelsFilter,
    trackerFilter,
    errorStringFilter,
    downloadDirFilter,
    search,
    labelsOptions: computed(() => options.value.labelsOptions),
    trackerOptions: computed(() => options.value.trackerOptions),
    errorStringOptions: computed(() => options.value.errorStringOptions),
    downloadDirOptions: computed(() => options.value.downloadDirOptions),
    downloadDirMenuOptions: computed(() => options.value.downloadDirMenuOptions),
    statusOptions: computed(() => options.value.statusOptions),
    fetchTorrents,
    mapSelectedKeys,
    selectedKeys,
    setSelectedKeys,
    toggleSelectedKey,
    clearSelectedKeys,
    selectRange,
    lastSelectedKey,
    setLastSelectedKey,
    startPolling,
    stopPolling,
    columns,
    setVisibleColumns,
    updateColumnWidth,
    toggleColumnVisible,
    moveColumn,
    visibleColumns,
    tableMinWidth,
    sortKey,
    sortOrder,
    setSort,
    mapColumnWidth,
    scrollToTorrentId,
    scrollToTorrentRequest,
    requestScrollToTorrent,
    fetchDetails,
    applyTrackerLimitRules,
    startDetailPolling,
    stopDetailPolling
  }
})
