/**
 * Transmission 部署后，桌面端入口是 index.html，移动端 UA 会被指向 index.mobile.html。
 *
 * 本项目的 router 使用 history 模式，base 为 VITE_BASE_URL（部署到 Transmission 时为
 * /transmission/web）。如果地址栏停在 `.../transmission/web/index.mobile.html`，
 * 去掉 base 后得到 `/index.mobile.html`，匹配不到任何路由，页面会白屏。
 *
 * 因此必须在创建 router 之前把入口文件名去掉。这里做成独立模块，由 main.ts 首个 import 引入，
 * 保证执行顺序早于 router 模块的 createWebHistory（它会记住当时的 location）。
 */
const entryHtmlPattern = /\/index(\.mobile)?\.html$/

if (entryHtmlPattern.test(window.location.pathname)) {
  const normalized = window.location.pathname.replace(entryHtmlPattern, '/')
  window.history.replaceState(null, '', `${normalized}${window.location.search}${window.location.hash}`)
}

export {}
