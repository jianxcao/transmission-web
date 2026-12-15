import { getServerClockOffset, rpc, serverNow } from '@/api/rpc'
import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { useSettingStore } from './setting'

/**
 * 传输情况：每日登录快照 + 差值
 *
 * Transmission 的 RPC 只有两个累计标量（`session-stats` 的 `cumulative-stats`
 * 与 `current-stats`），没有按天/按小时的历史数据，所以「每天多少」本身无法从
 * 服务器直接读到。
 *
 * 这里的口径是「按天一条记录」：
 * - 每天第一次打开页面时，把累计上传/下载字节存成一个快照；同一天再打开只累加
 *   登录次数，不新增记录，避免列表被反复登录刷爆；
 * - 相邻两条记录相减 = 这段时间真实发生的流量，与中间隔了多久无关（累计计数单调
 *   递增，且持久化在 Transmission 的 stats.json 里），因此长时间不登录也不会算歪；
 * - 「平均每天」= 差值 / 实际间隔天数，同一个精确总量除以真实时长，不做按天分摊；
 * - 也正因为如此，「今天」这条记录只代表从今天首次登录到下一次登录（或到现在）
 *   的增量，中途的登录次数只作参考，不切分流量。
 *
 * 时间基准：采样时刻统一取服务器时钟（由 RPC 响应头的 Date 推算），按本机
 * 时区做日历日分组和格式化展示，避免本机时钟不准导致时长失真，也避免跨时区
 * 用户出现日期列与登录时间错位。
 *
 * 已知边界：
 * 1. 若在两条记录之间手动「重置统计」，累计计数归零，差值会变负——这类记录标记为
 *    不可用，不编造数字；
 * 2. 「今天以来」只在本页面打开期间刷新；页面关掉后这段流量会归入下一次登录的记录，
 *    总量不丢。
 */
export interface ITrafficSnapshot {
  /** 采样时刻（服务器时钟的 epoch 毫秒），当天首次登录的时刻 */
  t: number
  /** 当天首次登录时的累计上传字节数 */
  up: number
  /** 当天首次登录时的累计下载字节数 */
  down: number
  /** Transmission 启动次数（cumulative-stats.sessionCount） */
  runs: number
  /** 累计活跃秒数（cumulative-stats.secondsActive） */
  active: number
  /** 该记录所属日期（按本机时区换算的 YYYY-MM-DD） */
  day: string
  /** 当天登录次数 */
  logins: number
  /** 当天最近一次记录登录的时刻（用于 REFRESH_GAP 刷新防抖） */
  lastSeen?: number
  /** 该记录紧跟在一次计数重置之后，与上一条的差值不可信 */
  reset?: boolean
}

export interface ITrafficInterval {
  /** 记录日期（区间起点所在日） */
  day: string
  /** 区间起点（该日首次登录） */
  from: number
  /** 区间终点（下一次登录） */
  to: number
  /** 当天登录次数 */
  logins: number
  /** 区间时长（毫秒） */
  ms: number
  /** 区间内上传字节数 */
  up: number
  /** 区间内下载字节数 */
  down: number
  /** 区间内 Transmission 活跃秒数 */
  active: number
  /** 区间内 Transmission 重启次数 */
  restarts: number
  /** 累计计数被重置，差值不可信 */
  broken: boolean
}

const STORAGE_PREFIX = 'traffic-login:'
/** 旧方案（按天累积 / 每次登录一条）的键前缀，读到即清理 */
const LEGACY_PREFIXES = ['traffic-history:', 'traffic-login-v1:']
const STORAGE_VERSION = 2
/** 保留的记录天数 */
const MAX_SNAPSHOTS = 60
/** 同一天内该间隔内的再次打开视为刷新，不计入登录次数 */
const REFRESH_GAP = 2 * 60 * 1000
const DAY_MS = 24 * 60 * 60 * 1000

const asNum = (value: unknown) => {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

const pad2 = (n: number) => String(n).padStart(2, '0')

/** 日期键（服务器时间戳按本机时区换算的日历日，与 UI 展示时间保持一致） */
const dayKey = (ts: number) => {
  const d = new Date(ts)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

interface IPersistPayload {
  version: number
  snapshots: ITrafficSnapshot[]
}

export const useTrafficStore = defineStore('traffic', () => {
  const settingStore = useSettingStore()

  // 不同服务器（domain）的累计计数互不相干，按 host 分开存
  const storageKey = computed(() => `${STORAGE_PREFIX}${settingStore.serverHost || 'default'}`)
  /** 每日记录，按日期升序；最后一条即本次登录的基线 */
  const snapshots = ref<ITrafficSnapshot[]>([])
  /** 当前实时累计值（不持久化） */
  const live = ref<ITrafficSnapshot | null>(null)
  const loadedKey = ref('')
  /** 服务器时钟偏差（毫秒，正数表示服务器更快），用于 UI 提示 */
  const clockSkew = ref(0)
  /** 本次页面加载是否已经处理过登录记录 */
  let loginHandled = false

  function load() {
    const key = storageKey.value
    if (loadedKey.value === key) {
      return
    }
    loadedKey.value = key
    snapshots.value = []
    live.value = null
    loginHandled = false
    try {
      // 旧版本的数据结构不再使用，顺手清掉避免占空间
      LEGACY_PREFIXES.forEach((prefix) => localStorage.removeItem(`${prefix}${settingStore.serverHost || 'default'}`))
      const raw = localStorage.getItem(key)
      if (!raw) {
        return
      }
      const parsed = JSON.parse(raw) as Partial<IPersistPayload>
      if (parsed?.version !== STORAGE_VERSION || !Array.isArray(parsed.snapshots)) {
        return
      }
      snapshots.value = parsed.snapshots
        .map((item) => ({
          t: asNum(item?.t),
          up: asNum(item?.up),
          down: asNum(item?.down),
          runs: asNum(item?.runs),
          active: asNum(item?.active),
          day: typeof item?.day === 'string' && item.day ? item.day : dayKey(asNum(item?.t)),
          logins: Math.max(1, asNum(item?.logins)),
          lastSeen: asNum(item?.lastSeen) || asNum(item?.t),
          reset: Boolean(item?.reset)
        }))
        .filter((item) => item.t > 0)
        .sort((a, b) => a.t - b.t)
        // 同一天只保留一条（防御旧数据里同一天多条的情况）
        .filter((item, index, list) => index === 0 || list[index - 1].day !== item.day)
        .slice(-MAX_SNAPSHOTS)
    } catch {
      // 本地数据损坏时按空数据处理，不影响主流程
    }
  }

  function persist() {
    try {
      const payload: IPersistPayload = { version: STORAGE_VERSION, snapshots: snapshots.value }
      localStorage.setItem(storageKey.value, JSON.stringify(payload))
    } catch {
      // 隐身模式 / 配额超限时静默失败
    }
  }

  function replaceLast(snapshot: ITrafficSnapshot) {
    snapshots.value = [...snapshots.value.slice(0, -1), snapshot]
    persist()
  }

  function pushSnapshot(snapshot: ITrafficSnapshot) {
    snapshots.value = [...snapshots.value, snapshot].slice(-MAX_SNAPSHOTS)
    persist()
  }

  /**
   * 记录一次累计计数采样（每个页面加载只处理一次登录）
   * @param uploaded 累计上传字节数
   * @param downloaded 累计下载字节数
   * @param runs Transmission 启动次数（sessionCount）
   * @param active 累计活跃秒数（secondsActive）
   * @param at 采样时刻（服务器时钟）
   */
  function record(
    uploaded: number,
    downloaded: number,
    runs: number = 0,
    active: number = 0,
    at: number = serverNow()
  ) {
    if (!Number.isFinite(uploaded) || !Number.isFinite(downloaded)) {
      return
    }
    load()
    clockSkew.value = getServerClockOffset()
    const today = dayKey(at)
    const next: ITrafficSnapshot = {
      t: at,
      up: uploaded,
      down: downloaded,
      runs,
      active,
      day: today,
      logins: 1,
      lastSeen: at
    }
    live.value = next

    const last = snapshots.value[snapshots.value.length - 1]
    if (loginHandled) {
      if (!last) {
        pushSnapshot(next)
        return
      }
      // 时钟回拨或向西跨时区导致日期倒退时不追加乱序快照
      if (today < last.day) {
        return
      }
      const reset = uploaded < last.up || downloaded < last.down
      // 页面常驻跨天时自动切出新的一天快照，避免长期不刷新导致多天堆在「今天以来」里
      if (today > last.day) {
        pushSnapshot(reset ? { ...next, reset: true } : next)
        return
      }
      if (reset) {
        replaceLast({ ...next, logins: last.logins, reset: true })
      }
      return
    }
    loginHandled = true

    if (!last) {
      // 第一次使用：今天首次登录即为记录起点
      pushSnapshot(next)
      return
    }

    if (today < last.day) {
      return
    }

    const reset = uploaded < last.up || downloaded < last.down
    if (reset) {
      // 计数被重置：以当前值为新起点，同日则整条替换，跨日则新增一条
      if (last.day === today) {
        replaceLast({ ...next, logins: last.logins + 1, reset: true })
      } else {
        pushSnapshot({ ...next, reset: true })
      }
      return
    }

    if (last.day === today) {
      // 同一天再次登录：按距上一次登录（lastSeen）的间隔防抖，只累加登录次数，保留当天首次登录的基线
      const prevSeen = last.lastSeen ?? last.t
      const counted = at - prevSeen >= REFRESH_GAP ? last.logins + 1 : last.logins
      if (counted !== last.logins || last.lastSeen !== at) {
        replaceLast({ ...last, logins: counted, lastSeen: at })
      }
      return
    }

    // 跨天（today > last.day）：新增当天的一条记录
    pushSnapshot(next)
  }

  /** 主动采样一次，供面板打开时补齐当前数据 */
  async function sample() {
    const res = await rpc.sessionStats()
    const cumulative = res?.arguments?.['cumulative-stats']
    if (cumulative) {
      record(
        asNum(cumulative.uploadedBytes),
        asNum(cumulative.downloadedBytes),
        asNum(cumulative.sessionCount),
        asNum(cumulative.secondsActive)
      )
    }
  }

  /** 每天一条：相邻记录之差（该日首次登录 → 下一次登录） */
  const intervals = computed<ITrafficInterval[]>(() => {
    const list: ITrafficInterval[] = []
    for (let i = 1; i < snapshots.value.length; i++) {
      const from = snapshots.value[i - 1]
      const to = snapshots.value[i]
      const up = to.up - from.up
      const down = to.down - from.down
      list.push({
        day: from.day,
        from: from.t,
        to: to.t,
        logins: from.logins,
        ms: Math.max(0, to.t - from.t),
        up: Math.max(0, up),
        down: Math.max(0, down),
        active: Math.max(0, to.active - from.active),
        restarts: Math.max(0, to.runs - from.runs),
        broken: up < 0 || down < 0 || Boolean(to.reset)
      })
    }
    return list
  })

  /** 最近一条已完成区间：上次记录日 → 本次登录 */
  const lastInterval = computed(() => intervals.value[intervals.value.length - 1] ?? null)

  /** 历史区间，按时间倒序，供列表展示 */
  const historyIntervals = computed(() => [...intervals.value].reverse())

  /** 今天以来（距今天首次登录快照的增量），随轮询实时变化 */
  const currentSession = computed(() => {
    const base = snapshots.value[snapshots.value.length - 1] ?? null
    const now = live.value
    if (!base || !now) {
      return null
    }
    const up = now.up - base.up
    const down = now.down - base.down
    return {
      from: base.t,
      to: now.t,
      ms: Math.max(0, now.t - base.t),
      up: Math.max(0, up),
      down: Math.max(0, down),
      active: Math.max(0, now.active - base.active),
      broken: up < 0 || down < 0
    }
  })

  /** 记录期总览：汇总全部有效区间与当前时段，用于「平均每天」（自动跳过计数重置导致的损坏区间） */
  const overall = computed(() => {
    const first = snapshots.value[0] ?? null
    if (!first) {
      return null
    }
    if (!live.value && intervals.value.length === 0) {
      return null
    }
    let up = 0
    let down = 0
    let ms = 0
    let active = 0
    for (const item of intervals.value) {
      if (item.broken) {
        continue
      }
      up += item.up
      down += item.down
      ms += item.ms
      active += item.active
    }
    const cur = currentSession.value
    if (cur && !cur.broken) {
      up += cur.up
      down += cur.down
      ms += cur.ms
      active += cur.active
    }
    const days = ms / DAY_MS
    return {
      since: first.t,
      ms,
      days,
      up,
      down,
      total: up + down,
      active,
      perDay: {
        up: days > 0 ? up / days : 0,
        down: days > 0 ? down / days : 0,
        total: days > 0 ? (up + down) / days : 0
      },
      /** 记录满一天后再展示日均，与「记录时间不足一天，暂不计算日均」文案保持一致 */
      enough: days >= 1
    }
  })

  watch(storageKey, () => {
    loadedKey.value = ''
    load()
  })

  // 初始化时同步读一次本地数据（此时 settingStore.serverHost 已从 localStorage 就绪）
  load()

  return {
    snapshots,
    live,
    intervals,
    historyIntervals,
    lastInterval,
    currentSession,
    overall,
    clockSkew,
    record,
    sample,
    load
  }
})
