# 来源与使用授权

## 制作说明

这道题以财务助理在月底比对两张流水表的过程为原型，由本题制作者使用 AI 辅助设计、编码、测试和整理。委托对话是按工作场景编写的模拟需求。所有行号、日期、交易号、金额及操作记录均为合成样例。作品沿用本题在竞标阶段制作的同题原型，现版重新设计了布局、连线、操作反馈和测试，保留原题输入与配对语义。

| 文件或文件组 | 来源与制作方法 |
|---|---|
| 仓库根目录 README.md、本目录 README.md | 根据本题使用步骤编写的导航、运行和复核说明。 |
| statement-pair-case.md | 独立编写三轮需求、字段约定、配对规则与 17 项是非判据。 |
| statement-pair-input.csv、statement-pair-right.csv | 手工构造三组多解、同号整笔、带负号的冲正和一笔待查入账，均延续本题原型。 |
| fixtures/claim-left.csv、fixtures/extra-right.csv | 分别补录第二条账簿和第二组同额入账。 |
| fixtures/repeat-right.csv、fixtures/conflict-right.csv | 按主表复制一条模拟行或改变一分钱，检验重复和冲突。 |
| fixtures/bad-amount-right.csv、fixtures/bad-header-right.csv | 主动构造的小数金额与错误列名，专供拒绝路径。 |
| statement-pair.html | 本题自制 HTML、CSS、原生 JavaScript、内嵌样表、配对算法及界面。标记、图标、进度环和曲线均由文件内的 SVG 路径绘制。 |
| statement-pair-check.cjs | 本题专用独立枚举、固定样例、边界、逆序、金额及导出断言。 |
| browser-check.cjs、import-check.cjs、trace-check.cjs | 本题自编的界面、文件、导出与布局自动化脚本。 |
| verification.md、evidence/verification.txt、evidence/numeric.json | 按题面编写核对说明，保留运行本题数值脚本的文字及结构化输出。 |
| evidence/browser.json、evidence/imports.json、evidence/trace.json | 离线浏览器运行上述三套脚本生成的原始状态记录。 |
| evidence/desktop-initial.png、desktop-locked.png、desktop-released.png、desktop-contested.png、desktop-conflict.png、desktop-complete.png、desktop-trace.png | 在本题网页实际操作后截取的桌面画面，均位于 evidence 目录。 |
| evidence/phone-initial.png、phone-locked.png、phone-released.png、compact.png、rejected-import.png | 同目录中的触屏模拟、窄屏与文件冲突画面，均来自本题网页。 |
| SHA256SUMS.txt | 对本目录内其余文件按相对路径逐件计算的 SHA-256 校验值。 |

网页调用浏览器内置能力及系统字体。Node.js、Chrome 和 Playwright 为本机验证工具，题包未分发这些工具、依赖库或字体文件。网页没有使用外部图片、图标库、远程服务或付费接口。全部题材和实现仅用于本题交付，无真实客户或交易数据、身份信息、有效密钥或账户连接。

## 授权范围

制作者就本次交付中有权授权的题面、输入数据、网页与源代码、自制图形、测试脚本、评分表、说明、截图与验证记录，授权委托方复制、存储、整理、标注、用于 AI 模型训练和微调、开展评测及基准测试，并允许为上述用途修改、改写、加工、组合和制作衍生版本。该授权随本题正式交付提供，覆盖上述材料的原始及经加工形式。独立安装的浏览器、运行时及测试工具沿用各自的使用条款。
