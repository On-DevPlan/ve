# github-show

GitHub 项目展示数据库 —— Notion/Feishu 式表格,给面试官看项目介绍与开发启发(减少用人成本)。

## 功能(v1.5.0)

- **双视图**:编辑视图(维护数据)/ 展示视图(给面试官看),顶栏一键切换,记忆上次选择
- **数据库表格**:第一列 GitHub 链接,后续列:项目名 / 亮点 / 启发 / 产出(可选文本列)+ 自定义列,全部内联可编辑
- **产出为可选文本列**:可写解释文字,含 http 自动渲染为可点击链接,可修改、可清空(v1.3.0 起由「线上地址」更名,旧数据自动迁移)
- **行排序**:编辑模式操作列提供上移 / 下移,调整项目展示顺序,随保存自动同步
- **列类型**:自定义列支持「文本」(含 http 自动渲染链接)、「多选」(chip 标签,回车/逗号添加)与「数字」(数值输入,展示页右对齐)
- **按数字排序**:展示页列头点击任意列排序;数字列按数值大小排序,用于快速控制展示顺序(如填"优先级"列)
- **展示页显示控制**:列设置弹窗可切换自定义列在展示页显示 / 隐藏(编辑页始终显示全部列),PDF 导出与展示页一致
- **列扩展 CRUD**:列设置弹窗可新增自定义列(选类型)、重命名、删除(列数据一并删除)
- **链接可点击跳转**:合法 http(s) 链接(GitHub / 产出 / 文本列内 URL)渲染为可点击链接,新标签页打开
- **展示视图**:统计卡(项目总数 / 已填亮点 / 已填启发 / 内容完整度)+ ECharts 图表(项目介绍充实度柱状图、亮点填写率环形图)+ 只读表格(列头可排序,多选列渲染为标签)
- **导出 PDF**:展示视图一键**下载 .pdf 文件**(html2canvas + jsPDF 分页,中文/图表所见即所得;异常自动降级浏览器打印)
- **链接自动解析**:粘贴 `https://github.com/owner/repo` 自动填充项目名,可手动覆盖
- **TOML 批量导入**(2026-09 起):编辑视图顶栏「导入」按钮,粘贴 / 上传 TOML 一次性导入多行项目;支持 gh CLI 提示词一键复制(详见下文)
- **搜索**:跨链接 / 项目名 / 亮点 / 启发 / 产出 / 自定义列过滤
- **多端同步**(v1.5.0):整份文档 JSON blob 存单个 KV key(`github-show`);保存时先读云端、按行/列 `updatedAt` 合并、再写回,显著降低两台设备互相覆盖的概率(非强一致,见「多端合并规则」的已知边界)
- **删除墓碑**:删除行/列会写入 `tombstones`,离线设备重新上线时不会把已删内容合并回来(墓碑保留 30 天)
- **自动拉取**:窗口重新可见 / 获得焦点 / 每 20s 轮询 / 同源标签页 BroadcastChannel 通知;顶栏「已同步 HH:MM」旁可手动立即同步;保存失败会保留「同步失败 · 点击重试」入口,不会被轮询改写成假的「保存中」
- **游客接管**:未登录时数据保存在本机 localStorage,登录后与云端文档合并上传,成功后清掉本地游客副本
- **手机布局**(v1.5.0):≤720px 时编辑表格与展示表格都变成「每条项目一张卡」,标签/值两列排布,横向滚动消失;展示页保留一条紧凑排序栏(列头在手机上隐藏)
- **无障碍弹窗**(v1.5.0):焦点圈定、Esc 关闭、关闭后焦点归还;分享弹层用 floating-ui 自动翻转避让视口
- **公开分享 URL**(2026-09 起):URL 带 `?groupId=N[&key=...]` 时进入只读分享模式,任何人(匿名)都能看别人公开的 github-show,详情见下文
- **删除两步确认**:垃圾桶图标 → `?` → 再次点击删除,避免误删

## 公开分享 URL(v1.3.0+)

把"我的 github-show"分享给面试官或同行:**只需在组件 URL 后面带一个 `groupId` 参数**,
组件自动从后端公开读接口拉取那个工作空间的 KV,只读展示。

```
# 默认 key(github-show)
https://<host>/components/github-show?groupId=42

# 自定义 key(给将来其他 KV 留口子)
https://<host>/components/github-show?groupId=42&key=my-cover
```

### 工作机制

1. **进入条件**:URL 含 `groupId=正整数`。`key` 可选,默认 `github-show`。
2. **数据源**:走 `GET /api/v1/kv/public/:key?groupId=` 无鉴权接口,
   仅放行 `visibility='public'` 且未过期的 KV。其他状态(key 不存在 / visibility=private / 过期)
   统一返 404,UI 显示「公开分享加载失败」并提示原因。
3. **只读模式**:任何编辑按钮(添加项目 / 编辑 / 删除 / 列设置)被隐藏;顶栏强制 `展示` 视图;
   `mutate()` 在 hook 内部拦截成 no-op(双保险,即使误调也不会写)。
4. **顶部 banner**:提示「公开分享模式」+ 当前在读的 groupId / key;「复制分享链接」一键复制
   当前 URL 给别人;「我也要分享 →」跳到不带 query 的同组件页 = 编辑自己的 github-show。

### 分享者操作步骤

**方法 A:组件内一键分享**(推荐,2026-09 起)

1. 登录后,在自己编辑的 github-show 顶栏点击 **「设为公开分享」** 按钮
2. 弹层里点 **「设为公开」** → 后端 `POST /kv/:key/visibility` 写审计 `set_public`
3. 弹层下方自动展示分享链接(完整 URL,带 `?groupId=<你的 groupId>`),点 **「复制」** 即拿到
4. 链接可发给任何人 / 邮件 / 简历 — 对方无需登录即可浏览
5. 想收回分享?再点弹层里 **「改为私有」** → 写审计 `set_private`,原链接立即 404

**方法 B:经 KV UI 设置可见性**(通用流程)

1. 在「用户空间 → KV 库存」编辑 `github-show`,在「可见性」单选里选 **公开** → 保存
2. 从浏览器地址栏复制当前 `?groupId=<我的 groupId>` 的 URL(因为组件默认走默认组)
3. 发给面试官 / 同行 / 邮件 / 简历 → 对方无需登录即可浏览

两种方法底层调同一个端点,效果一致。**方法 A 更直观**(组件内即看即用,无需跳转),**方法 B 通用**(任何 KV 都适用)。

### 关键约束

- `groupId` 是数字(后端 `users.user_groups.id`),**不能跨用户**:你分享出去的是
  你所在工作空间里的 KV;别人可以浏览,但**没有写权限**(公开读接口无 Set/Delete/List)
- 关闭公开 = 在 KV UI 切回 `私有`,原 URL 立即 404(下次访问就看不到)
- TTL 设了就会过期;过期后原 URL 也 404

## TOML 批量导入(2026-09 起)

编辑视图顶栏 **「导入」** 按钮(空库时空态区也有「导入 TOML」入口)打开导入弹窗:
粘贴 TOML 文本或选择 `.toml` 文件(上限 1MB),实时解析预览后一键批量写入。

### 文件格式

只认 `[[projects]]` 表数组(必须复数),UTF-8 编码:

```toml
[[projects]]
repo_url = "https://github.com/vuejs/core"   # 必填;缺失整条跳过
name = "vuejs/core"                          # 可选;省略时自动从链接解析 owner/repo
highlights = ""                              # 可选;亮点(建议留空,导入后自填)
insights = ""                                # 可选;启发(建议留空,导入后自填)
output = ""                                  # 可选;产出 / 线上地址
is_fork = false                              # 可选布尔;仅作预览提示,不写入数据
pushed_at = "2026-03-15T10:00:00Z"           # 可选;解析时忽略
visibility = "公开"                          # 任意其它 key = 自定义文本列(列名 = key)
```

导入行为:

- **增量合并**:与现有行按归一化链接去重,已存在的跳过并在结果里计数
- **自动建列**:TOML 里的未知 key(如 `visibility`)若与现有自定义列同名则直接填值,
  否则自动新建文本列;解析预览会提示「新建 K 列: 列名列表」
- **解析警告**不阻断导入:文件内重复链接保留首条、`is_fork` 值非布尔忽略、
  无法解析的行 / 缺 `repo_url` 的项目进错误明细(展示前 10 条)

### gh CLI 提示词(快速导入仓库)

弹窗中部是 **gh 提示词区**:四个选项(时间窗 3/6/12/24/36 个月、仓库范围 仅个人/个人+组织、
fork 排除/包含、可见性 全部/仅公开)+ **「复制 gh 提示词」** 按钮。

工作流:

1. 按需调整选项,点「复制 gh 提示词」
2. 把提示词发给本机任意 AI agent(Claude Code 等),agent 会:
   - `gh auth status` 确认登录(未登录提示 `gh auth login`)
   - `gh api user --jq .login` 取用户名 → `gh repo list` 按 cutoff 过滤 `pushedAt`
     (组织范围时额外遍历 `gh api user/orgs`)
   - 输出本组件可导入的 TOML(亮点 / 启发留空占位,visibility 转成中文「公开/私有」列)
3. 把 agent 输出的 TOML 粘贴回弹窗上方 → 预览 → 确认导入 → 表格中自填亮点 / 启发

弹窗底部折叠区提供完整 **TOML 格式说明** 与 **「复制格式提示词」** 按钮(发给 AI 生成合规
TOML,适合手工整理仓库清单的场景)。

公开分享模式(URL 带 `?groupId=`)下导入按钮与弹窗整体隐藏,`importProjects` 内部再兜底
返回只读错误(双保险)。

## 数据模型(v1.5.0)

```ts
interface GithubShowColumn {
  id: string;
  title: string;
  type: 'text' | 'multi-select' | 'number'; // 列类型;multi-select 值存 JSON 数组字符串
  createdAt: number;
  updatedAt: number;       // v1.5.0:列级 LWW 合并依据
  hiddenInDisplay: boolean; // 是否在展示页隐藏(编辑页始终显示);默认 false
}

interface GithubShowRow {
  id: string;
  repoUrl: string;         // GitHub 仓库链接(第一列)
  name: string;            // 项目名(自动解析,可改)
  highlights: string;      // 亮点
  insights: string;        // 启发(开发者自填)
  output: string;          // 可选文本列:产出 / 成果链接或说明,含 http 自动可点
  values: Record<string, string>; // 自定义列值,key = column.id;number 列存数字字符串
  createdAt: number;
  updatedAt: number;
}
```

整份 `GithubShowDoc { meta, columns[], rows[], tombstones }` 序列化为一个 JSON,存 `kvV1` 单 key
(模型二 single-blob,不传 groupId,后端走 caller default_group_id),与 shortcut-library /
color-studio 同范式。旧文档读取时自动迁移:v1.4.0 补列 `updatedAt` 与空 `tombstones`;
v1.3.0 补 `hiddenInDisplay:false`;v1.2.0 的 `demoUrl` 字段更名为 `output`;
v1.1.0 的 link 列收敛为 text;v1.0.0 补 output / values / columns。

### 多端合并规则(v1.5.0)

`mergeDocs(local, remote)` 是纯函数(`api/components/github-show/merge.ts`):

1. 行 / 列按 id 求并集;同一 id 取 `updatedAt` 较新的一份(同毫秒保留本机,避免编辑时内容回跳)
2. 删除用墓碑表达:墓碑时间 ≥ 对端该条目的 `updatedAt` 时丢弃对端旧数据
3. 顺序以 `meta.updatedAt` 较新的文档为基准,另一份独有的行追加在后
4. 已删除列的单元格值会被一并清理;墓碑 30 天后裁剪
5. 已知边界:
   - 同一行在两台设备上「同时改不同字段」时以较新的整行为准(没有 base 版本可做字段级三路合并)
   - `updatedAt` 来自各自设备的客户端时钟,时钟明显漂移时 LWW 可能选错
   - 保存是读-合并-写,不是服务端原子 CAS;两台设备在同一往返窗口内保存仍可能有一方被覆盖,下一次轮询通常会收敛
   - 墓碑保留 30 天,超过 30 天仍离线的设备重新上线时,其旧数据可能让删除复活
   - 未登录游客的数据在登录时并入**当前登录账号**;同一浏览器随后换账号登录会带走这份游客数据

行顺序即 `rows` 数组序,编辑模式上移 / 下移后随保存同步;展示页可按数字列排序快速调整浏览顺序。

## 外部依赖(v1.5.0 新增)

| 依赖 | 用途 | 为什么选它 |
| --- | --- | --- |
| `lucide-react` | 排序 / 删除 / 添加 / 同步图标 | 纯 SVG 组件,无 portal、无全局样式,ShadowRoot 内可直接用;按需 tree-shake |
| `@floating-ui/dom` | 分享弹层定位 | `flip` + `shift` 让 360px 弹层在窄屏/右边缘自动翻转平移,替代手写 absolute 定位 |

没有引入 portal 型 UI 组件库(Radix / Headless UI 等):组件运行在 ShadowRoot 内,
默认 portal 会挂到 `document.body`,样式(adopted 到影子根)与事件边界都会失效,
需要额外的 container/focus 适配,收益不抵复杂度。弹窗的焦点圈定 / Esc / 焦点归还
用组件内轻量 hook `useDialogA11y` 实现。

## 目录

```
index.tsx                  # 入口(双视图切换 + 组合)
component.config.ts        # 组件元数据
index.css                  # sl-gh- 前缀样式
src/
  hooks/useGithubShow.ts   # 数据层:JWT 选 store + 多端合并 / 轮询 / 游客接管 + 行列 CRUD
  hooks/useECharts.ts      # ECharts 生命周期(按需注册 + resize + dispose)
  hooks/useAuth.ts         # re-export host 登录态
  hooks/useLoginModal.ts   # re-export host 登录弹窗
  storage/LocalStore.ts    # 游客 localStorage 存储
  storage/PublicStore.ts   # 公开分享模式只读 store(走 /kv/public/:key?groupId=)
  utils/shareLink.ts       # URL 解析(readPublicParamsFromUrl) + 构建(buildShareUrl)
  utils/repo.ts            # GitHub 链接解析 + http 链接/文本拆分纯函数
  utils/tags.ts            # 多选值序列化 / 解析纯函数
  engine/stats.ts          # 展示统计纯函数(指标 + 图表数据)
  hooks/useDialogA11y.ts   # 弹窗焦点圈定 / Esc / 焦点归还
  engine/import-parser.ts  # TOML 导入解析器(零依赖,[[projects]] 子集)
  engine/import-prompts.ts # 格式说明提示词 + gh CLI 盘点提示词生成
  engine/printDoc.ts       # PDF 导出内容生成(纯函数,可单测)
  engine/exportPdf.ts      # PDF 直接下载(html2canvas + jsPDF 分页)
  engine/print.ts          # iframe 打印(降级路径)
  components/GithubShowTable.tsx    # 编辑视图表格
  components/DisplayView.tsx        # 展示视图(统计 + 图表 + 只读表格 + 导出)
  components/ImportModal.tsx        # TOML 批量导入弹窗(粘贴/文件 + gh 提示词一键复制)
  components/ColumnSettingsModal.tsx # 列扩展弹窗(类型选择 + CRUD + 展示页显示开关)
  components/LinkCell.tsx           # 可点击跳转的链接单元格
  components/MultiSelectCell.tsx    # 多选列 chip 编辑器
  components/NumberCell.tsx         # 数字列输入单元格
  components/SyncPill.tsx           # 同步状态条
  components/PublicShareBanner.tsx  # 公开分享模式顶部 banner
```
