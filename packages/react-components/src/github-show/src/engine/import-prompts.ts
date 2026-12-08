// src/engine/import-prompts.ts —— TOML 导入相关的提示词常量与生成函数。
//
// v1.7.0 起统计与主页链接也走 TOML:
//   - [profile]      登录名 / 过去一年总贡献 / 全历史总 commits
//   - [[activity]]   每日贡献(热力图数据)
//   - [[links]]      头部可点击的 GitHub 主页(可多个)
//   - [[projects]]   仓库清单
//
// FORMAT_PROMPT:给 LLM 的完整 TOML 格式说明。
// buildGhReposPrompt(opts):生成「用 gh 采集全部数据」的提示词,复制给本地
// agent;agent 执行 gh 命令后输出可直接粘贴导入的 TOML。
//
// 注意:项目风格约束禁止 emoji —— 提示词会作为 UI 一部分展示/复制,全部纯文字。

export interface GhPromptOptions {
  /** 仓库清单的时间窗(月);贡献热力图固定近 12 个月 */
  months: 3 | 6 | 12 | 24 | 36;
  /** 仓库范围:仅个人 / 个人 + 所属组织 */
  scope: 'mine' | 'mine+orgs';
  /** fork:排除 / 包含 */
  fork: 'exclude' | 'include';
  /** 可见性:全部 / 仅公开 */
  visibility: 'all' | 'public';
}

/** TOML 格式说明 —— 喂给 LLM,让它直接产出符合本组件规范的 TOML。 */
export const FORMAT_PROMPT = `你是一个 GitHub 数据生成助手。根据用户需求,产出符合以下规范的 TOML,用于导入 github-show 组件(一个给面试官看的 GitHub 项目展示数据库)。

# === 顶层结构(可同时出现) ===
# [profile]     单个表,可选:登录名 / 过去一年总贡献 / 全历史总 commits
# [[activity]]  表数组,可选:每日贡献,用于 GitHub 主页同款热力图
# [[links]]     表数组,可选:头部可点击的主页链接(可多个)
# [[projects]]  表数组,必填:仓库清单

# === 字段表 ===
# [profile]
# login                字符串  否   GitHub 登录名,如 "octocat"
# total_contributions  数字    否   过去一年总贡献(commits + PR + issue + review,与 GitHub 主页一致)
# total_commits        数字    否   所有仓库默认分支的提交总数(全历史)
#
# [[activity]]
# date   字符串  是   YYYY-MM-DD(必须是真实日期)
# count  数字    是   当天贡献数(非负整数;0 可以省略不写)
#
# [[links]]
# label  字符串  否   展示名称;省略时直接用 url
# url    字符串  是   必须以 http:// 或 https:// 开头
#
# [[projects]]
# repo_url    字符串  是   GitHub 仓库链接,如 https://github.com/owner/repo
# name        字符串  否   项目名;省略时导入自动解析为 owner/repo
# highlights  字符串  否   技术亮点 / 成果(不确定写 "")
# insights    字符串  否   启发 / 可复用思路(不确定写 "")
# output      字符串  否   产出 / 演示链接(不确定写 "")
# is_fork     布尔    否   是否 fork;仅预览提示,不写入数据
# visibility  字符串  否   自定义列示例:"公开" / "私有"
# <其它 key>  字符串  否   自动建自定义文本列,列名 = key

# === 字符串转义(TOML 双引号字符串) ===
# 反斜杠写两个反斜杠;引号写反斜杠 + 引号。中文 / 全角标点不需要转义。

# === 不要这样写 ===
# - 不要用 [[project]] / [[repos]] / [[rows]] —— 项目表只认 [[projects]]
# - 不要用单引号字符串 —— 只处理双引号字符串
# - 不要编造 highlights / insights —— 不确定写空字符串 ""
# - 不要把 markdown 代码块包在输出外面

# === 示例 ===
[profile]
login = "octocat"
total_contributions = 1280
total_commits = 2460

[[activity]]
date = "2026-12-06"
count = 7

[[activity]]
date = "2026-12-07"
count = 3

[[links]]
label = "GitHub"
url = "https://github.com/octocat"

[[projects]]
repo_url = "https://github.com/vuejs/core"
name = "vuejs/core"
highlights = ""
insights = ""
output = ""
visibility = "公开"

[[projects]]
repo_url = "https://github.com/octocat/hello-world"
name = "octocat/hello-world"
highlights = ""
insights = ""
output = ""

# === 输出要求 ===
# 只输出 TOML 文本,不要 markdown 代码块,不要解释或前言。`;

/**
 * 生成「gh 全量采集」提示词:AI 在本机执行 gh,输出可导入的 TOML。
 *
 * 采集三块:
 *   1. contributionsCollection(近 12 个月每日贡献 + 总贡献)—— 与主页热力图同口径
 *   2. 仓库清单(按用户选项过滤)
 *   3. 每个仓库默认分支的提交总数,求和得到 total_commits
 */
export function buildGhReposPrompt(opts: GhPromptOptions): string {
  const lines: string[] = [];
  lines.push('你是一个本地命令行助手。请调用本机的 GitHub CLI(gh),采集我的 GitHub 数据,输出一段可直接粘贴进 github-show 组件导入框的 TOML。');
  lines.push('');
  lines.push('# 本次条件');
  lines.push(`- 仓库清单时间窗:最近 ${opts.months} 个月内有推送的仓库`);
  lines.push(`- 仓库范围:${opts.scope === 'mine' ? '仅我个人的仓库' : '我的仓库 + 我所属组织的仓库'}`);
  lines.push(`- fork:${opts.fork === 'exclude' ? '排除 fork 仓库' : '包含 fork 仓库(is_fork 标注)'}`);
  lines.push(`- 可见性:${opts.visibility === 'all' ? '全部(公开 + 私有)' : '仅公开仓库'}`);
  lines.push('- 贡献热力图固定采集最近 12 个月;总 commits 采集所有仓库默认分支的全历史');
  lines.push('');
  lines.push('# 执行步骤');
  lines.push('1. 运行 `gh auth status` 确认已登录。未登录就停下来提示我执行 `gh auth login`,不要编造数据。');
  lines.push('2. 取登录名:`LOGIN=$(gh api user --jq .login)`');
  lines.push('3. 计算时间范围(近 12 个月;仓库清单的 cutoff 按上面的时间窗单独算):');
  lines.push('   - Linux / Git Bash:');
  lines.push('     FROM=$(date -u -d "12 months ago" +%Y-%m-%dT%H:%M:%SZ)');
  lines.push('     TO=$(date -u +%Y-%m-%dT%H:%M:%SZ)');
  lines.push('   - macOS(BSD date):');
  lines.push('     FROM=$(date -u -v-12m +%Y-%m-%dT%H:%M:%SZ)');
  lines.push('     TO=$(date -u +%Y-%m-%dT%H:%M:%SZ)');
  lines.push('4. 拉取贡献日历(与 GitHub 主页热力图同口径,包含私有贡献):');
  lines.push(`   gh api graphql -f query='
     query($from: DateTime!, $to: DateTime!) {
       viewer {
         contributionsCollection(from: $from, to: $to) {
           totalCommitContributions
           contributionCalendar {
             totalContributions
             weeks { contributionDays { date contributionCount } }
           }
         }
       }
     }' -f from="$FROM" -f to="$TO"`);
  lines.push('   从结果中取出:');
  lines.push('   - total_contributions = contributionCalendar.totalContributions');
  lines.push('   - 每一天的 date / contributionCount 输出为 [[activity]](count=0 的日期可以省略)');
  lines.push('5. 拉取仓库清单(--arg 必须写在 --jq 之前):');
  lines.push(`   - Linux / Git Bash: CUTOFF=$(date -u -d "${opts.months} months ago" +%Y-%m-%dT%H:%M:%SZ)`);
  lines.push(`   - macOS: CUTOFF=$(date -u -v-${opts.months}m +%Y-%m-%dT%H:%M:%SZ)`);
  const visibilityFlag = opts.visibility === 'public' ? ' --visibility public' : '';
  const forkFilter = opts.fork === 'exclude' ? ' and .isFork == false' : '';
  const jqExpr = `.[] | select(.pushedAt != null and .pushedAt > $cutoff${forkFilter}) | {repo_url: .url, name: .nameWithOwner, is_fork: .isFork, pushed_at: .pushedAt, visibility: .visibility}`;
  const jsonFields = 'nameWithOwner,url,isFork,pushedAt,visibility';
  lines.push(`   gh repo list "$LOGIN" --limit 200${visibilityFlag} \\`);
  lines.push(`     --json ${jsonFields} \\`);
  lines.push(`     --jq --arg cutoff "$CUTOFF" \\`);
  lines.push(`     '${jqExpr}'`);
  if (opts.scope === 'mine+orgs') {
    lines.push('   组织仓库逐个拉取后合并:');
    lines.push(`   for ORG in $(gh api user/orgs --jq '.[].login'); do`);
    lines.push(`     gh repo list "$ORG" --limit 200${visibilityFlag} \\`);
    lines.push(`       --json ${jsonFields} \\`);
    lines.push(`       --jq --arg cutoff "$CUTOFF" \\`);
    lines.push(`       '${jqExpr}'`);
    lines.push('   done');
  }
  lines.push('6. 统计 total_commits(所有仓库默认分支的全历史提交数,逐个仓库求和):');
  lines.push(`   对第 5 步得到的每个 owner/repo 执行一次,把输出累加:
   gh api graphql -f query='
     query($owner: String!, $name: String!) {
       repository(owner: $owner, name: $name) {
         defaultBranchRef { target { ... on Commit { history { totalCount } } } }
       }
     }' -f owner="\${FULL%%/*}" -f name="\${FULL#*/}" \\
     --jq '.data.repository.defaultBranchRef.target.history.totalCount'`);
  lines.push('   空仓库 / 无默认分支的仓库按 0 计;超过 200 个仓库时只统计清单内的仓库。');
  lines.push('7. 头部链接至少输出一条:');
  lines.push('[[links]]');
  lines.push('label = "GitHub"');
  lines.push('url = "https://github.com/$LOGIN"');
  lines.push('8. 把上面结果组装成 TOML,结构固定为:[profile] → [[activity]] → [[links]] → [[projects]]。');
  lines.push('   - repo_url 用 .url;name 用 .nameWithOwner');
  lines.push('   - highlights / insights / output 一律写空字符串 ""(占位,用户稍后在表格里自填)');
  lines.push(`   - visibility 按 .visibility 输出「公开」(PUBLIC)或「私有」(PRIVATE / INTERNAL)`);
  if (opts.fork === 'include') {
    lines.push('   - is_fork 用 .isFork 的布尔值;排除 fork 时不写 is_fork 字段');
  }
  lines.push('');
  lines.push('# TOML 结构');
  lines.push('[profile]');
  lines.push('login = "octocat"');
  lines.push('total_contributions = 1280');
  lines.push('total_commits = 2460');
  lines.push('');
  lines.push('[[activity]]');
  lines.push('date = "2026-12-07"');
  lines.push('count = 3');
  lines.push('');
  lines.push('[[links]]');
  lines.push('label = "GitHub"');
  lines.push('url = "https://github.com/octocat"');
  lines.push('');
  lines.push('[[projects]]');
  lines.push('repo_url = "https://github.com/owner/repo"');
  lines.push('name = "owner/repo"');
  lines.push('highlights = ""');
  lines.push('insights = ""');
  lines.push('output = ""');
  lines.push('visibility = "公开"');
  if (opts.fork === 'include') lines.push('is_fork = false');
  lines.push('');
  lines.push('# 输出要求');
  lines.push('- 只输出 TOML 文本,不要 markdown 代码块包裹,不要解释、不要写前言');
  lines.push('- 第一行就是 [profile];仓库按 pushedAt 从新到旧排序');
  lines.push('- 拿不到的数据不要编造:该字段省略或写空字符串');
  return lines.join('\n');
}