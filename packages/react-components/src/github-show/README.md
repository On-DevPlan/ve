# github-show

GitHub 项目展示数据库 —— Notion/Feishu 式表格,给面试官看项目介绍与开发启发(减少用人成本)。

## 功能(v1.8.0)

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
- **多端同步(v1.7.0)**:整份文档 JSON blob 存单个 KV key(`github-show`);保存时先读云端、按行/列 `updatedAt` 合并、再写回,两台设备同时编辑不会整份互相覆盖
- **删除墓碑(v1.7.0)**:删除行/列写入 `tombstones`,离线设备重新上线不会把已删内容合并回来(墓碑保留 30 天)
- **自动拉取(v1.7.0)**:窗口重新可见 / 获得焦点 / 每 20s 轮询 / 同源标签页 BroadcastChannel;顶栏「已同步 HH:MM」旁可手动同步,保存失败保留重试入口
- **游客接管(v1.7.0)**:未登录数据在本机 localStorage,登录后与云端合并上传,成功后清本地游客副本
- **贡献热力图(TOML,v1.8.0)**:复制「gh 提示词」让 AI 在本机调用 gh 采集全部仓库与每日贡献,生成 TOML 粘贴导入;渲染 GitHub 主页同款的 53 周 × 7 天热力图 + 总贡献 / 总 commits,不再在网页里填 token,也不由组件自动抓 GitHub
- **头部主页链接(v1.8.0)**:顶栏可放多个可点击的 GitHub / 个人主页链接(`doc.links`),支持编辑;公开分享页只读展示
- **公开分享 URL**(2026-09 起):URL 带 `?groupId=N[&key=...]` 时进入只读分享模式,任何人(匿名)都能看别人公开的 github-show,详情见下文
- **删除两步确认**:`×` → `?` → 删除,避免误删
- **列宽可拖拽(v1.5.0)**:编辑视图与展示视图的每个表头(亮点/启发自适应列与操作列除外)右侧 6px 透明 hover 区,鼠标拖动调节该列宽;两视图共享同一份列宽;松手后 600ms 内 debounce 持久化到 doc;最小 80px,超出容器时表格自动横向滚动
- **细滚动条(v1.5.0)**:横向滚动条变细到 6px(Firefox + webkit 双支持)
- **底部合计行(v1.6.0)**:存在数字自定义列时,表格底部自动对数字列求和(千分位 + 2 位小数);编辑/展示双视图一致;合计范围 = 当前筛选/排序后的全部行
- **分页(v1.6.0)**:10/20/50/100 条每页,页码省略号 + 跳转指定页;新增行自动跳到末页;搜索/排序变更回第 1 页
- **中后台视觉风格(v1.6.0)**:浅灰页面背景 + 白色直角卡片容器;展示视图行高 44px、去斑马纹、hover 淡蓝(编辑视图保持 35px 密度)
- **全直角(v1.6.11)**:所有交互件 / 卡片 / 弹窗 / 导出 PDF 统一 `border-radius: 0`,不再有圆角(含图表柱子);新增样式请勿再引入圆角
- **按钮 3px 微圆角(v1.6.43)**:唯一的圆角例外 —— 可按的按钮(`.sl-gh-btn` / 页码 / 连体切换组 / 各弹窗小按钮)统一 `border-radius: var(--sl-gh-radius-ctl, 3px)`;连体切换组只圆最外两侧、中缝保持直角。输入框 / 卡片 / 弹窗 / 标签 / 热力图格子以外的元素仍保持直角。**导出 PDF 同步从主按钮绿降为次级墨线按钮**(展示页的绿只留给数据本身:项目总数 / 热力图 / 图表主序列)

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

支持四个顶层结构(可同时出现),UTF-8 编码:

```toml
[profile]                                    # 可选:总贡献 / 总 commits
login = "octocat"
total_contributions = 1280                   # 过去一年贡献(与 GitHub 主页一致)
total_commits = 2460                         # 所有仓库默认分支的全历史提交数

[[activity]]                                 # 可选:每日贡献(热力图数据)
date = "2026-12-07"                          # YYYY-MM-DD
count = 3

[[links]]                                    # 可选:头部可点击的主页链接(可多个)
label = "GitHub"
url = "https://github.com/octocat"

[[projects]]                                 # 项目行(可多条)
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
- **统计与链接**:`[[activity]]` 按日期覆盖同日、保留旧日期;`[profile]` 的总贡献 / 总 commits 覆盖旧值;
  `[[links]]` 按 url 去重追加
- **解析警告**不阻断导入:文件内重复链接保留首条、`is_fork` 值非布尔忽略、
  非法日期 / 非 http 链接忽略;无法解析的行 / 缺 `repo_url` 的项目进错误明细(展示前 10 条)
- **允许只导入统计**:没有 `[[projects]]` 时,只导入热力图 / 主页链接也可以

### gh CLI 提示词(快速导入仓库)

弹窗中部是 **gh 提示词区**:四个选项(时间窗 3/6/12/24/36 个月、仓库范围 仅个人/个人+组织、
fork 排除/包含、可见性 全部/仅公开)+ **「复制 gh 提示词」** 按钮。

工作流:

1. 按需调整选项,点「复制 gh 提示词」
2. 把提示词发给本机任意 AI agent(Claude Code 等),agent 会:
   - `gh auth status` 确认登录(未登录提示 `gh auth login`)
   - `gh api user --jq .login` 取用户名 → `gh repo list` 按 cutoff 过滤 `pushedAt`
     (组织范围时额外遍历 `gh api user/orgs`)
   - 用 GraphQL `contributionsCollection` 拉最近 12 个月每日贡献 + 总贡献(与主页热力图同口径)
   - 对每个仓库查 `defaultBranchRef.target.history.totalCount`,求和得到总 commits
   - 输出本组件可导入的 TOML:`[profile]` + `[[activity]]` + `[[links]]` + `[[projects]]`
     (亮点 / 启发留空占位,visibility 转成中文「公开/私有」列)
3. 把 agent 输出的 TOML 粘贴回弹窗上方 → 预览 → 确认导入 → 热力图 / 头部链接立即出现,
   表格中的亮点 / 启发稍后自填

弹窗底部折叠区提供完整 **TOML 格式说明** 与 **「复制格式提示词」** 按钮(发给 AI 生成合规
TOML,适合手工整理仓库清单的场景)。

公开分享模式(URL 带 `?groupId=`)下导入按钮与弹窗整体隐藏,`importProjects` 内部再兜底
返回只读错误(双保险)。

## 数据模型(v1.7.0)

```ts
interface GithubShowColumn {
  id: string;
  title: string;
  type: 'text' | 'multi-select' | 'number'; // 列类型;multi-select 值存 JSON 数组字符串
  createdAt: number;
  hiddenInDisplay: boolean; // 是否在展示页隐藏(编辑页始终显示);默认 false
}

// 5 个内建列的稳定 id(列宽持久化与未来重命名迁移靠这些 id):
//   __builtin_repoUrl | __builtin_name | __builtin_highlights |
//   __builtin_insights | __builtin_output
// 自定义列用 c.id。

interface GithubShowLink {          // v1.7.0:头部可点击外链
  label: string;
  url: string;
}

interface GithubShowActivity {      // v1.7.0:TOML 导入的贡献快照
  login?: string;
  totalContributions?: number;      // 过去一年贡献(GitHub 主页口径)
  totalCommits?: number;            // 所有仓库默认分支全历史提交总数
  daily: Record<string, number>;    // 'YYYY-MM-DD' → 当日贡献数
  updatedAt?: number;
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

整份 `GithubShowDoc { meta, columns[], rows[], widths, tombstones, links, activity }` 序列化为一个 JSON,存 `kvV1` 单 key
(模型二 single-blob,不传 groupId,后端走 caller default_group_id),与 shortcut-library /
color-studio 同范式。`widths: Record<columnId, px>` 持久化列宽(5 个内建列用 `__builtin_*` id,
自定义列用 `c.id`);`tombstones` 记录已删除行/列的时间,列上的 `updatedAt` 是列级 LWW 依据。

schema 版本:v1.7.0 = 列宽 + 多端同步 + TOML 统计/链接。v1.6.0 及更早文档读取时自动迁移
(补 `links: []` / `activity: { daily: {} }`);同一时期两条并行分支都写过 `1.5.0`
(一条带 widths、一条带 tombstones),读取时统一归一化到 1.7.0。
v1.3.0 补 `hiddenInDisplay:false`;
v1.2.0 的 `demoUrl` 字段更名为 `output`(线上地址列 → 产出列);
v1.1.0 的 link 列收敛为 text(自动渲染 http 等价);v1.0.0 补 output / values / columns。
行顺序即 `rows` 数组序,编辑模式上移 / 下移后随保存同步;展示页可按数字列排序快速调整浏览顺序。

### 多端合并的已知边界

- 行级 LWW + 客户端时钟:同一行两端同时改不同字段以较新整行为准;时钟明显漂移时可能选错
- 墓碑保留 30 天,超过 30 天仍离线的设备重新上线可能让删除复活
- 保存是读-合并-写,不是服务端原子 CAS;同一往返窗口内的并发保存仍可能被覆盖,轮询通常收敛
- 未登录游客数据在登录时并入**当前登录账号**,同浏览器换账号会带走这份数据

## 目录

```
index.tsx                  # 入口(双视图切换 + 组合)
component.config.ts        # 组件元数据
index.css                  # sl-gh- 前缀样式
src/
  hooks/useGithubShow.ts   # 数据层:JWT 选 store + 多端合并 / 轮询 / 游客接管 + 行列 CRUD
  hooks/useDialogA11y.ts   # 弹窗焦点圈定 / Esc / 焦点归还
  hooks/useECharts.ts      # ECharts 生命周期(按需注册 + resize + dispose)
  hooks/useAuth.ts         # re-export host 登录态
  hooks/useLoginModal.ts   # re-export host 登录弹窗
  storage/LocalStore.ts    # 游客 localStorage 存储(读-合并-写)
  storage/PublicStore.ts   # 公开分享模式只读 store(走 /kv/public/:key?groupId=)
  utils/shareLink.ts       # URL 解析(readPublicParamsFromUrl) + 构建(buildShareUrl)
  utils/repo.ts            # GitHub 链接解析 + http 链接/文本拆分纯函数
  utils/tags.ts            # 多选值序列化 / 解析纯函数
  engine/stats.ts          # 展示统计纯函数(指标 + 图表数据)
  engine/activity.ts       # 贡献热力图纯函数(53 周网格 / 连续天数 / 年度汇总)
  (合并引擎在宿主 api 层:apps/showcase/src/api/components/github-show/merge.ts)
  engine/import-parser.ts  # TOML 导入解析器(零依赖,profile/activity/links/projects 子集)
  engine/import-prompts.ts # 格式说明提示词 + gh CLI 盘点提示词生成
  engine/printDoc.ts       # PDF 导出内容生成(纯函数,可单测)
  engine/exportPdf.ts      # PDF 直接下载(html2canvas + jsPDF 分页)
  engine/print.ts          # iframe 打印(降级路径)
  components/GithubShowTable.tsx    # 编辑视图表格
  components/DisplayView.tsx        # 展示视图(贡献热力图 + 图表 + 只读表格 + 导出)
  components/ImportModal.tsx        # TOML 批量导入弹窗(粘贴/文件 + gh 提示词一键复制)
  components/ColumnSettingsModal.tsx # 列扩展弹窗(类型选择 + CRUD + 展示页显示开关)
  components/LinkCell.tsx           # 可点击跳转的链接单元格
  components/MultiSelectCell.tsx    # 多选列 chip 编辑器
  components/NumberCell.tsx         # 数字列输入单元格
  components/ProfileLinks.tsx       # 头部主页链接(多个、可编辑、点击跳转)
  components/SyncPill.tsx           # 同步状态条
  components/PublicShareBanner.tsx  # 公开分享模式顶部 banner
```
