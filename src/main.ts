import { createApp } from 'vue'
// 必须在 router 之前引入：先去掉入口文件名（index.html / index.mobile.html），
// 否则 createWebHistory 会记住带文件名的 location，移动端进来是白屏。
import './utils/entryUrl'
import 'uno.css'
import './style.css'
import App from './App.vue'
import router from './router'
import pinia from './store'
import VueVirtualScroller from 'vue-virtual-scroller'
import VTouch from '@any-touch/vue3'
import i18n from '@/i18n'
import { registerSW } from 'virtual:pwa-register'

const app = createApp(App)
app.use(VTouch)
app.use(VueVirtualScroller)
app.use(router)
app.use(pinia)
app.use(i18n)

app.mount('#app')

// 新版本就绪后自动接管并重载一次：旧 Service Worker 会把 index.html 缓存住，
// 只替换服务器文件的话页面会一直跑旧版本。首次安装（此前没有 controller）不重载。
if ('serviceWorker' in navigator) {
  let refreshing = false
  const hadController = Boolean(navigator.serviceWorker.controller)
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!hadController || refreshing) {
      return
    }
    refreshing = true
    location.reload()
  })

  let updateSW: (force?: boolean) => Promise<void> = async () => {}
  updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      void updateSW(true)
    },
    onRegisteredSW(_url, registration) {
      if (!registration) {
        return
      }
      // 页面长时间开着时也定期检查，避免一直停留在旧版本
      setInterval(() => void registration.update(), 60 * 60 * 1000)
    }
  })
}
