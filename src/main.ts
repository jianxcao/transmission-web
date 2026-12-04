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

const app = createApp(App)
app.use(VTouch)
app.use(VueVirtualScroller)
app.use(router)
app.use(pinia)
app.use(i18n)

app.mount('#app')
