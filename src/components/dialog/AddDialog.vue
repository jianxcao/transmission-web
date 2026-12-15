<template>
  <n-modal
    v-model:show="show"
    preset="dialog"
    :title="$t('addDialog.title')"
    :close-on-esc="!loading"
    :mask-closable="!loading"
    :closable="!loading"
    @close="onCancel"
    style="width: 90vw; max-width: 600px; padding: 12px"
  >
    <n-el class="add-dialog-content">
      <n-form :model="form" :label-placement="labelType" :label-width="labelType === 'top' ? undefined : 120">
        <n-form-item :label="$t('addDialog.torrentFile')" required v-if="props.type === 'file'">
          <div class="add-dialog-upload">
            <n-upload
              v-model:file-list="uploadFileList"
              :default-upload="false"
              accept=".torrent"
              multiple
              @change="onFileChange"
            >
              <n-button>{{ $t('addDialog.selectFile') }}</n-button>
            </n-upload>
            <div v-if="selectedTorrentFiles.length" class="add-dialog-upload__summary">
              {{ $t('addDialog.selectedFiles', { count: selectedTorrentFiles.length }) }}
            </div>
          </div>
        </n-form-item>
        <n-form-item :label="$t('addDialog.magnetLink')" v-else>
          <n-input
            v-model:value="magnetLink"
            type="textarea"
            :placeholder="$t('addDialog.magnetPlaceholder')"
            :autosize="{
              minRows: 10
            }"
          />
        </n-form-item>

        <n-form-item :label="$t('addDialog.downloadDir')">
          <n-auto-complete
            v-model:value="form['download-dir']"
            :options="downloadDirOptions"
            :placeholder="$t('addDialog.downloadDirPlaceholder')"
            clearable
            :get-show="() => true"
          />
        </n-form-item>
        <n-form-item :label="$t('addDialog.labels')">
          <n-select
            v-model:value="form.labels"
            :options="labelsOptions"
            :placeholder="$t('addDialog.labelsPlaceholder')"
            multiple
            clearable
            filterable
            tag
          />
        </n-form-item>
        <n-form-item :label="$t('addDialog.startDirectly')">
          <n-switch v-model:value="form.paused" />
        </n-form-item>

        <n-form-item :label="$t('common.priority')">
          <n-select
            v-model:value="form.bandwidthPriority"
            :options="bandwidthPriorityOptions"
            :placeholder="$t('common.priority')"
          />
        </n-form-item>
        <n-form-item :label="$t('addDialog.sequentialDownload')" v-if="rpcVersion >= 18">
          <n-switch v-model:value="form.sequential_download" />
        </n-form-item>
      </n-form>

      <n-el v-if="progress.active" class="add-dialog-progress" role="status" aria-live="polite">
        <div class="add-dialog-progress__head">
          <span>
            {{
              progress.done >= progress.total
                ? $t('addDialog.progressDone', { done: progress.done, total: progress.total })
                : $t('addDialog.progressRunning', { done: progress.done, total: progress.total })
            }}
          </span>
          <span class="add-dialog-progress__percent">{{ progressPercent }}%</span>
        </div>
        <n-progress
          type="line"
          :percentage="progressPercent"
          :height="8"
          :show-indicator="false"
          :status="progressStatus"
        />
        <div class="add-dialog-progress__detail">
          <span>{{ $t('addDialog.progressAdded', { count: progress.added }) }}</span>
          <span v-if="progress.duplicate > 0">
            {{ $t('addDialog.progressDuplicate', { count: progress.duplicate }) }}
          </span>
          <span v-if="progress.failed > 0" class="add-dialog-progress__failed">
            {{ $t('addDialog.progressFailed', { count: progress.failed }) }}
          </span>
        </div>
      </n-el>
    </n-el>
    <template #action>
      <n-button @click="onCancel" :loading="loading">{{ $t('common.cancel') }}</n-button>
      <n-button type="primary" @click="onConfirm" :loading="loading" :disabled="confirmDisabled">{{
        $t('common.add')
      }}</n-button>
    </template>
  </n-modal>
</template>

<script setup lang="ts">
import type { TorrentAddArgs } from '@/api/rpc'
import { trpc } from '@/api/trpc'
import { useSessionStore, useTorrentStore, useSettingStore } from '@/store'
import { sleep } from '@/utils'
import { useIsSmallScreen } from '@/composables/useIsSmallScreen'
import { useDownloadDirOptions } from '@/composables/useDownloadDirOptions'
import type { UploadFileInfo } from 'naive-ui'
import { useMessage } from 'naive-ui'
import { useI18n } from 'vue-i18n'
import { useFileDrop } from '@/composables/useFileDrop'
const isMobile = useIsSmallScreen()
const labelType = computed(() => (isMobile.value ? 'top' : 'left'))
const torrentStore = useTorrentStore()
const sessionStore = useSessionStore()
const settingStore = useSettingStore()
const { t: $t } = useI18n()
const rpcVersion = computed(() => sessionStore.rpcVersion)
const props = defineProps<{
  type: 'file' | 'magnet'
}>()
const show = defineModel<boolean>('show', { required: true })
const message = useMessage()
const loading = ref(false)
const magnetLink = ref('')
const uploadFileList = ref<UploadFileInfo[]>([])
const { consumePendingFiles } = useFileDrop()
const selectedTorrentFiles = ref<
  Array<{
    id: string
    name: string
    metainfo: string
  }>
>([])
const form = reactive<TorrentAddArgs>({
  'download-dir': '',
  labels: [],
  metainfo: '',
  paused: true,
  bandwidthPriority: undefined,
  sequential_download: false
})

const bandwidthPriorityOptions = computed(() => [
  { label: $t('priority.low'), value: -1 },
  { label: $t('priority.normal'), value: 0 },
  { label: $t('priority.high'), value: 1 }
])
const magnetLinks = computed(() =>
  magnetLink.value
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean)
)
const confirmDisabled = computed(() =>
  props.type === 'file' ? selectedTorrentFiles.value.length === 0 : magnetLinks.value.length === 0
)

/**
 * 批量添加进度：逐个提交时记录已完成数量与各结果计数。
 * 只对多个种子生效（单个添加没有等待价值，也不该多出一条进度条）。
 */
const progress = reactive({
  active: false,
  total: 0,
  done: 0,
  added: 0,
  duplicate: 0,
  failed: 0
})

const progressPercent = computed(() => {
  if (progress.total <= 0) {
    return 0
  }
  return Math.min(100, Math.round((progress.done / progress.total) * 100))
})

const progressStatus = computed<'default' | 'success' | 'error'>(() => {
  if (progress.done < progress.total) {
    return 'default'
  }
  return progress.failed > 0 ? 'error' : 'success'
})

function startProgress(total: number) {
  Object.assign(progress, {
    active: total > 1,
    total,
    done: 0,
    added: 0,
    duplicate: 0,
    failed: 0
  })
}

function trackProgress(result: 'added' | 'duplicate' | 'failed') {
  progress.done += 1
  if (result === 'added') {
    progress.added += 1
  } else if (result === 'duplicate') {
    progress.duplicate += 1
  } else {
    progress.failed += 1
  }
}

const { downloadDirOptions } = useDownloadDirOptions()
const labelsOptions = computed(() =>
  torrentStore.labelsOptions
    .filter((item: any) => item.key !== 'all' && item.key !== 'noLabels')
    .map((item: any) => ({
      label: item.label.replace(/（.*?）/, ''),
      value: item.key
    }))
)

async function onFileChange(data: { fileList: UploadFileInfo[] }) {
  const parsedFiles = await Promise.all(
    data.fileList.map(async (uploadFile) => {
      const rawFile = uploadFile.file as File | undefined
      if (!rawFile) {
        return null
      }
      try {
        return {
          id: uploadFile.id,
          name: uploadFile.name,
          metainfo: await readLocalTorrent(rawFile)
        }
      } catch {
        return null
      }
    })
  )
  const validFiles = parsedFiles.filter((item): item is (typeof selectedTorrentFiles.value)[number] => item !== null)
  selectedTorrentFiles.value = validFiles
  const validIds = new Set(validFiles.map((item) => item.id))
  uploadFileList.value = data.fileList.filter((item) => validIds.has(item.id))
  form.metainfo = validFiles[0]?.metainfo ?? ''

  const failedCount = data.fileList.length - validFiles.length
  if (failedCount > 0) {
    message.error(
      failedCount === 1 ? $t('addDialog.readFileFailed') : $t('addDialog.readFileFailedCount', { count: failedCount })
    )
  }
}

async function readLocalTorrent(file: File): Promise<string> {
  return await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => {
      reject(new Error('Error reading file'))
    }
    reader.onloadend = () => {
      const b64 = (reader.result as string).match(/data:[^/]*\/[^;]*;base64,(.*)/)?.[1]
      if (b64 === undefined) {
        reject(new Error('Error reading file'))
        return
      }
      resolve(b64)
    }
    reader.readAsDataURL(file)
  })
}

function onCancel() {
  show.value = false
}

async function addTask(metainfo: string, filename?: string): Promise<'added' | 'duplicate' | 'failed'> {
  try {
    const res = await trpc.torrentAdd({
      'download-dir': form['download-dir']?.trim(),
      filename: filename,
      labels: form.labels,
      metainfo: metainfo,
      paused: !form.paused,
      bandwidthPriority: form.bandwidthPriority,
      sequential_download: form.sequential_download
    })
    console.debug('添加种子', res)

    // 自动追加本地默认 trackers（跳过私有种子 / PT 种子，避免污染私有种子引发警告或封禁）
    const addedTorrent = res.arguments['torrent-added'] || res.arguments['torrent-duplicate']
    if (addedTorrent?.id) {
      const defaultTrackers = settingStore.setting.defaultTrackers || []
      if (defaultTrackers.length > 0) {
        try {
          // 查询新添加种子的私有属性
          const checkRes = await trpc.torrentGet(['id', 'isPrivate'], addedTorrent.id)
          const torrentInfo = checkRes?.arguments?.torrents?.[0]
          const isPrivate = torrentInfo?.isPrivate === true
          if (!isPrivate) {
            await trpc.torrentSet({
              ids: addedTorrent.id,
              trackerAdd: defaultTrackers
            })
            console.debug(`已自动为公网种子 ${addedTorrent.id} 追加默认 trackers`)
          } else {
            console.debug(`种子 ${addedTorrent.id} 为私有/PT 种子，跳过追加默认 trackers`)
          }
        } catch (err) {
          console.error('检查或追加默认 trackers 失败', err)
        }
      }
    }

    if (res.arguments['torrent-duplicate']) {
      return 'duplicate'
    }
    return 'added'
  } catch {
    return 'failed'
  }
}

function showAddMessage(total: number, added: number, duplicate: number, failed: number) {
  if (total === 1) {
    if (added === 1) {
      message.success($t('addDialog.addSuccess'))
      return
    }
    if (duplicate === 1) {
      message.warning($t('addDialog.torrentExists'))
      return
    }
    message.error($t('addDialog.addFailed'))
    return
  }

  if (duplicate === 0 && failed === 0) {
    message.success($t('addDialog.batchAddSuccess', { count: added }))
    return
  }

  message.info(
    $t('addDialog.batchAddResult', {
      success: added,
      duplicate,
      failed
    })
  )
}

async function onConfirm() {
  if (props.type === 'file') {
    if (selectedTorrentFiles.value.length === 0) {
      message.error($t('addDialog.pleaseSelectFiles'))
      return
    }
    if (!form['download-dir']) {
      message.error($t('addDialog.pleaseSelectDir'))
      return
    }
    try {
      loading.value = true
      const total = selectedTorrentFiles.value.length
      const failedFiles: typeof selectedTorrentFiles.value = []
      let added = 0
      let duplicate = 0

      startProgress(total)
      for (const torrentFile of selectedTorrentFiles.value) {
        const result = await addTask(torrentFile.metainfo)
        trackProgress(result)
        if (result === 'added') {
          added += 1
        } else if (result === 'duplicate') {
          duplicate += 1
        } else {
          failedFiles.push(torrentFile)
        }
      }

      if (added > 0) {
        await sleep(1000)
        await torrentStore.fetchTorrents()
      }

      const failed = failedFiles.length
      showAddMessage(total, added, duplicate, failed)

      if (failed === 0) {
        show.value = false
      } else {
        const failedIds = new Set(failedFiles.map((item) => item.id))
        selectedTorrentFiles.value = failedFiles
        uploadFileList.value = uploadFileList.value.filter((item) => failedIds.has(item.id))
        form.metainfo = failedFiles[0]?.metainfo ?? ''
      }
    } catch {
    } finally {
      loading.value = false
    }
  } else {
    if (!magnetLink.value) {
      message.error($t('addDialog.pleaseInputMagnet'))
      return
    }
    try {
      loading.value = true
      const total = magnetLinks.value.length
      const failedMagnets: string[] = []
      let added = 0
      let duplicate = 0

      startProgress(total)
      for (const item of magnetLinks.value) {
        const result = await addTask('', item)
        trackProgress(result)
        if (result === 'added') {
          added += 1
        } else if (result === 'duplicate') {
          duplicate += 1
        } else {
          failedMagnets.push(item)
        }
      }

      if (added > 0) {
        await sleep(1000)
        await torrentStore.fetchTorrents()
      }

      const failed = failedMagnets.length
      showAddMessage(total, added, duplicate, failed)

      if (failed === 0) {
        show.value = false
      } else {
        magnetLink.value = failedMagnets.join('\n')
      }
    } catch (error) {
      console.error(error)
    } finally {
      loading.value = false
    }
  }
}

watch(show, (v) => {
  if (v) {
    const dir = sessionStore.session?.['download-dir']
    Object.assign(form, {
      'download-dir': dir,
      labels: [],
      metainfo: '',
      paused: true,
      bandwidthPriority: undefined,
      sequential_download: false
    })
    magnetLink.value = ''
    uploadFileList.value = []
    selectedTorrentFiles.value = []
    // 清掉上一次批量添加留下的进度，避免重开对话框时残留
    Object.assign(progress, { active: false, total: 0, done: 0, added: 0, duplicate: 0, failed: 0 })

    // 如果是由拖拽唤起，提取待添加的文件并自动解析
    const droppedFiles = consumePendingFiles()
    if (droppedFiles.length > 0) {
      const initialList: UploadFileInfo[] = droppedFiles.map((file, idx) => ({
        id: `drop-${Date.now()}-${idx}`,
        name: file.name,
        status: 'finished',
        file
      }))
      uploadFileList.value = initialList
      void onFileChange({ fileList: initialList })
    }
  }
})
</script>

<style lang="less" scoped>
@import '@/styles/mix.less';
.add-dialog-content {
  max-height: calc(100vh - 200px);
  overflow: auto;
  .scrollbar();
}

.add-dialog-upload {
  width: 100%;

  &__summary {
    margin-top: 8px;
    font-size: 12px;
    color: var(--text-color-3);
  }
}

.add-dialog-progress {
  display: block;
  margin-top: 4px;
  padding-top: 10px;
  border-top: 1px solid var(--border-color);

  &__head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 12px;
    margin-bottom: 6px;
    font-size: 12px;
    color: var(--text-color-2);
  }

  &__percent {
    flex: none;
    color: var(--text-color-3);
    font-variant-numeric: tabular-nums;
  }

  &__detail {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    margin-top: 6px;
    font-size: 12px;
    color: var(--text-color-3);
    font-variant-numeric: tabular-nums;
  }

  &__failed {
    color: var(--error-color, #d03050);
  }
}
</style>
