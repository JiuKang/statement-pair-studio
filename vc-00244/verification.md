# 复验记录

2026 年 12 月 28 日，北京时间。测试对象为 [statement-pair.html](statement-pair.html)，三套浏览器记录中的 `htmlSha256` 与交付文件相同。判定依据见 [题面与逐项验收表](statement-pair-case.md)。金额计算单位为人民币分，允许误差为 0。

## 两组同额，解除后应当恢复什么

| 操作 | 自动 / 锁定 / 待确认 | 未占用入账 | 导出中的账簿行 |
|---|---|---|---|
| [载入](evidence/desktop-initial.png) | 0 / 0 / 1 | R001 至 R004 | `L001,,later,10000,,,2` |
| [锁定 30 + 70 元](evidence/desktop-locked.png) | 0 / 1 / 0 | R001、R002 | `L001,R003+R004,fixed,10000,10000,0,1` |
| [解除](evidence/desktop-released.png) | 0 / 0 / 1 | R001 至 R004 | `L001,,later,10000,,,2` |

同一过程的窄屏记录为 [选择前](evidence/phone-initial.png)、[锁定后](evidence/phone-locked.png)、[解除后](evidence/phone-released.png)。三个阶段均实际下载并检查完整 CSV，导出前后重读页面状态。未核定差额和已核定的零差额分别保留为空白与数字 0。

## 实测环境与证据入口

- [原始终端输出](evidence/verification.txt) 和 [数值记录](evidence/numeric.json) 来自 [statement-pair-check.cjs](statement-pair-check.cjs)。Node.js 26.15.1 生成 JSON，另以 Node.js 24.24.0 复算通过。脚本提取网页中的计算代码，另从入账侧枚举整笔与两两组合，再核对归属。包含 4 个预置样本、17 个指定状态、6 个补充文件、35 项拒绝与回滚、2,400 组无号拆分及 1,200 组混合流水、699 次人工锁定与解除、450 次逆序核对。
- [浏览器记录](evidence/browser.json) 来自 [browser-check.cjs](browser-check.cjs)。Chrome 159.0.8154.113 与 Playwright 1.62.1。按窗口新建隔离上下文，禁用联网与服务工作线程，用本地文件地址打开。1440、768 像素宽用键盘，1280、900 用鼠标，390、320 用触屏模拟。共 96 条状态、54 次下载、207 处连线端点检查。控制台异常、页面异常、外部请求和横向溢出均为 0。
- [文件导入记录](evidence/imports.json) 来自 [import-check.cjs](import-check.cjs)。在 1280、900、390、320 像素宽的另外四个离线上下文里操作文件选择器，核验 96 个状态，包括下载两侧样表、清空和恢复、重新导入、异常文件前后导出一致、长金额与跨页锁定。
- 以上窄屏检查使用 Chrome 触屏模拟。三阶段键盘操作实际以 Tab 移动焦点，用 Enter 或空格激活按钮。触屏流程使用 tap。独立的日期范围检查通过自动化工具选择原生选项。手机实机、其他浏览器和生产数据未纳入测试。

## 17 项逐条复核

下表 B 指 browser.json 各窗口的 `records[].step`，I 指 imports.json 的 `states[].name`，N 指 numeric.json。

| 项目 | 实测判定与关键结果 | 证据 |
|---|---|---|
| V1 | 是。桌面按账簿分组左右对齐，精确与拆分有独立文字和颜色，待确认为虚线，锁定为双线。测得端点最大偏差 0 CSS 像素。 | B complete、unique、initial、locked，[完整样本](evidence/desktop-complete.png) |
| V2 | 是。两档窄屏均上下成组，候选组号、日期、金额与按钮可见。 | B initial、contested，[320 像素](evidence/compact.png) |
| F1 | 是。两侧各重复导入两次，仍为 5 条和 15 条。 | I F1-L1 至 F1-R2，N imports |
| F2 | 是。首次同批新增 1 行并跳过 1 行，再次跳过 2 行，未占用仅 R003。 | I F2-1、F2-2 |
| F3 | 是。补录 L011 后待确认 2，锁定后未占用 0，撤销后待确认和未占用各 2。 | I F3-追加、F3-锁定、F3-撤销，[争用画面](evidence/desktop-contested.png) |
| F4 | 是。仅同日时无解，撤销恢复 1 个自动拆分组。 | B unique、same-day、restore-date |
| F5 | 是。键盘选组、解除、各阶段导出均与上表相同，保留可见焦点。 | B 1440 与 768 的 initial、locked、released |
| F6 | 是。触屏完成同一套操作，解除后恢复两组。 | B 390 与 320 的 initial、locked、released |
| E1 | 是。第 3 行的 R001 冲突，整批回退。 | I E1，[错误反馈](evidence/rejected-import.png) |
| E2 | 是。第四列名错误时拒绝文件，原组合保持。 | I E2，N fixtures |
| E3 | 是。小数分值被拒绝，原组合保持。 | I E3，N fixtures |
| E4 | 是。跨日锁定与仅同日冲突，日期窗口仍为 1 天，L011 保持锁定。 | B claimed、conflict、undo-claim，[冲突提示](evidence/desktop-conflict.png) |
| N1 | 是。追加第二组后自动从 1 变为 0。选定 30+70 元后差额 0 分，未占用共 10000 分。 | I N1-追加、N1-选定，B locked |
| N2 | 是。三条多解各 2 组，T401 对应 8520 分，T402 对应 −900 分，未占用 13 条。 | B complete，N scenes |
| N3 | 是。完整样本锁定第一组后导出 5+11 行，未占用共 87000 分。15 个入账号各出现一次。 | N fullSampleAfterLock，B reviewed |
| R1 | 是。离线切换与下载通过，无外部请求。 | B offline、externalRequests、issues |
| R2 | 是。两份文件与内嵌样表一致，独立枚举、占用互斥和双侧金额守恒通过。 | N embeddedInputsMatchFiles 及终端输出 |

额外检验中，64 笔各 1 分的无号入账可为一条 2 分的账簿提供 2,016 组候选。切换到第二页，锁定 R001 与 R008 后未占用变为 62 条，解除后回到 64 条。负数边界检查使用闰日和 −99,999,999 分，两侧与导出均保留负号。

## 补充验证 · 从入账反查归属

[trace-check.cjs](trace-check.cjs) 在 1440 像素宽的键盘环境与 390、320 像素宽的触屏模拟环境中完成 33 项状态核对和 15 次下载。[详细记录](evidence/trace.json) 中每个窗口的 before、during、after 三个下载摘要一致，跨页前后的两份摘要也一致。此项单独验证辅助功能，原来的 17 项评分保持不变。

1. 在「争用同一笔」里，两个组合各自提示还涉及哪条账簿。点未占用入账 R002 旁的 L011，定位第二条账簿并标出入账行。[反查画面](evidence/desktop-trace.png)
2. 点「返回清单」回到 R002 上原先的 L011 按钮。反查期间切换场景再撤销，旧定位标记会清除。锁定后关联入口消失，撤销恢复。完整样本的 R015 没有候选，保留待查状态。
3. 补充构造 10 笔各 1 分的入账与一笔 2 分的账簿，45 组候选按每页 6 组显示。点 R010 的关联账簿会跳至第二页的 R001+R010。定位只改变视图，金额与占用保持原值。
