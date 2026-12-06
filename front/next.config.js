/**
 * Next.js configuration.
 *
 * Adds a security-header baseline. Before this change the app shipped no
 * `headers()` at all: no CSP, no `frame-ancestors`, no `nosniff`, no
 * `Referrer-Policy`, so it was clickjackable and any XSS had nothing in the way.
 * That mattered because the bearer token lives in localStorage and the browser
 * talks to the gateway directly.
 *
 * CSP note — read before "fixing" this:
 *   `script-src` includes 'unsafe-inline' because app/layout.tsx injects two
 *   inline bootstrap scripts (theme init before first paint, and service-worker
 *   registration) via dangerouslySetInnerHTML, and the App Router also emits
 *   inline data needed for hydration. Removing 'unsafe-inline' therefore means
 *   routing every request through middleware.ts to mint a per-request nonce and
 *   forcing the route to be dynamic, trading away static rendering for this
 *   app's single entry route. That is a deliberate follow-up, not an oversight:
 *   everything else below is enforced today (no third-party script origins, no
 *   object-src, base-uri locked to self, frame-ancestors none, restricted
 *   connect/frame/img origins). connect-src is broader in development only, so
 *   HMR and the local API keep working.
 *
 *   2026-09-19 事故记录：地图瓦片域名当初只加进了 `img-src`，而 MapLibre 是用
 *   fetch 取栅格瓦片的 → CSP 在发请求之前就拦掉，表现为"地图全白 + 网络面板零请求 +
 *   控制台一堆 Refused to connect"。**改动这里的白名单时，栅格瓦片域名必须同时留在
 *   `connect-src`**；`app/lib/csp.test.ts` 会把这条契约钉住。
 */

const isDev = process.env.NODE_ENV !== 'production';

// 是否为"没有 TLS 的部署"（公网 IP + http:80）。只影响 CSP 的
// upgrade-insecure-requests，见下方 contentSecurityPolicy。
const allowInsecureHttp = process.env.NEXT_PUBLIC_ALLOW_INSECURE_HTTP === '1';

// 网关来源（CSP 用）。必须定义在 IMG_HOSTS 之前：早先这里犯过 const 的 TDZ 坑
// （白名单在其下方定义，引用到就"整个 next.config 加载即抛错"→ 单测/build/E2E 全红）。
// 远程部署时 CSP 必须放行**真实的**网关来源，否则现象与 2026-09-19 瓦片事故一样：
// 网络面板一条请求都没有、控制台刷 "Refused to connect ... connect-src"。
// 推导逻辑在 lib/cspTargets.js（纯函数 + 单测），这里只读取与展开。
const API_TARGETS = (() => {
  const { gatewayTargets } = require('./lib/cspTargets.js');
  return gatewayTargets(
    process.env.NEXT_PUBLIC_API_BASE,
    process.env.NEXT_PUBLIC_GATEWAY_PORT,
    process.env.NEXT_PUBLIC_PAGE_SCHEME || 'http',
  );
})();
const API_CONNECT_TARGETS = API_TARGETS.connect;
const API_IMG_TARGETS = API_TARGETS.img;

// Map/raster tile hosts. **必须同时出现在 `connect-src` 和 `img-src` 里**：
// MapLibre GL 是用 fetch/XHR 取栅格瓦片的（不是 <img>），所以它受 `connect-src` 管 ——
// 只写进 `img-src` 的话，浏览器会在网络层之前就把请求拦掉：DevTools 网络面板里一条都看不到、
// 控制台刷 "Refused to connect ... violates ... connect-src"，MapLibre 只会报
// `AJAXError: Failed to fetch (0)`。2026-09-19 用户实测：直接在地址栏打开同一个瓦片 URL 能显示，
// 但页面里一个瓦片请求都不发 —— 就是这个原因（不是网络问题，也不是备用底图选错）。
const TILE_HOSTS = [
  'https://*.is.autonavi.com',
  'https://tile.openstreetmap.org',
  'https://*.tile.openstreetmap.org',
  'https://server.arcgisonline.com',
];

const IMG_HOSTS = [
  ...TILE_HOSTS,
  // 高德静态地图（节点配图兜底，走 <img>）
  'https://restapi.amap.com',
  // 👑 高德 POI 的**实景图**挂在 CDN `aos-comment.amap.com` 上（2026-09-19 实测：
  // 博斯腾湖/民俗文化博物馆的官方实景图都来自这个域名）。少一个域名就等于照片全被 CSP 拦掉 —— 见 F24。
  'https://*.amap.com',
  // 👑 用户实拍（P3）：图片由 gateway 提供，**跨源**（前端 3000 / 网关 8080）。
  // 跨源取图同样受 img-src 管，漏了就是"图全被拦、只剩占位"——这个坑已经踩过两次。
  // 网关来源来自 API_IMG_TARGETS（定义在本文件**上方**，避开了早先那个 const TDZ 坑）。
  ...API_IMG_TARGETS,
  'https://unpkg.com',
  'https://cdn.jsdelivr.net',
];

// The in-app "real photo" viewer embeds third-party search pages in a sandboxed
// iframe built from user/POI text.
const FRAME_HOSTS = [
  'https://image.baidu.com',
  'https://www.google.com',
  'https://www.bing.com',
];

// FCM Web Push 必需的连接目标（B 方案）：
//  - fcmregistrations / firebaseinstallations：`getToken()` 注册设备拿 token 走这两处；
//  - gstatic：firebase-messaging-sw.js 用 importScripts 拉 compat SDK。
// 少一个的表现就是"授权成功却永远拿不到 token / 收不到推送"——与瓦片那次同一类坑，所以写进契约测试。
const PUSH_HOSTS = [
  'https://fcmregistrations.googleapis.com',
  'https://firebaseinstallations.googleapis.com',
  'https://www.gstatic.com',
];

function contentSecurityPolicy() {
  const scriptSrc = isDev
    ? "'self' 'unsafe-inline' 'unsafe-eval' blob:"
    : "'self' 'unsafe-inline' blob:";
  const connectSrc = ["'self'", ...API_CONNECT_TARGETS, ...TILE_HOSTS, ...PUSH_HOSTS];
  if (isDev) {
    connectSrc.push('ws://localhost:3001', 'ws://127.0.0.1:3001');
  }

  return [
    "default-src 'self'",
    'script-src ' + scriptSrc,
    // React and Tailwind both emit inline style attributes; Next injects
    // critical CSS inline as well.
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    'img-src \'self\' data: blob: ' + IMG_HOSTS.join(' '),
    "font-src 'self' data: https://fonts.gstatic.com",
    'connect-src ' + connectSrc.join(' '),
    'frame-src ' + FRAME_HOSTS.join(' '),
    "media-src 'self' data: blob:",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    // No part of this product is meant to be embedded elsewhere. This is the
    // modern replacement for X-Frame-Options, sent alongside it for older
    // browsers.
    "frame-ancestors 'none'",
  ]
    // 纯 HTTP 部署（例如直接以公网 IP:80 对外、没有 TLS）必须关掉这条指令：
    // 它会把页面里所有 http:// 子请求升级成 https://，而这台机器没有 443 证书，
    // 结果是"页面能开、所有接口静默失败"（控制台只见 net::ERR_CONNECTION_REFUSED）。
    // 默认仍然开启，只有部署方显式声明 NEXT_PUBLIC_ALLOW_INSECURE_HTTP=1 时才跳过。
    .concat(isDev || allowInsecureHttp ? [] : ['upgrade-insecure-requests'])
    .join('; ');
}

/** @type {import('next').NextConfig} */
const nextConfig = {
  devIndicators: { position: 'bottom-right' },
  // 部署期细节 1：构建到独立目录。
  // 服务器只有 1.7G 内存，`next build` 直接写 front/.next 会覆盖正在运行的服务读取的
  // 产物，构建期间表现为整站 500/无响应。改由 OMNI_DIST_DIR 指到 .next-build，
  // 构建成功后再由 deploy.sh 整体 mv 切换，构建失败则线上完全不受影响。
  distDir: process.env.OMNI_DIST_DIR || '.next',

  // 部署期细节 2：线上跳过 TypeScript 全量检查。
  // 这台机器跑一次 tsc 要 20 分钟（编译只要 50 秒），期间 CPU/内存被打满。
  // 类型检查改为 deploy.ps1 在**本机**执行作为发布闸门，服务器只做编译。
  // 本地/CI 不设这个环境变量，行为与以前完全一致。
  typescript: {
    ignoreBuildErrors: process.env.OMNI_SKIP_TYPECHECK === '1',
  },

  // 添加 rewrites 配置
  async rewrites() {
    return [
      {
        source: '/amap-traffic',
        destination: 'https://tm.amap.com/trafficengine/mapabc/traffictile',
      },
    ];
  },

  async headers() {
    const securityHeaders = [
      { key: 'Content-Security-Policy', value: contentSecurityPolicy() },
      { key: 'X-Content-Type-Options', value: 'nosniff' },
      { key: 'X-Frame-Options', value: 'DENY' },
      { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      {
        key: 'Permissions-Policy',
        // Geolocation stays available: the trip planner uses device location
        // for "near me" planning. Everything unused is denied.
        value: 'camera=(), microphone=(), payment=(), usb=(), geolocation=(self)',
      },
      { key: 'X-DNS-Prefetch-Control', value: 'off' },
    ];

    return [
      {
        source: '/:path*',
        headers: securityHeaders,
      },
      {
        // Service Worker 必须每次校验，否则客户端会一直跑被缓存的旧副本。
        // ⚠️ 这里必须指向**实际注册的那个** SW：应用现在注册的是
        // /firebase-messaging-sw.js（FCM 的硬性文件名），旧的 /sw.js 已停止使用并删除。
        // 规则指错路径的后果很隐蔽：SW 会缺 Service-Worker-Allowed 与 no-cache，
        // 表现为"改了 SW 但浏览器一直用旧的"。
        source: '/firebase-messaging-sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
    ];
  },
};

// 根治一类"dev server 起不来 / 端口在监听但页面打不开"的问题（2026-09-19 实测）：
// Turbopack 会向外寻找 lockfile 来推断 workspace root；仓库外层（D:\OminRoute_2）一旦存在
// package-lock.json，它就以外层为 root，进而认为 front/app 属于"项目目录之外"，报
//   "We couldn't find the Next.js package (next/package.json) from the project directory: …front\app"
// 于是构建直接失败、dev 起不来（现象是端口在监听但请求超时，极难定位）。
// 显式钉住 root 后，外层 lockfile / node_modules 都不再影响本项目构建。
nextConfig.turbopack = { root: __dirname };

module.exports = nextConfig;
