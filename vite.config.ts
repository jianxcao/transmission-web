import { defineConfig, loadEnv, type Plugin } from 'vite'
import vue from '@vitejs/plugin-vue'
import Unocss from 'unocss/vite'
import Components from 'unplugin-vue-components/vite'
import { NaiveUiResolver } from 'unplugin-vue-components/resolvers'
import { fileURLToPath, URL } from 'node:url'
import path from 'node:path'
import svgLoader from 'vite-svg-loader'
import AutoImport from 'unplugin-auto-import/vite'
import fs from 'node:fs'
import { VitePWA } from 'vite-plugin-pwa'

/**
 * Transmission 会按 UA 把移动端请求指向 index.mobile.html。
 * 本项目是同一套响应式 SPA，因此构建结束后复制一份入口，避免移动端部署后 404。
 */
function mobileIndexPlugin(): Plugin {
  let outDir = 'dist'
  return {
    name: 'transmission-mobile-index',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      const source = path.resolve(outDir, 'index.html')
      if (!fs.existsSync(source)) {
        return
      }
      fs.copyFileSync(source, path.resolve(outDir, 'index.mobile.html'))
    }
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd())
  const base = env.VITE_BASE_URL || ''
  const manifestBase = base.endsWith('/') ? base || '/' : `${base}/`

  // 读取 package.json 中的版本号
  const packageJson = JSON.parse(fs.readFileSync('./package.json', 'utf8'))

  return {
    base: base,
    define: {
      __APP_VERSION__: JSON.stringify(packageJson.version)
    },
    build: {
      outDir: 'dist',
      rollupOptions: {
        // output: {
        //   manualChunks: {
        //     common: ['vue', 'vue-router', '@vueuse/core', 'pinia'],
        //     ui: ['naive-ui']
        //   }
        // }
        output: {
          advancedChunks: {
            groups: [
              {
                test: /node_modules\/(?:vue|vue-router|@vueuse\/core|pinia)/,
                name: 'common',
                priority: 1
              },
              {
                test: /node_modules\/(?:naive-ui)/,
                name: 'ui',
                priority: 2
              }
            ]
          }
        }
      }
    },
    envPrefix: ['VITE_'],
    resolve: {
      alias: {
        '@': fileURLToPath(new URL('./src', import.meta.url))
      }
    },
    plugins: [
      vue(),
      svgLoader(),
      Unocss(),
      mobileIndexPlugin(),
      AutoImport({
        imports: ['vue', '@vueuse/core', 'vue-router'],
        dts: 'src/auto-imports.d.ts',
        eslintrc: {
          enabled: true
        },
        vueTemplate: true
      }),
      Components({
        resolvers: [NaiveUiResolver()],
        dts: true
      }),
      VitePWA({
        // 由 main.ts 手动注册，以便新版本就绪后立即接管并重载一次。
        // 原来用 prompt 模式却又没有提示 UI，旧 Service Worker 会一直返回缓存里的
        // 旧 index.html，导致替换服务器文件后页面仍跑旧代码（版本号不更新）。
        registerType: 'autoUpdate',
        injectRegister: null,
        includeAssets: ['transmission.svg', 'apple-touch-icon.png', 'pwa-192.png', 'pwa-512.png'],
        manifest: {
          name: 'Transmission Web',
          short_name: 'Transmission',
          description: packageJson.description,
          start_url: manifestBase,
          scope: manifestBase,
          display: 'standalone',
          background_color: '#ffffff',
          theme_color: '#d92323',
          icons: [
            {
              src: `${manifestBase}pwa-192.png`,
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any'
            },
            {
              src: `${manifestBase}pwa-512.png`,
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any maskable'
            },
            {
              src: `${manifestBase}transmission.svg`,
              sizes: '512x512',
              type: 'image/svg+xml',
              purpose: 'any maskable'
            },
            {
              src: `${manifestBase}apple-touch-icon.png`,
              sizes: '180x180',
              type: 'image/png',
              purpose: 'any'
            }
          ]
        },
        devOptions: {
          // 开发服务不注册 Service Worker，避免旧 SW 拦截 RPC 并输出无路由警告。
          enabled: false
        },
        workbox: {
          cleanupOutdatedCaches: true,
          runtimeCaching: [
            {
              urlPattern: ({ url }: { url: URL }) => url.pathname.endsWith('/transmission/rpc'),
              handler: 'NetworkOnly'
            }
          ]
        }
      })
    ],
    server: {
      host: '0.0.0.0',
      port: 5174,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type, Authorization'
      },
      proxy: {
        '/transmission/rpc': {
          target: env.VITE_DOMAIN,
          changeOrigin: true
        }
      }
    }
  }
})
