import { computed } from 'vue'
import type { AutoCompleteOption, AutoCompleteGroupOption } from 'naive-ui'
import { useSettingStore, useTorrentStore } from '@/store'

export type DownloadDirOption = string | AutoCompleteOption | AutoCompleteGroupOption

/**
 * 统一计算下载目录联想选项
 *
 * - 自定义目录字典（customDownloadDirs）始终展示，置于列表顶部
 * - 历史下载目录由开关 enableDownloadDirSuggestions 控制
 * - 同一个目录优先以自定义字典中的标签呈现，避免重复
 * - 两组内部均按目录名排序，避免历史目录按出现先后忽上忽下
 */
export function useDownloadDirOptions() {
  const torrentStore = useTorrentStore()
  const settingStore = useSettingStore()
  // 数字按数值比较（/downloads/2 排在 /downloads/10 前面），忽略大小写
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  // 轮询刷新会重算本 computed，内容没变时复用同一数组引用，
  // 否则下拉列表每次都重建选项，滚动位置容易被拉回去
  let lastSignature = ''
  let lastOptions: DownloadDirOption[] = []

  const downloadDirOptions = computed<DownloadDirOption[]>(() => {
    const customDirs = (settingStore.setting.customDownloadDirs ?? [])
      .map((item) => (typeof item === 'string' ? item.trim() : ''))
      .filter(Boolean)
      .sort((a, b) => collator.compare(a, b))

    const seen = new Set<string>()
    const options: DownloadDirOption[] = []

    customDirs.forEach((dir) => {
      if (seen.has(dir)) {
        return
      }
      seen.add(dir)
      options.push({ label: dir, value: dir })
    })

    if (settingStore.setting.enableDownloadDirSuggestions !== false) {
      const historyDirs = torrentStore.downloadDirOptions
        .filter((item: any) => item.key !== 'all')
        .map((item: any) => {
          const value = item.key as string
          const label = typeof item.label === 'string' ? item.label.replace(/（.*?）/, '') : value
          return { label, value }
        })
        .filter((item) => item.value && !seen.has(item.value))
        .sort((a, b) => collator.compare(a.label, b.label))

      historyDirs.forEach((item) => {
        if (seen.has(item.value)) {
          return
        }
        seen.add(item.value)
        options.push(item)
      })
    }

    const signature = options
      .map((item) => (typeof item === 'string' ? item : `${String(item.label)}\u0000${String(item.value)}`))
      .join('\u0001')
    if (signature === lastSignature && lastOptions.length === options.length) {
      return lastOptions
    }
    lastSignature = signature
    lastOptions = options
    return options
  })

  return {
    downloadDirOptions
  }
}
