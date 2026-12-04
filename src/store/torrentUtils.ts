import type { Torrent, TrackerStat } from '@/api/rpc'
import { matchesSiteKey, normalizeSiteKey } from '@/utils/siteLimitRules'
import { statusFilterFunMap, statusFilters } from '@/const/status'
import { Status } from '@/types/tr'
import { getTorrentProgress } from '@/utils/torrentProgress'
import { getEtaSeconds } from '@/utils/torrentEta'
import { ShuffleOutline } from '@vicons/ionicons5'
import i18n from '@/i18n'
import { isFunction } from 'lodash-es'

export interface IMenuItem {
  icon?: Component
  count: number
  color?: string
  label?: string
}

/** 列表左侧的筛选维度；每个维度同时只能有一个取值（'all' 表示不筛选）。 */
export type TorrentFilterKey = 'status' | 'labels' | 'downloadDir' | 'tracker' | 'error'

export const torrentFilterKeys: TorrentFilterKey[] = ['status', 'labels', 'downloadDir', 'tracker', 'error']

/** 参与筛选的全部状态；便于一次性构造、校验与展示。 */
export interface ITorrentFilterState {
  search: string
  status: string
  labels: string
  downloadDir: string
  tracker: string
  error: string
  dirMenuMode: 'list' | 'tree'
  ignoredTrackerPrefixes: string[]
}

export const isFilterActive = (value?: string) => Boolean(value) && value !== 'all'

/** 状态栏筛选标签：一个已生效的筛选条件对应一个标签。 */
export interface ITorrentFilterTag {
  key: TorrentFilterKey
  /** 维度名称，如「状态」「标签」 */
  name: string
  /** 当前取值文案 */
  value: string
  type: 'default' | 'success' | 'info' | 'warning' | 'error'
}

/** 将 Tracker 地址转换为适合展示和匹配的站点键。 */
export const getTrackerSiteKey = normalizeSiteKey
/** 检查规则模式是否匹配种子关联的任一站点键。pattern 和 sites 中的值均应已通过 getTrackerSiteKey 归一化。 */
export const matchesTrackerHost = matchesSiteKey


const trackerSitesCache = new Map<
  number,
  { trackerStats: Torrent['trackerStats']; trackerList: string; prefixes: string; sites: Set<string> }
>()
/** 清理不在当前种子集中的缓存条目。 */
export const pruneTrackerSitesCache = (activeIds: Set<number>) => {
  for (const id of trackerSitesCache.keys()) {
    if (!activeIds.has(id)) {
      trackerSitesCache.delete(id)
    }
  }
}


/** 获取一个种子关联的去重站点集合，兼容 trackerStats 尚未返回的阶段。 */
export const getTorrentTrackerSites = (torrent: Torrent, ignoredPrefixes: string[] = []) => {
  const trackerStats = torrent.trackerStats || []
  const trackerList = torrent.trackerList || ''
  const prefixes = ignoredPrefixes.join('|')
  const cached = trackerSitesCache.get(torrent.id)
  if (cached?.trackerStats === trackerStats && cached.trackerList === trackerList && cached.prefixes === prefixes) {
    return cached.sites
  }
  const sites = new Set<string>()
  for (const tracker of trackerStats) {
    if (tracker.host) {
      sites.add(getTrackerSiteKey(String(tracker.host), ignoredPrefixes))
    }
  }
  for (const line of (torrent.trackerList || '').split(/\s+/)) {
    if (line) {
      sites.add(getTrackerSiteKey(line, ignoredPrefixes))
    }
  }
  sites.delete('')
  trackerSitesCache.set(torrent.id, { trackerStats, trackerList, prefixes, sites })
  return sites
}

// 将所有的选项放到 map
export const detailFilterOptions = function (
  t: Torrent,
  labelsSet: Map<string, IMenuItem>,
  trackerSet: Map<string, IMenuItem>,
  errorStringSet: Map<string, IMenuItem>,
  downloadDirSet: Map<string, IMenuItem>,
  statusSet: Map<string, IMenuItem>,
  ignoredTrackerPrefixes: string[] = []
) {
  const $t = i18n.global.t
  // === 1. 统计各种选项（用于生成过滤选项） ===
  // labels 统计
  if (Array.isArray(t.labels) && t.labels.length > 0) {
    t.labels.forEach((l: string) => {
      const prev = labelsSet.get(l)
      labelsSet.set(l, { count: (prev?.count || 0) + 1 })
    })
  } else {
    const prev = labelsSet.get('noLabels')
    labelsSet.set('noLabels', { count: (prev?.count || 0) + 1, label: $t('common.noLabels') })
  }
  // tracker 统计：同一个种子对同一个站点只计数一次
  const trackerSites = getTorrentTrackerSites(t, ignoredTrackerPrefixes)
  if (trackerSites.size > 0) {
    trackerSites.forEach((site) => {
      const prev = trackerSet.get(site)
      trackerSet.set(site, { count: (prev?.count || 0) + 1 })
    })
  } else {
    const prev = trackerSet.get('noTracker')
    trackerSet.set('noTracker', { count: (prev?.count || 0) + 1, label: $t('common.noTracker') })
  }

  // error 统计
  if (t.cachedError) {
    const prev = errorStringSet.get(t.cachedError)
    errorStringSet.set(t.cachedError, { count: (prev?.count || 0) + 1, color: 'var(--error-color)' })
  }

  // downloadDir 统计
  if (t.downloadDir) {
    const prev = downloadDirSet.get(t.downloadDir)
    downloadDirSet.set(t.downloadDir, { count: (prev?.count || 0) + 1 })
  }

  // status 统计
  statusFilters.forEach((filter) => {
    const prev = statusSet.get(filter.key)
    let count = prev?.count || 0
    if (filter.filter(t)) {
      count++
    }
    statusSet.set(filter.key, {
      icon: filter.icon,
      color: filter.color,
      label: filter.label($t),
      count: count
    })
  })
}

// 将 map 转换成数组
export const mapToOptions = (map: Map<string, IMenuItem>, total: number) => {
  const $t = i18n.global.t
  return [
    { key: 'all', label: `${$t('common.all', { total })}`, icon: ShuffleOutline },
    ...Array.from(map.entries()).map(([item, value]) => {
      const label = isFunction(value.label) ? value.label($t) : value.label
      return {
        key: item,
        label: `${label || item}（${value.count}）`,
        color: value?.color,
        icon: value?.icon
      } as {
        key: string
        label: string
        color?: string
        icon?: Component
      }
    })
  ]
}

// 目录菜单选项（树形结构）
export interface IDirMenuOption {
  key: string
  label: string
  count: number
  // 树形菜单里有子目录的节点仍要能被选中（筛选自身及子目录），
  // 因此子节点挂在这个字段上，而不是 n-menu 用来判断「只能展开」的 children
  dirChildren?: IDirMenuOption[]
}

const lastSegmentOf = (path: string): string => {
  if (!path) {
    return ''
  }
  const idx = path.lastIndexOf('/')
  return idx < 0 ? path : path.substring(idx + 1)
}

// 将扁平的下载目录集合按 `/` 切分构建成树形菜单
// - 严格按真实层级展开，每一级目录都是单独的可点击/可折叠节点
//   （即使该层级只有一个子节点也不合并，符合「先出来一级，再手动点开
//    二级、三级」的诉求）
// - 父节点数量为自身 + 所有后代的累计
// - 绝对路径前导 `/` 产生的空根节点自动跳过，其子节点直接作为顶层项
//   （并在 label 上保留 `/` 作为视觉提示）
// - 同时返回 validKeys 集合，便于校验当前过滤值是否还有效
export const buildDirMenuTree = (
  downloadDirSet: Map<string, IMenuItem>
): { options: IDirMenuOption[]; validKeys: Set<string> } => {
  interface ITreeNode {
    fullPath: string
    count: number
    totalCount: number
    children: Map<string, ITreeNode>
  }

  const root: ITreeNode = { fullPath: '', count: 0, totalCount: 0, children: new Map() }

  for (const [dir, item] of downloadDirSet.entries()) {
    // 去掉末尾的多余斜杠，保证路径统一
    const normalized = dir.replace(/\/+$/, '')
    const parts = normalized.split('/')
    let cumPath = ''
    let curNode = root
    for (let i = 0; i < parts.length; i++) {
      cumPath = i === 0 ? parts[i] : `${cumPath}/${parts[i]}`
      let child = curNode.children.get(cumPath)
      if (!child) {
        child = { fullPath: cumPath, count: 0, totalCount: 0, children: new Map() }
        curNode.children.set(cumPath, child)
      }
      curNode = child
    }
    // 累加 count，避免不同路径归一化后冲突时丢数据
    curNode.count += item.count
  }

  // DFS 计算累计数量
  const computeTotal = (node: ITreeNode): number => {
    let total = node.count
    for (const child of node.children.values()) {
      total += computeTotal(child)
    }
    node.totalCount = total
    return total
  }
  computeTotal(root)

  const validKeys = new Set<string>(['all'])

  // 计算节点相对父节点的 label：
  // - 如果父节点是空根（绝对路径根），label 直接用 fullPath（带前导 `/`）
  // - 否则只取末段 segment
  // - 兜底：fullPath 为空（极端情况）回退为 `/`
  const computeSegment = (fullPath: string, parentPath: string): string => {
    if (parentPath === '' && fullPath !== '') {
      return fullPath
    }
    return lastSegmentOf(fullPath) || fullPath || '/'
  }

  // 递归转换成 n-menu 选项；parentPath 是上一级真实显示出来的节点 path
  const toOption = (node: ITreeNode, parentPath: string): IDirMenuOption => {
    validKeys.add(node.fullPath)
    const segment = computeSegment(node.fullPath, parentPath)
    const children: IDirMenuOption[] = []
    for (const child of node.children.values()) {
      children.push(toOption(child, node.fullPath))
    }
    const result: IDirMenuOption = {
      key: node.fullPath,
      label: `${segment}（${node.totalCount}）`,
      count: node.totalCount
    }
    if (children.length > 0) {
      result.dirChildren = children
    }
    return result
  }

  const options: IDirMenuOption[] = []
  for (const child of root.children.values()) {
    // 跳过绝对路径前导 `/` 形成的空根节点，把它的子节点直接提到顶层
    if (child.fullPath === '' && child.count === 0 && child.children.size > 0) {
      for (const grandchild of child.children.values()) {
        options.push(toOption(grandchild, ''))
      }
    } else {
      options.push(toOption(child, ''))
    }
  }

  return { options, validKeys }
}

// 扁平的目录菜单（保留原有交互），用于和树形菜单对应统一的数据结构
export const buildDirMenuList = (
  downloadDirSet: Map<string, IMenuItem>
): { options: IDirMenuOption[]; validKeys: Set<string> } => {
  const validKeys = new Set<string>(['all'])
  const options: IDirMenuOption[] = []
  for (const [dir, item] of downloadDirSet.entries()) {
    validKeys.add(dir)
    options.push({
      key: dir,
      label: `${dir}（${item.count}）`,
      count: item.count
    })
  }
  return { options, validKeys }
}

const normalizeTorrentSearchText = (value: string) => value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

// 是否可以过滤这个种子
// 入参使用普通值而不是 ref：调用方（store）先在 effectiveFilters 中统一解析
// 「当前生效的筛选值」，列表、侧边栏和状态栏标签因此共享同一份状态。
export const isFilterTorrents = function (t: Torrent, filters: ITorrentFilterState) {
  // === 2. 同时进行过滤判断 ===
  let shouldInclude = true
  const normalizedSearch = normalizeTorrentSearchText(filters.search)

  // 搜索过滤
  if (normalizedSearch && !normalizeTorrentSearchText(t.name).includes(normalizedSearch)) {
    shouldInclude = false
  }

  // 状态过滤
  if (shouldInclude && isFilterActive(filters.status) && !statusFilterFunMap.get(filters.status)?.(t)) {
    shouldInclude = false
  }

  // 标签过滤
  if (shouldInclude && isFilterActive(filters.labels)) {
    const labels = t.labels || []
    const isNoLabels = filters.labels === 'noLabels' && labels.length === 0
    if (!isNoLabels && !labels.includes(filters.labels)) {
      shouldInclude = false
    }
  }

  // tracker 过滤
  if (shouldInclude && isFilterActive(filters.tracker)) {
    const trackerSites = getTorrentTrackerSites(t, filters.ignoredTrackerPrefixes)
    const isNoTracker = filters.tracker === 'noTracker' && trackerSites.size === 0
    if (!isNoTracker && !trackerSites.has(filters.tracker)) {
      shouldInclude = false
    }
  }

  // 错误过滤
  if (shouldInclude && isFilterActive(filters.error) && t.cachedError !== filters.error) {
    shouldInclude = false
  }

  // 下载目录过滤
  // - tree 模式：前缀匹配（父目录可筛出其下所有子目录的种子）
  // - list 模式：精确匹配（保留原始扁平菜单的语义）
  if (shouldInclude && isFilterActive(filters.downloadDir)) {
    const filterPath = filters.downloadDir
    const torrentDir = t.downloadDir || ''
    if (filters.dirMenuMode === 'tree') {
      const normalizedFilter = filterPath.replace(/\/+$/, '')
      const normalizedDir = torrentDir.replace(/\/+$/, '')
      const matchesDir = normalizedDir === normalizedFilter || normalizedDir.startsWith(`${normalizedFilter}/`)
      if (!matchesDir) {
        shouldInclude = false
      }
    } else if (torrentDir !== filterPath) {
      shouldInclude = false
    }
  }

  return shouldInclude
}

const filterTagMeta: Record<TorrentFilterKey, { nameKey: string; type: ITorrentFilterTag['type'] }> = {
  status: { nameKey: 'statusBar.filterStatus', type: 'success' },
  labels: { nameKey: 'statusBar.filterLabels', type: 'info' },
  downloadDir: { nameKey: 'statusBar.filterDownloadDir', type: 'default' },
  tracker: { nameKey: 'statusBar.filterTracker', type: 'warning' },
  error: { nameKey: 'statusBar.filterError', type: 'error' }
}

/** 把筛选值转成展示文案：状态用本地化名称，特殊值（无标签/无Tracker）单独翻译。 */
export const getFilterValueLabel = (
  key: TorrentFilterKey,
  value: string,
  $t: (key: string) => string
): string => {
  if (key === 'status') {
    return statusFilters.find((filter) => filter.key === value)?.label($t) ?? value
  }
  if (key === 'labels' && value === 'noLabels') {
    return $t('common.noLabels')
  }
  if (key === 'tracker' && value === 'noTracker') {
    return $t('common.noTracker')
  }
  return value
}

/** 依据当前生效的筛选值生成状态栏标签，顺序与侧边栏一致，未生效的维度不产生标签。 */
export const buildFilterTags = (
  values: Record<TorrentFilterKey, string>,
  $t: (key: string) => string
): ITorrentFilterTag[] => {
  const tags: ITorrentFilterTag[] = []
  for (const key of torrentFilterKeys) {
    const value = values[key]
    if (!isFilterActive(value)) {
      continue
    }
    tags.push({
      key,
      name: $t(filterTagMeta[key].nameKey),
      value: getFilterValueLabel(key, value, $t),
      type: filterTagMeta[key].type
    })
  }
  return tags
}

// 排序
export const sortTorrents = function (filtered: Torrent[], sortKey: string, sortOrder: 'asc' | 'desc') {
  const ascending = sortOrder === 'asc'
  const getSortValue = (torrent: Torrent) => {
    if (sortKey === 'percentDone') {
      return getTorrentProgress(torrent)
    }
    if (sortKey === 'eta') {
      return getEtaSeconds(torrent)
    }
    return torrent[sortKey as keyof Torrent]
  }
  filtered.sort((a, b) => {
    const aValue = getSortValue(a)
    const bValue = getSortValue(b)
    // 处理 undefined/null
    if (aValue == null && bValue == null) {
      return 0
    }
    if (aValue == null) {
      return ascending ? -1 : 1
    }
    if (bValue == null) {
      return ascending ? 1 : -1
    }
    // 数字、字符串、日期
    let result = 0
    if (aValue === bValue) {
      result = 0
    } else if (typeof aValue === 'number' && typeof bValue === 'number') {
      result = ascending ? aValue - bValue : bValue - aValue
    } else if (typeof aValue === 'string' && typeof bValue === 'string') {
      result = ascending ? aValue.localeCompare(bValue) : bValue.localeCompare(aValue)
    }

    // 特殊列的多级排序处理
    // 1. 如果是做种人数列 (peersSendingToUs)，在活跃做种人数相等时，比较总做种人数 (cachedSeedsTotal)
    if (result === 0 && sortKey === 'peersSendingToUs') {
      const aSeeds = a.cachedSeedsTotal ?? 0
      const bSeeds = b.cachedSeedsTotal ?? 0
      result = ascending ? aSeeds - bSeeds : bSeeds - aSeeds
    }
    // 2. 如果是下载人数列 (peersGettingFromUs)，在活跃下载人数相等时，比较总下载人数 (cachedPeersTotal)
    else if (result === 0 && sortKey === 'peersGettingFromUs') {
      const aPeers = a.cachedPeersTotal ?? 0
      const bPeers = b.cachedPeersTotal ?? 0
      result = ascending ? aPeers - bPeers : bPeers - aPeers
    }

    // 其他类型（如布尔、对象等）
    // result = 0 时，说明字段值相等，需要二次排序
    if (result === 0 && sortKey !== 'name') {
      const aName = a.name || ''
      const bName = b.name || ''
      result = ascending ? aName.localeCompare(bName) : bName.localeCompare(aName)
    }
    return result
  })
}

// 获取 torrent 错误
export const getTorrentError = (t: Torrent): string => {
  let torrentError = t.errorString
  let trackerError = ''
  let noTrackerError = false

  for (const trackerStat of t.trackerStats || []) {
    let err = ''
    if ((trackerStat.hasAnnounced as boolean) && !(trackerStat.lastAnnounceSucceeded as boolean)) {
      err = trackerStat.lastAnnounceResult as string
    }
    if (err === '' || err === 'Success') {
      noTrackerError = true
    } else if (trackerError === '') {
      // If the torrent error string is equal to some tracker error string,
      // then igonore the global error string
      if (err === torrentError) {
        torrentError = ''
      }
      trackerError = `Tracker: ${err}`
    }
  }

  if (noTrackerError || t.status === Status.stopped) {
    return torrentError
  } else {
    return trackerError
  }
}

// 获取 tracker 状态
export const getTrackerAnnounceState = (tracker: TrackerStat) => {
  const $t = i18n.global.t
  if (tracker.announceState === 3) {
    return $t('statusFilter.working') + '(' + $t('status.uploading') + ')'
  }
  if (tracker.hasAnnounced) {
    if (tracker.lastAnnounceSucceeded) {
      return $t('statusFilter.working')
    }
    if (tracker.lastAnnounceResult === 'Success') {
      return $t('statusFilter.working')
    }
    return tracker.lastAnnounceResult
  }
  return ''
}

// 获取 tracker 状态
export const getTrackerStatus = (torrent: Torrent): string => {
  const trackers = torrent.trackerStats || []
  if (torrent.status === Status.stopped || trackers.length === 0) {
    return ''
  }
  return getTrackerAnnounceState(trackers[0])
}

export const portRe = /:\d+$/
export const prefixRe = /^((t|tr|tk|tracker|bt|open|opentracker)\d*)\.[^.]+\.[^.]+$/

// 获取 torrent 主要 tracker
export const getTorrentMainTracker = (torrent: Torrent): string => {
  const trackerStats = torrent.trackerStats || []
  if (trackerStats.length === 0) {
    return '没有 Tracker'
  }
  let host = trackerStats[0].host as string
  const portMatch = portRe.exec(host)
  if (portMatch != null) {
    host = host.substring(0, portMatch.index)
  }
  const prefixMatch = prefixRe.exec(host)
  if (prefixMatch != null) {
    host = host.substring(prefixMatch[1].length + 1)
  }
  return host
}

// 获取做种总数
export const getSeedsTotal = (torrent: Torrent): number => {
  const trackerStats = torrent.trackerStats || []
  let seeds = trackerStats.length > 0 ? 0 : -1
  trackerStats.forEach((tracker: TrackerStat) => {
    seeds = Math.max(seeds, tracker.seederCount as number)
  })
  return seeds
}

// 获取下载总数
export const getPeersTotal = (torrent: Torrent): number => {
  const trackerStats = torrent.trackerStats || []
  let peers = trackerStats.length > 0 ? 0 : -1
  trackerStats.forEach((tracker: TrackerStat) => {
    peers = Math.max(peers, tracker.leecherCount as number)
  })
  return peers
}

/** 归一化字段格式（统一路径分隔符），不计算派生字段。 */
export const normalizeTorrent = (torrent: Torrent): Torrent => {
  const normalized = { ...torrent }
  if (typeof torrent.downloadDir === 'string') {
    normalized.downloadDir = torrent.downloadDir.replace(/\\/g, '/')
  }
  return normalized
}

/**
 * 计算列表展示用的派生字段。
 * 轻量轮询与完整拉取合并后都要调用一次，否则错误状态、tracker 状态会停留在上次完整刷新的结果；
 * 轻量轮询未拉取 trackerStats 时可传 includeTrackerStats = false，跳过仅依赖 trackerStats 的派生统计。
 */
export const withDerivedFields = (torrent: Torrent, includeTrackerStats = true): Torrent => ({
  ...torrent,
  cachedError: getTorrentError(torrent),
  cachedTrackerStatus: getTrackerStatus(torrent),
  ...(includeTrackerStats
    ? {
        // 主要的 tracker，并进行格式化
        cachedMainTracker: getTorrentMainTracker(torrent),
        // 做种总数
        cachedSeedsTotal: getSeedsTotal(torrent),
        // 当前下载总数
        cachedPeersTotal: getPeersTotal(torrent)
      }
    : {})
})

