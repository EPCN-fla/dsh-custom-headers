# DSH Custom Headers

中文 | [English](README.en.md)

适用于 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）的插件：为每个模型单独附加自定义 HTTP 请求头。

实际部署中，模型请求往往不直达提供方，而是经过企业网关、自研代理或 OpenAI 兼容端点——这些中间层常要求额外的请求头（租户标识、计费标签、自定义鉴权拼写等），且不同模型的要求可能不同。本插件把这件事做成一个**按模型、可随时修改的设置项**：

1. 定义任意多个命名的**请求头配置**（header profile），每个配置是一组 `名称 / 值` 键值对——在「插件」页的本包详情页中编辑；
2. 在「设置 → 模型」的模型目录中，为某个模型从下拉框里选择一个配置；
3. 此后每次调用该模型，插件都会在 pi-ai 适配器派发前把所选配置解析成请求头并附加到请求上——读取的是实时设置，改配置或换选择，下一次请求即生效，无需重启。

插件由两半组成：host 半端负责 `custom-headers` 配置（写入校验、持久化）和 LLM 派发注入；Web 客户端半端提供插件配置卡片和模型行下拉框。全部数据都保存在 DSH 自身的配置层中（Profile 的 cordis 补丁），不引入任何外部存储；取消选择或删除配置后，下一次调用即恢复原状，不留痕迹。

## 为什么需要

DSH 的提供方资料（provider profile）本身支持 `headers`，但它作用于**整个提供方路由**，无法区分同一路由下的不同模型。而「按模型附加请求头」在真实部署里很常见：

- **企业网关 / 自研代理**：网关按 `X-Tenant`、`X-Billable` 之类的头做租户识别与计费分摊；不同模型可能归属不同租户或成本中心，需要不同的头。
- **OpenAI 兼容端点的非标准要求**：不少兼容端点（自建 vLLM / one-api / 各类中转）要求额外的标识头，或自定义拼写的鉴权头，否则拒绝服务。
- **灰度与流量调度**：给特定模型的请求打标记头，让上游代理把这部分流量导向灰度部署或备用集群。
- **排障与观测**：附加追踪 / 调试标识头，把某个模型的调用从网关日志里单独筛出来。

这些头若写进提供方资料，会无差别地附加到该路由下的所有模型；若写进自定义适配器代码，则无法随设置调整。本插件正是在这两者之间补上了「按模型粒度、运行时可视化配置」这一层。

## 特性

- **命名的请求头配置**：每个配置包含一个 ID 和任意多组 `header-name` / `value` 键值对；ID 不允许重复（大小写不敏感，`Gateway` 与 `gateway` 视为同一个）。
- **配置持久化**：所有配置保存在 `custom-headers` 配置名下（Profile 的 cordis 补丁中本插件行的 `config` 下），重启后保留；写入时由 Host 端校验，非法数据（重复 ID、非法请求头名/值）会被拒绝并原样反馈。
- **按模型选用**：在「设置 → 模型 → 目标提供方（点击「编辑」展开卡片）→ 模型 → 具体模型行的「模型选项」」折叠区内，展开行下方会显示「请求头」下拉框（`默认` + 全部配置 ID）；选择结果写入该模型在 `llm-pi-ai` 设置中的 `headersProfile` 字段，随设置文档持久化。
- **调用时自动生效**：调用被选中模型时，插件在 pi-ai 适配器派发前把该配置解析为请求头并附加到请求上；取消选择（`默认`）或删除配置后，下一次调用即恢复原状。

## 安装

插件版本与 DSH 版本对应关系矩阵如下：

| 插件版本 | 最低适配的 DSH 版本 | 最高适配的 DSH 版本 |
| --- | --- | --- |
| 0.7.0 | 0.4.0-rc.1 | 0.4.0-rc.1 |
| 0.6.3 | 0.3.0-rc.1 | 0.3.0-rc.5 |
| 0.6.2 | 0.3.0-rc.1 | 0.3.0-rc.4 |
| 0.6.1 | 0.3.0-rc.1 | 0.3.0-rc.2 |
| 0.6.0 | 0.3.0-rc.1 | 0.3.0-rc.1 |
| 0.5.2 | 0.2.2-rc.2 | 0.2.2-rc.5 |
| 0.5.1 | 0.2.2-rc.2 | 0.2.2-rc.3 |
| 0.5.0 | 0.2.2-rc.2 | 0.2.2-rc.2 |
| 0.4.4 | 0.1.5-rc.2 | 0.2.2-rc.1 |
| 0.4.3 | 0.1.5-rc.2 | 0.2.1-rc.5 |
| 0.4.2 | 0.1.5-rc.2 | 0.2.1-rc.4 |
| 0.4.1 | 0.1.5-rc.2 | 0.2.1-rc.3 |
| 0.4.0 | 0.1.5-rc.2 | 0.2.1-rc.3 |
| 0.3.0 | 0.1.5-rc.2 | 0.2.0-rc.2 |
| 0.2.0 | 0.1.5-rc.2 | 0.1.7-rc.1 |
| 0.1.0 | 0.1.5-rc.2 | 0.1.5-rc.3 |

**0.7.0 仅支持 DSH `0.4.0-rc.1`，要求 Node.js `^24.22.3 || >=26.13.1`。使用 DSH `0.3.0-rc.1` 至 `0.3.0-rc.5` 的用户请保留插件 `0.6.3`。**

三种方式都通过 DSH CLI 把插件加入指定的 Profile（这里以 `web` 为例，按需替换）。本包自带 `cordis.patch.yml`，组合器会自动挂载 host 半端，并由宿主的客户端模块表（client-modules）在 `/plugins/` 路由下向 Web 客户端提供 `lib/client.js`（启动清单与 HMR 图引用 `/plugins/??dsh-custom-headers/client.js&rev=...` 组合资源）——安装后无需额外的组合配置。

### 从 npm 安装

```sh
dsh plugin --profile web add dsh-custom-headers
```

### 从 GitHub 安装

```sh
dsh plugin --profile web add github:EPCN-fla/dsh-custom-headers
```

通过 git 源安装时，npm 会执行包的 `prepare` 脚本自动完成构建（要求 Node `^24.22.3 || >=26.13.1`）。

### 从 tarball 安装

```sh
git clone https://github.com/EPCN-fla/dsh-custom-headers.git
cd dsh-custom-headers
npm ci --legacy-peer-deps=false  # 严格按锁文件安装，不裁剪 peer 条目
npm run build
npm pack        # 产出 dsh-custom-headers-<version>.tgz
dsh plugin --profile web add ./dsh-custom-headers-<version>.tgz
```

### 本地开发

开发期也可以把 CLI 直接指向工作副本目录；每次改动后重新 `npm run build` 即可生效：

```sh
dsh plugin --profile web add /absolute/path/to/dsh-custom-headers
```

安装后重启 DSH Web。确认加载：`dsh --profile web --dump-config | grep custom-headers`。

## 使用

### 1. 创建请求头配置

打开「插件」页，打开 **dsh-custom-headers** 的详情页（默认停留在 **设置 / Settings** 标签页；若当前在「概述」标签，请先切换到「设置」），**自定义请求头** 配置卡片位于设置面板顶部的本包配置区（行列表上方）。卡片**默认折叠**，点击标题与说明区域可展开或收起。

展开卡片后：

1. 点击 **添加配置**；每个配置在卡片内独立成段，**默认收起、只显示 ID**，点击 ID 行展开后可编辑。
2. 展开后填写 **ID**（如 `gateway`），点击 **+ 添加请求头** 填写 **请求头名称** 与 **值**；点击行尾 **−** 删除一行，点击 **删除配置** 删除整个配置。
3. 点击 **保存**。校验不通过时（ID 为空、ID 重复、请求头名称/值不合法），保存按钮不可用并显示对应错误；保存成功后卡片及其中各配置自动折叠，保存失败则保持展开并保留草稿。

### 2. 为模型选择配置

打开 **设置 → 模型**，点击目标提供方卡片上的 **编辑** 展开编辑区，在 **模型**（Models）列表中展开某个模型的 **模型选项**（Model options）折叠区——「请求头」下拉框与模型选项一起折叠，展开后独占整行显示在「上下文窗口」「最大输出 token 数」与输入类型/推理等级控件下方：

- **默认**：不附加自定义请求头（初始状态）。
- 选择某个配置 ID：之后调用该模型时自动附加该配置的请求头。

> 尚未保存的提供方/模型行（新建卡片）上的下拉框处于禁用状态；请先保存提供方。

### 3. 生效时机与优先级

- 请求头在**每次调用时**从当前设置解析，修改配置或更换选择后，下一次请求即生效，无需重启。
- 名称冲突时（大小写不敏感）：提供方资料（provider profile）自带的 `headers` **优先于**本插件的模型级请求头；DSH 的归属标识头（`User-Agent`）始终由 Harness 决定，本插件会过滤同名自定义项。
- 凭据认证头（如 `Authorization`、`x-api-key`）由 SDK 按提供方凭据设置；如需自定义认证方式，请在配置中使用自定义名称的头（例如 `X-Api-Key` 的网关拼写），并知晓与凭据头同名时可能被 SDK 覆盖。

## 配置存储格式

`custom-headers` 名下的用户层写在 Profile 的 cordis 补丁中本插件行的 `config` 下：

```yaml
custom-headers:
  profiles:
    - id: gateway
      headers:
        - name: X-Tenant
          value: acme
        - name: X-Trace-Id
          value: "1"
```

模型行上的选择（`llm-pi-ai` 名下，由下拉框写入，无需手工维护）：

```yaml
llm-pi-ai:
  providers:
    acme:
      models:
        - id: my-model
          headersProfile: gateway
```

部署方也可以通过插件的 cordis 行 `config:` 预置组合层配置（作为用户层的 base）：

```yaml
- id: custom-headers
  name: dsh-custom-headers
  config:
    profiles:
      - id: gateway
        headers:
          - name: X-Tenant
            value: acme
```

## 支持范围与已知限制

- 仅对 **pi-ai 适配器**（`llm-pi-ai` 提供方路由，含手工声明的自定义提供方）的调用生效；其他适配器家族（如 `deepseek-official`）不经过该连线路径，选择不会被应用。
- 请求头应用于模型的**实际 LLM 请求**；「从端点获取模型列表」等配置期发现请求沿用提供方资料自身的头，不附加模型级配置。
- 下拉框通过 DOM 锚定注入到官方模型页面每行的「模型选项」折叠区内（官方槽位没有模型行级扩展点）。已按 DSH `0.4.0-rc.1` 的页面结构（折叠区名称经宿主词典解析，区内控件可随宿主能力增减）做了防御式适配：官方页面结构若发生变化，插件会停止注入而不影响页面本身。
- 选择器只写入 `llm-pi-ai` 中显式 `models` 行；完全继承 installed catalog、但没有可写显式模型行的条目会保持禁用，当前不通过 `modelOverrides` 猜测写入目标。
- 同名请求头在一个配置内重复出现时，按大小写不敏感「后者覆盖前者」处理（Fetch `Headers` 语义）。

## 开发

```sh
npm ci --legacy-peer-deps=false  # 严格按锁文件安装并校验宿主 peer；日常安装/构建不要改用 npm install
npm run typecheck  # 类型检查
npm test           # vitest：单元 / DOM 注入 / 组件 / 真实 pi-ai 连线测试
npm run test:scripts # CI 矩阵、失败汇总与发布门禁测试
npm run build      # 产出 lib/index.js（host）、lib/client.js（web）、类型声明
npm run pack:check # 打包并以精确 cohort 严格消费产物与公开类型
```

测试全部位于 `tests/`：

| 文件 | 覆盖 |
|---|---|
| `tests/headers.spec.ts` | 校验、归一化、解析、模型行选择读取等纯逻辑 |
| `tests/host.spec.ts` | DSH 0.4.0-rc.1 设置 seam（volatile 配置）、`llm-pi-ai/request-headers` 瀑布事件、每次请求隔离、优先级与卸载清理 |
| `tests/loader-config.spec.ts` | 真实 Cordis Loader 生命周期：volatile 无重挂载更新、YAML `!!js` 配置校验与卸载清理 |
| `tests/client-remote.spec.ts` | 真实 Cordis 4.3 fiber：`remote:settings` 注入等待、`ctx.remote.settings` 解析、远程事件订阅与卸载清理 |
| `tests/cohort.spec.ts` | 精确 `0.4.0-rc.1` peer/`engines.dsh` 范围（`includePrerelease` 下不放行其它版本）与锁文件 cohort 纯净性 |
| `tests/pi-ai-wire.spec.ts` | 真实 pi-ai openai-completions 连线：瀑布事件写入的请求头到达请求、冲突优先级、认证保持 |
| `tests/ops.spec.ts` | 客户端设置读写（选择冲突重试、整表草稿 CAS、拒绝透传、空行清理） |
| `tests/injector.spec.ts` | 模型行发现、幂等/自愈注入、异步代次、草稿身份、语言锚点 |
| `tests/register.spec.ts` | 配置卡片槽位注册与真实 apply() DOM 生命周期（输入重扫描、dispose 失效） |
| `tests/card.spec.tsx` | 配置卡片：默认折叠、展开、保存后折叠、编辑、校验拦截、保存/放弃、加载竞态、只读 |
| `tests/select.spec.tsx` | 下拉框：选项、写入、已删除配置显示、canonical ID、可见状态、禁用态、中文文案 |

CI 仅在 PR 和 `v*` 标签推送时运行。PR 从 `package.json` 的 `dshCompatibility` 读取每个精确 DSH/Cordis/Schemastery cohort，逐版本选择依赖并在 Node `24.22.3` 上运行静态、单元与打包检查；标签独立执行发布门禁、显式构建和 npm OIDC 发布，不重复运行测试。CI 不上传 artifacts 或创建 GitHub Release。

## 许可证

[MIT](LICENSE)
