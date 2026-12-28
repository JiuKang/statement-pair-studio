# 两份流水的差异清单

一笔 100 元的账簿，既能对上 40 元和 60 元，也能对上 30 元和 70 元。没有更多依据时，两组都要留给财务助理判断。这道金融理财场景的 Visual Coding 网站开发题，要求把歧义、重复导入和入账争用做成可复查的离线交互。

[题面、输入规则和评分表](vc-00244/statement-pair-case.md) · [使用说明](vc-00244/README.md) · [实测记录](vc-00244/verification.md) · [来源与授权](vc-00244/sources.md)

下载仓库 ZIP 并解压。用 Chrome 直接打开 `vc-00244/statement-pair.html`，点组合 B 的「锁定这组」，观察未占用入账，再点「解除锁定」。网页内置全部示例，无需安装依赖。可在题目目录用 Node.js 22+ 运行 `node statement-pair-check.cjs` 复算。

![两组同额的初始核对画面](vc-00244/evidence/desktop-initial.png)
