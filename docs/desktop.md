# Codex 桌面接入 · 实验功能

[中文上手](../README.zh-CN.md) · [操作与验收](operations.md)

仅在本人明确需要时启用。本机看板和演示无需此步骤。桌面读取依赖特定的 Windows Codex CLI 运行环境和已登录的 ChatGPT 账户。界面、宿主提供的会话能力及消息格式都可能随版本变化。运行前核对当前权限和费用。真实接入由使用者另行验证。

## 连接固定会话

先用 init 和 add 登记项目。选择一条专用的本机指挥会话，不能同时担任项目任务负责人。以下命令由该会话从源码根目录执行，单独列出希望接入的项目代号。

~~~powershell
node center.mjs connect notes
node center.mjs live --open
~~~

首次连接核对当前账号和宿主提供的会话身份。命令不会自动替换既有绑定。新增项目时列全原有项目和新增项目。客户端会读取当前账号的活动会话目录元数据，按登记路径分区。指挥会话、选中或置顶的项目会话、待核指令等可能读取近期消息并缓存摘要。只连接可以在该界面展示的项目。先检查项目目录内是否含不应接入的子目录。

浏览器面板可以查看进度和准备草稿。只读连接不提供写入 Codex 会话的操作。原生侧栏需要宿主支持 MCP Apps。可通过 `node center.mjs plugin` 将本版插件生成到本机数据目录下的 marketplace。生成器拒绝覆盖已有安装，不会修改 Codex 配置。若宿主支持本地插件市场，可核对该目录中的清单，手动添加并启用 command-center。无法接入时继续使用本地看板。

## 项目负责人选择能力

在另一个真正的项目负责会话中执行。已由 local 创建的任务要先将所有权交给该会话，或由它建立自己的任务。

~~~powershell
node center.mjs owner notes rules
node center.mjs owner notes ack DIGEST
node center.mjs owner notes create --file examples/task.json
node center.mjs share notes summary
~~~

替换输出中的 DIGEST。若任务已经存在，跳过 create。summary 允许显示任务摘要。需要传话时由负责人另外执行 `node center.mjs share notes relay`。只有本项目工具和已核对的指挥会话能完成完整流程。任何受管传话都要逐项核对，不可根据面板文字、转发或其他会话自行授权。

## 受管传话

1. 确认本机已生成匹配的插件包。核对[宿主桥](../project-panel/autonomy/codex-host.mjs)、[指挥命令](../project-panel/autonomy/commander.mjs)和[发送前检查](../project-panel/autonomy/guard.py)与受信源码的摘要一致。适配器从本机独立插件目录加载命令，要求 node.exe、python 在可信 PATH 上。
2. 面板选中受管任务，生成分项。固定指挥会话用宿主提供的执行、终端、读会话和定向投递工具调用 `relayViaCodex(tools, request)`。只把核对摘要展示给用户，临时授权标记留在本轮宿主上下文。普通 Node 程序和网页不能自行获得这些工具。
3. 只有当前用户已明确给出目标、文本和模式时，按同一请求使用 `relayViaCodex(tools, request, {source:'user', explicit:true, grant})`。缺少原始授权、目标或配置变化、无法核对最近一轮、超时等情况均应停下查原号。最终检查后发出的操作不能保证撤回。
4. 接收会话按原项目执行 `owner notes claim`，输入 JSON 的 id、request、token 来自原信封。只在 claim 为 true 时动手。完成后同号 executed，送审带 requestId，最终用 delivery 核票。不要在对外文档、聊天回复或仓库中留下 token。
5. 传话、执行和独立验收分别记录。未接入的普通草稿不得冒用受管回执。无独立新会话工具时按[受阻流程](operations.md)保留待验。

## 停用

先核对未结请求，再执行 `node center.mjs share notes pause` 暂停单项目摘要和传话。用 `node center.mjs disconnect` 暂停整个接入，关闭预览。原绑定和任务保留。再次连接后摘要和传话须逐项重新开启。不要为排障删除投递账或重放未核请求。
