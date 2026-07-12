# 端口独立子域名预览与自动链接改写方案

## 1. 背景

当前系统对沙箱内自定义前端项目的访问方式是：

- OpenCode 主入口：`https://code-<sandboxShortId>.<baseDomain>`
- 端口预览入口：`https://code-<sandboxShortId>.<baseDomain>/preview/<port>/`

这套方案在教学场景里存在两个明显问题：

1. 学员或模型经常输出 `http://localhost:5174/` 这类容器内地址，浏览器点击后会访问宿主机本地地址，天然不可用。
2. `/preview/<port>/` 属于“子路径代理”方案，与 Vite、Next.js、CRA、Vue CLI 等开发服务器的根路径资源、HMR、WebSocket 机制存在天然兼容问题，容易出现白屏、资源 404、热更新失败。

因此，建议把当前预览机制升级为：

- 端口独立子域名：`https://p<port>-code-<sandboxShortId>.<baseDomain>/`
- 自动链接改写：把 OpenCode 聊天区、命令输出或系统提示中的 `localhost:<port>` 自动变成可访问的外部地址

## 2. 目标

### 2.1 产品目标

- 学员在沙箱里运行 `npm run dev` 后，不需要理解 `/preview/<port>/`。
- 学员点击链接时，直接进入可访问的预览地址。
- 常见前端开发服务器尽量在默认配置下即可打开页面。
- 保留现有 `code-<sandbox>` 主入口，不影响 OpenCode 本身。

### 2.2 技术目标

- 新增“端口独立子域名”路由能力。
- 保留旧 `/preview/<port>/` 作为兼容入口，但不再作为主推荐路径。
- 增加 `localhost` / `127.0.0.1` / `0.0.0.0` 到外部预览地址的自动改写能力。
- 后端与前端都能拿到标准化的预览 URL 生成规则。

## 3. 目标 URL 设计

### 3.1 主入口

- OpenCode 主界面：
  - `https://code-<sandboxShortId>.<baseDomain>/auth?token=...`

### 3.2 新预览入口

- 端口预览：
  - `https://p5174-code-<sandboxShortId>.<baseDomain>/`
  - `https://p3000-code-<sandboxShortId>.<baseDomain>/`

### 3.3 设计理由

- 使用单个子域名标签：`p5174-code-xxxx`
- 避免使用 `5174.code-xxxx.<domain>` 这种双层子域名

原因：

1. 当前 [Caddyfile](/d:/agentserver/Caddyfile:5) 使用的是 `https://*.localhost.direct`，只能稳定匹配一层子域名。
2. `p5174-code-xxxx.localhost.direct` 仍属于单层子域名，现有本地通配证书与路由更容易兼容。
3. 后续如果切到线上域名，也更容易通过现有 wildcard 证书与统一反向代理处理。

## 4. 总体方案

### 4.1 路由层

在 `sandboxproxy` 中增加一种新的 Host 识别规则：

- 旧规则：
  - `code-<sandboxId>.<baseDomain>`
- 新规则：
  - `p<port>-code-<sandboxId>.<baseDomain>`

当命中新的 Host 规则时：

1. 解析出 `port`
2. 解析出 `sandboxId`
3. 走与当前 preview 类似的鉴权、工作区成员校验、状态校验
4. 直接将请求代理到 `http://<sandboxPodIP>:<port>/`
5. 请求路径保持根路径 `/...`

这样前端开发服务器会认为自己部署在根路径，而不是 `/preview/<port>/` 下面。

### 4.2 自动链接改写层

自动改写建议分为两层：

1. 浏览器侧改写
2. 后端辅助生成

#### 4.2.1 浏览器侧改写

在 OpenCode 子域名页面加载的 `index.html` 中注入一小段脚本：

- 监听 DOM 变化
- 找到聊天消息、终端输出、Markdown 渲染中的链接文本
- 识别这些模式：
  - `http://localhost:<port>/...`
  - `https://localhost:<port>/...`
  - `http://127.0.0.1:<port>/...`
  - `http://0.0.0.0:<port>/...`
- 将其改写成：
  - `https://p<port>-code-<sandboxShortId>.<baseDomain>/...`

这是最适合当前系统的切入点，因为 OpenCode 聊天内容不是我们 React 管理后台渲染的，而是 OpenCode 前端本身渲染的。

#### 4.2.2 后端辅助生成

在主后端返回的 sandbox 响应里增加一个预览 URL 模板，例如：

- `preview_base_pattern`
  - `https://p{port}-code-<shortId>.<baseDomain>/`

作用：

1. 你们自有前端页面可以直接消费这个模板
2. 后续如果想在“我的容器”页面里做“打开 3000 / 5173 预览”按钮，也有统一规则
3. 后续如果 OpenCode 端想接这个规则，也能从服务端直接拿

## 5. 对现有代码的具体改造点

## 5.1 `internal/sandboxproxy/server.go`

当前这里负责根据 Host 判断路由到哪个 sandbox。

现状：

- 已支持：
  - `code-<sandboxId>`
  - `claw-<sandboxId>`
  - `claude-<sandboxId>`

需要新增：

1. 端口子域名解析函数，例如：
   - `parsePortPreviewHost(sub string, opcodePrefix string) (sandboxID string, port string, ok bool)`
2. 在中间件里优先判断 `p<port>-code-<sandboxId>` 形式
3. 命中后调用新的处理器，例如：
   - `handlePortPreviewSubdomainProxy(w, r, sandboxID, port)`

建议不要把这部分塞进现有 `handleSubdomainProxy` 的路径判断里，而是作为“新的 Host 路由分支”独立存在，逻辑更清晰。

## 5.2 `internal/sandboxproxy/opencode_proxy.go`

当前文件里已有：

- `handleSubdomainProxy`
- `handlePreviewProxy`
- `parsePreviewPath`

需要做三类改造：

### 5.2.1 新增端口子域名代理处理器

新增一个处理器，例如：

- `handlePortPreviewSubdomainProxy(w, r, sandboxID, port string)`

职责：

1. 校验 subdomain cookie
2. 校验 workspace membership
3. 校验 sandbox 状态为 `running`
4. 若 `sbx.PodIP` 为空则返回 not ready
5. 反向代理到 `http://<podIP>:<port>`
6. 设置必要头，例如：
   - `X-Forwarded-Host`
   - `X-Forwarded-Port`
   - `X-Forwarded-Proto`

这里不需要再设置 `X-Forwarded-Prefix`，因为目标服务已经跑在域名根路径。

### 5.2.2 保留旧 `/preview/<port>/`，但降级为兼容入口

当前 [internal/sandboxproxy/opencode_proxy.go](/d:/agentserver/internal/sandboxproxy/opencode_proxy.go:174) 里的 `handlePreviewProxy` 有两个问题：

1. `proxiedPath` 已解析但未真正用于请求路径改写
2. 子路径方案本身对现代前端 dev server 不友好

建议：

1. 先修正现有 bug：
   - 正确设置 `req.URL.Path = proxiedPath`
   - 同步处理 `RawPath`
2. 在注释与 README 中把它标成“兼容模式”
3. 主文档与 UI 都改为推荐端口独立子域名

### 5.2.3 注入自动链接改写脚本

当前 [internal/sandboxproxy/opencode_proxy.go](/d:/agentserver/internal/sandboxproxy/opencode_proxy.go:383) 已经有 `initOpencodeAssetIndex()`，说明系统已经能在启动时 patch OpenCode 的 `index.html`。

建议复用这条机制：

1. 在 `initOpencodeAssetIndex()` 中追加一段内联脚本
2. 这段脚本在浏览器侧完成 `localhost:<port>` 链接改写
3. 规则由服务端根据当前 Host 动态推导：
   - 当前如果在 `code-<sandbox>.domain`
   - 则将匹配到的 `localhost:5174` 改写为 `p5174-code-<sandbox>.domain`

注意：

- 这段脚本应尽量只作用于 OpenCode 聊天正文和命令输出区域
- 同时要兼容新消息动态插入的场景，建议使用 `MutationObserver`

## 5.3 `internal/server/server.go`

当前 [internal/server/server.go](/d:/agentserver/internal/server/server.go:621) 的 `toSandboxResponse()` 只生成：

- `opencode_url`
- `openclaw_url`
- `claudecode_url`

建议新增：

1. `preview_base_pattern`
   - 例如：`https://p{port}-code-tggit9g8.localhost.direct/`
2. 可选：
   - `preview_url_examples`
   - 例如：
     - `5173 -> https://p5173-code-tggit9g8.localhost.direct/`
     - `3000 -> https://p3000-code-tggit9g8.localhost.direct/`

这样前端如果想显示“打开 3000 端口预览”之类的按钮，就有统一来源。

如果不想污染主 sandbox 响应，也可以新增一个纯工具接口：

- `GET /api/sandboxes/{id}/preview-url?port=5174`

但从开发效率看，先放到 `sandboxResponse` 里更简单。

## 5.4 `internal/sandboxproxy/config.go`

建议新增配置项：

- `PREVIEW_SUBDOMAIN_PREFIX`
  - 默认值可为空，实际仍采用 `p<port>-code-<sandbox>` 格式

更简单的做法是先不单独配置 prefix，直接把规则固化为：

- `p<port>-<opencodePrefix>-<sandbox>`

例如：

- `p5174-code-tggit9g8.localhost.direct`

第一版建议直接写死规则，减少配置复杂度。

## 5.5 `Caddyfile`

本地环境下不一定需要改。

原因：

- 当前 [Caddyfile](/d:/agentserver/Caddyfile:9) 的 `https://*.localhost.direct` 已能匹配：
  - `code-xxxx.localhost.direct`
  - `p5174-code-xxxx.localhost.direct`

因此第一版可继续复用：

- 主站 -> `server`
- 所有单层沙箱子域名 -> `sandboxproxy`

如果后续线上环境采用 Nginx / Caddy / Ingress，也要保证 wildcard 规则覆盖 `p<port>-code-<sandbox>`。

## 5.6 `docker-compose.yml`

第一版不强制改。

但建议补一条环境变量注释，说明：

- `BASE_DOMAIN` 必须支持单层 wildcard 子域名
- 端口预览会使用 `p<port>-code-<sandbox>.<baseDomain>`

## 5.7 `README.md`

需要同步更新的内容：

1. 不再主推荐 `/preview/<port>/`
2. 新的推荐访问方式：
   - `https://p5174-code-xxxx.localhost.direct/`
3. 说明 `http://localhost:5174/` 是容器内地址，不能直接在宿主机浏览器访问
4. 说明系统会自动把常见本地地址转换为可访问预览地址

## 5.8 前端页面

你们自有 React 管理后台不是 OpenCode 聊天内容的渲染端，因此不适合作为“自动链接改写”的主实现位置。

但仍建议在这些位置补强体验：

- [web/src/components/SandboxDetail.tsx](/d:/agentserver/web/src/components/SandboxDetail.tsx:200)
- [web/src/components/AccountHomeCN.tsx](/d:/agentserver/web/src/components/AccountHomeCN.tsx:560)
- [web/src/components/AccountHome.tsx](/d:/agentserver/web/src/components/AccountHome.tsx:540)

建议增加：

1. 一个“端口预览”输入框
2. 或预设常见端口快捷按钮：
   - 3000
   - 5173
   - 5174
   - 8080

点击后直接打开对应：

- `https://p<port>-code-<shortId>.<domain>/`

## 6. 建议的实施顺序

### 第一阶段：打通基础链路

1. 在 `sandboxproxy` 增加 `p<port>-code-<sandbox>` Host 识别
2. 新增端口子域名代理处理器
3. 修掉旧 `/preview/<port>/` 的路径改写 bug
4. 后端 `sandboxResponse` 增加预览 URL 模板

验收标准：

- 在沙箱中运行 `vite --host 0.0.0.0 --port 5174`
- 访问 `https://p5174-code-<sandbox>.localhost.direct/`
- 页面能正常打开，不再强依赖 `/preview/5174/`

### 第二阶段：自动链接改写

1. 在 OpenCode `index.html` 注入浏览器侧链接改写脚本
2. 将聊天内容里的 `localhost:5174` 自动改成新域名
3. 对 `127.0.0.1`、`0.0.0.0` 做同样处理

验收标准：

- 模型输出 `http://localhost:5174/`
- 用户点击后直接进入 `https://p5174-code-<sandbox>.<domain>/`

### 第三阶段：体验收口

1. 管理后台增加“端口预览”快捷入口
2. README 与帮助文档更新
3. 对常见框架做回归测试

验收标准：

- 学员不需要手工拼 URL
- 学员不需要修改 `vite.config.ts` 的 `base`

## 7. 兼容性与边界

### 7.1 仍需保留的前提

沙箱内应用仍应监听：

- `0.0.0.0`

否则即使使用端口独立子域名，`sandboxproxy` 也无法访问容器里的开发服务器。

### 7.2 Cookie 与鉴权

建议保持与 OpenCode 主子域名一致的鉴权方式：

1. 访问 `code-<sandbox>.domain/auth?token=...`
2. 设置该子域名 cookie
3. 对 `p<port>-code-<sandbox>.domain` 也允许使用同样 token 换取该子域名 cookie

这里有两种实现方式：

1. 简单方案
   - 端口子域名也支持 `/auth?token=...`
2. 体验更好的方案
   - 从 OpenCode 主域名注入脚本，点击预览链接前先带 token 跳转一次

第一版推荐简单方案，最容易落地。

### 7.3 Local agent 模式

当前 [internal/sandboxproxy/opencode_proxy.go](/d:/agentserver/internal/sandboxproxy/opencode_proxy.go:175) 对 `sbx.IsLocal` 的 preview 直接返回 unsupported。

如果未来要支持本地 agent 的端口预览，需要单独设计基于 tunnel 的端口转发机制。  
第一版方案建议只覆盖 Docker/K8s 沙箱，不扩到 local agent。

## 8. 风险与注意事项

1. 某些框架即使在根路径下，也可能因为 HMR host 校验而需要额外配置。
2. WebSocket 反代要确保 `httputil.ReverseProxy` 对 upgrade 流量正常透传。
3. 如果未来引入多级域名或多套 base domain，要保证端口子域名生成规则始终与 `sandboxproxy` 路由一致。
4. 自动链接改写不要误伤普通文案中的 `localhost` 文本，建议只处理 URL 形式内容。

## 9. 推荐的开发拆分

### 任务 A：路由与代理

- 修改：
  - [internal/sandboxproxy/server.go](/d:/agentserver/internal/sandboxproxy/server.go:79)
  - [internal/sandboxproxy/opencode_proxy.go](/d:/agentserver/internal/sandboxproxy/opencode_proxy.go:33)

交付物：

- 支持 `p<port>-code-<sandbox>` 子域名
- 支持根路径代理到容器内指定端口

### 任务 B：旧 preview 兼容修复

- 修改：
  - [internal/sandboxproxy/opencode_proxy.go](/d:/agentserver/internal/sandboxproxy/opencode_proxy.go:174)

交付物：

- `/preview/<port>/` 正确改写路径
- 作为兼容入口可继续使用

### 任务 C：后端 URL 生成

- 修改：
  - [internal/server/server.go](/d:/agentserver/internal/server/server.go:621)

交付物：

- sandbox API 返回预览 URL 模板

### 任务 D：OpenCode 页面自动链接改写

- 修改：
  - [internal/sandboxproxy/opencode_proxy.go](/d:/agentserver/internal/sandboxproxy/opencode_proxy.go:383)

交付物：

- 聊天区出现 `localhost:<port>` 时可自动转换为可访问链接

### 任务 E：前端辅助入口

- 修改：
  - [web/src/components/SandboxDetail.tsx](/d:/agentserver/web/src/components/SandboxDetail.tsx:200)
  - [web/src/components/AccountHomeCN.tsx](/d:/agentserver/web/src/components/AccountHomeCN.tsx:560)

交付物：

- 常见端口快捷打开按钮
- 统一的“预览项目”入口

## 10. 最终建议

这项改造的核心原则应当是：

- 不要让每个项目适配平台
- 而要让平台适配常见项目

因此，推荐的长期主路径是：

1. 用端口独立子域名替代子路径 preview
2. 用自动链接改写消灭 `localhost:<port>` 的使用门槛
3. 保留旧 `/preview/<port>/` 仅作为兼容方案

这样更符合教学平台场景，也更接近 Codespaces / Gitpod 一类产品的预览体验。
