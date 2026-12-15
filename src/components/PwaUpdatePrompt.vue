<script setup lang="ts">
import { h } from 'vue'
import { NButton, NSpace, NText, useMessage } from 'naive-ui'
import { useRegisterSW } from 'virtual:pwa-register/vue'
import { useI18n } from '@/composables/useI18n'

const UPDATE_CHECK_INTERVAL = 60 * 60 * 1000
const VISIBILITY_CHECK_COOLDOWN = 60 * 1000

const message = useMessage()
const { t } = useI18n()

let updateMessage: ReturnType<typeof message.create> | null = null
let cleanupUpdateChecks: (() => void) | null = null
let disposed = false
const updating = ref(false)

function setupUpdateChecks(registration: ServiceWorkerRegistration) {
  cleanupUpdateChecks?.()
  let lastCheckAt = Date.now()
  let checking = false

  const checkForUpdate = async (force: boolean) => {
    if (disposed || checking || registration.installing || !navigator.onLine) {
      return
    }
    const now = Date.now()
    if (!force && now - lastCheckAt < VISIBILITY_CHECK_COOLDOWN) {
      return
    }
    checking = true
    lastCheckAt = now
    try {
      await registration.update()
    } catch {
      // 离线或网络抖动时忽略，等待下次时机重试
    } finally {
      checking = false
    }
  }

  const timer = window.setInterval(() => {
    void checkForUpdate(true)
  }, UPDATE_CHECK_INTERVAL)

  const onVisibilityChange = () => {
    if (document.visibilityState === 'visible') {
      void checkForUpdate(false)
    }
  }

  const onOnline = () => {
    void checkForUpdate(false)
  }

  document.addEventListener('visibilitychange', onVisibilityChange)
  window.addEventListener('online', onOnline)

  cleanupUpdateChecks = () => {
    window.clearInterval(timer)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('online', onOnline)
    cleanupUpdateChecks = null
  }
}

const { needRefresh, updateServiceWorker } = useRegisterSW({
  immediate: !import.meta.env.DEV,
  onRegisteredSW(_swScriptUrl, registration) {
    if (import.meta.env.DEV || disposed || !registration) {
      return
    }
    setupUpdateChecks(registration)
  },
  onRegisterError(error) {
    console.error('PWA service worker registration failed', error)
  }
})

onBeforeUnmount(() => {
  disposed = true
  cleanupUpdateChecks?.()
  updateMessage?.destroy()
  updateMessage = null
})

// 开发环境不使用 PWA，但旧版本可能已经注册过 Service Worker；启动时移除它，避免拦截 RPC。
if (import.meta.env.DEV) {
  onMounted(() => {
    void navigator.serviceWorker?.getRegistrations().then((registrations) => {
      registrations.forEach((registration) => {
        void registration.unregister()
      })
    })
  })
}

function closeUpdateMessage() {
  needRefresh.value = false
  updateMessage?.destroy()
  updateMessage = null
}

async function refreshApp() {
  updating.value = true
  if (updateMessage) {
    updateMessage.content = renderUpdateMessage
  }
  try {
    await updateServiceWorker(true)
  } catch (error) {
    console.error('PWA service worker update failed', error)
    updating.value = false
    if (updateMessage) {
      updateMessage.content = renderUpdateMessage
    }
    message.error(t('pwa.updateFailed'))
  }
}

function renderUpdateMessage() {
  return h(
    NSpace,
    {
      vertical: true,
      size: 8
    },
    {
      default: () => [
        h(NText, { strong: true }, { default: () => t('pwa.updateTitle') }),
        h('span', t('pwa.updateDescription')),
        h(
          NSpace,
          { size: 8 },
          {
            default: () => [
              h(
                NButton,
                {
                  size: 'small',
                  type: 'primary',
                  loading: updating.value,
                  onClick: refreshApp
                },
                { default: () => t('pwa.updateNow') }
              ),
              h(
                NButton,
                {
                  size: 'small',
                  quaternary: true,
                  disabled: updating.value,
                  onClick: closeUpdateMessage
                },
                { default: () => t('common.close') }
              )
            ]
          }
        )
      ]
    }
  )
}

function showUpdateMessage() {
  if (updateMessage) {
    updateMessage.content = renderUpdateMessage
    return
  }

  updateMessage = message.create(renderUpdateMessage, {
    type: 'info',
    duration: 0,
    closable: true,
    keepAliveOnHover: true,
    onClose() {
      updateMessage = null
      needRefresh.value = false
    }
  })
}

watch(needRefresh, (value) => {
  if (value) {
    showUpdateMessage()
  }
})
</script>

<template><span v-if="false" /></template>
