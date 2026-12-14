# 项目操作与验证

[中文上手](../README.zh-CN.md) · [English quick start](../README.md) · [桌面接入](desktop.md)

## 运行与登记

从解压后的根目录运行。Windows 预览在 Node.js 24.19.0、Python 3.14.7、Git 2.55.0 上测试。Node 自带 SQLite，主程序无需 npm 安装。Python 入口使用标准库。终端可能提示 SQLite 实验性警告。浏览器只连接本机随机端口。

- `init` 在本地生成项目登记和随机操作员标识。重复初始化保留记录。已有任务库但丢失登记时，先核对备份。
- `add` 的代号以英文小写字母开头，余下可用小写字母、数字和短横线，最长 64 个字符。每项使用一个独立且不重叠的 Git 根目录。本地登记不联网。
- `local` 走本机操作员流程，身份不依赖登录。适合练习、建单、修订及转交。`owner` 从当前宿主会话取身份。不要手工指定或借用会话编号。两种身份的规则确认和任务归属分开。
- `board` 是只读本地看板，展示历史票据对应的进度和下一步。`demo` 完全使用内存示例，重启还原。实时会话面板另用 `live`。
- `doctor` 查看依赖路径环境和项目代号。它不会登录、调模型或读取任何会话。

## 项目操作

命令格式为 `node center.mjs local notes <动作> [参数]`。在真实任务负责会话中改用 `owner`。命令按注册的项目根工作。请求体用 UTF-8 JSON，通过末尾的 `--file <文件>` 或标准输入传递。输入文件留在仓库外。建议同一时刻只执行一次配置写入。

| 动作 | 用法与核对 |
|---|---|
| rules、ack | 先读 rules 中的规则和根目录。核对后用 ack 加 digest。项目说明、工具或身份变化时重读 |
| create | 参考[样例](../examples/task.json)。自动补 project、repository。任务编号与请求编号各自唯一。体验任务另填 needsExperience |
| ready T1 | 检查当前负责人、Git 版本、规则回执、冻结和待归档状态 |
| show T1、history T1、markdown T1 | 核对当前任务、修订历史或生成阅读版。操作前先取最新 rev |
| revise | 填 id、rev、requirement、scope、excluded、criteria、reason、next。保留各版基线及删除项 |
| transfer | 填 id、rev、to、commit、version、next。to 为已核对的接手会话编号。commit 用当前完整提交，version 用基线号。交接后旧身份失去写入权 |
| checkpoint T1 | 仅 owner。填 head、paths、tested、message。在独立 codex/、feature/ 或 fix/ 分支按白名单本地提交。不得已有暂存或包含敏感文件。不开启远程同步 |
| submit | 仅 owner。见下文。冻结后不改提交和受审文件 |
| report T1、attest T1 | 分别查报告及历史受验提交。报告仅在已有送审轮次时可读，attest 还需通过并归档 |
| stamp T1、close T1 文件 SHA256 | 仅 owner。原验收提交不变时，将 stamp 的 line 原样写进仓库外的交接文件，用 close 核对全文件摘要。此记录不能证明另一个提交或部署通过 |

## 独立验收

1. 限定用户已授权的源码片段和运行观测。在干净工作树提交 JSON，含 id、rev、batch、commit、version、paths、observations。路径相对项目根。包有文本长度上限，拆成能单独重验的小批次。核实实际发给审查方的内容。
2. 在任务负责会话调用 `packet T1`，按[宿主适配器](../project-panel/autonomy/flow.mjs)的顺序执行。宿主提供 tools、cli 和 approve。cli 将命令映射到该项目和任务，读取时带任务号，写入时传请求 JSON。普通浏览器不具备该能力。
3. 先 reserve，同一票只创建一次全新审查会话。bind 原始编号，等待完成后读完整首轮。receive 核对输入来源、票号、提交、基线和逐项依据。仅提交校验所需的消息，移除思考内容。报告归档后用 archive 核实回执。没有宿主能力或证据就保留待验。需要结束受阻轮次时用 blocked 记录真实原因，不伪造票据。
4. 返修按[协作规则](../rules/coordination.md)累计。三次有效返修暂停自动修复，准备技术和投入价值两份独立研判。最终裁决由用户作出。版本变化后重新验收。

## 数据保留与停用

`%LOCALAPPDATA%\CodexCommandCenter` 下的 projects.json 管理项目映射和本机操作员。records 按项目存放 SQLite 任务库、投递账和规则回执。production、panel.sqlite 及 marketplace 只在相应操作后出现。文件可能包含源码片段、会话摘要、路径和用户意见。本机同一账户下的脚本不相互隔离。负责人入口核对原生会话身份格式并拒绝演示状态、模拟标志和测试模型名。此类一致性校验不提供宿主签名，无法识别本机操作者蓄意构造的完全相同的数据。只从可信宿主读取原始回执。

先结束预览和在途任务，停用桌面插件。备份时停止所有写入并保留整个数据目录及关联文件，核对文件摘要和源码版本。出现异常时先在单独目录核对，保留新增任务和回执。不要用旧库覆盖新库。自动跨版本迁移和异机恢复未包含在本版。

`node center.mjs detach` 暂停桌面读取、摘要和传话。已经发出的操作无法撤销。手动在宿主移除已注册插件。源码目录可以独立移走，数据和固定指挥绑定保留。换账号或更换指挥会话时不要直接编辑编号。本版不提供静默重绑和自动数据删除。

## 验证

在根目录运行 `node scripts/check.mjs`。测试使用临时用户目录、临时 Git 仓及虚构桌面服务。需要浏览器验证时先按[英文说明](../README.md)安装开发依赖，再运行 `node scripts/check.mjs --ui`。临时测试目录自动清理。浏览器截图保存在 outputs/ui，只供本机检查。使用 Edge 自带的临时测试配置，不读取已有浏览器标签或账号。
