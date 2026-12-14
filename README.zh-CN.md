# Codex 指挥中心

[English](README.md) · [下载源码 ZIP](https://github.com/PrincessPip/codex-command-center/archive/refs/heads/main.zip) · [MIT 许可证](LICENSE) · Windows 单用户预览版 0.1.0

可以单独使用 [GPT-6.3 工作规则](rules/gpt-6.3.md)，也可以把多个 Git 项目放在同一块本地看板里。每项任务单独保存需求、验收条件、开发起点、负责人和审核记录。关闭指挥中心后，每个项目仍能独立推进。

这是社区独立开发的项目，界面和验收提示使用中文。

## 从哪里开始

| 想做的事 | 入口 | 使用条件 |
|---|---|---|
| 只用工作规则 | [规则选用指南](rules/README.md) · [GPT-6.3 中文模板](rules/gpt-6.3.md) | 纯 Markdown，按需合并到项目规则 |
| 看指挥台和模拟传话 | 双击 [demo.cmd](demo.cmd)，或运行 `node center.mjs demo --open` | Node.js 24 |
| 在自己的 Git 项目里建任务 | 按下文操作 | Node.js 24、Git、可用 `python` 调用的 Python 3.12+ |
| 接入 Codex 桌面 | [桌面接入与传话](docs/desktop.md) | 可选，需要兼容的 Windows 桌面、已登录账号及对应原生工具 |

源码解压后即可使用。默认不安装全局插件，不改已有规则，不要求远端仓库。演示使用 3 个虚构项目、6 个任务，数据留在内存中。浏览器没有自动打开时，复制终端显示的本机地址。按 Ctrl+C 停止，预览最长运行两小时。

![离线演示中三个虚构项目的六项任务](docs/demo.png)

## 给本地项目建第一张任务单

在解压目录打开 PowerShell。把示例路径改成已有提交的 Git 根目录。也可以先用一个练习仓库。登记本身不改目标仓的内容。

~~~powershell
node center.mjs init
node center.mjs doctor
node center.mjs add notes "C:\dev\notes" 笔记项目
node center.mjs local notes rules
~~~

阅读返回的规则，核对项目根和补充说明。把下面的 `DIGEST` 替换成输出中的 digest。示例会写入一张真实本地任务单。使用正式项目时先另存并改好[请求样例](examples/task.json)。

~~~powershell
node center.mjs local notes ack DIGEST
node center.mjs local notes create --file examples/task.json
node center.mjs local notes ready T1
node center.mjs local notes show T1
node center.mjs board --open
~~~

展开 T1 查看下一步。关闭后重新运行 `node center.mjs list` 可以读回项目摘要。相同请求重放返回原任务。规则变化后要重新核读确认。离线操作员可以建单、修订和转交。独立验收与传话需要宿主能力及当次授权，模拟结果不计入正式验收。

## 使用边界

- [项目操作与测试](docs/operations.md)涵盖数据位置、版本、验收、备份与移除。
- [桌面接入](docs/desktop.md)区分只读会话目录、任务摘要和传话。桌面接入属于实验功能，目标机器需单独验证。
- 数据保存在 `%LOCALAPPDATA%\CodexCommandCenter`，包含项目路径、任务内容和可能的会话摘要。不要分享这个目录。工具适合单个可信的本机用户。
- 停用时关闭预览，运行 `node center.mjs detach`。如有手动安装的插件，另在宿主中停用。移除源码目录会保留数据和绑定。断开会暂停摘要和传话，重新连接后按项目另行启用。

从根目录运行 `node scripts/check.mjs` 验证核心功能。界面测试另需 Edge 和开发依赖。

## 许可证

本仓库的原创代码、工作规则模板和文档统一采用 [MIT 许可证](LICENSE)。分发副本或其中的实质性部分时，请保留版权声明和许可声明。第三方依赖沿用各自的许可证。
