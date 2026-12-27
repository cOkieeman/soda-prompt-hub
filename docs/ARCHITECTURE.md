# 设备与文件关系

## 资料保存在什么地方

运行工作台服务的电脑保存个人资料库、项目和审核记录。ComfyUI 负责出图，Worker 负责领取交给它的任务。[安装说明](COMMERCIAL_RELEASE.md#程序与个人数据)列出了桌面程序、配置和资料的位置。

## Windows 单机

Windows 桌面版在本机启动 Core 和 Worker，网页默认使用 `http://127.0.0.1:8777/`，无需配置 SMB。使用 ComfyUI 时先启动它，按[示例](WORKFLOWS.md#导入并出图)核对创作台中的服务地址。

通过「添加图片」导入的文件由资料库管理。映射图库和已核验的本机 ComfyUI 正式输出可直接引用原文件，预览图仍可在资料库中显示。迁移时请把[外部原图单独备份](USER_MANUAL_DRAFT.md#备份与恢复)。

## Linux 本机

[Linux x86_64 实验版](linux/README.md)默认用 `127.0.0.1:8765`，资料和模型默认在 `~/.local/share/soda-prompt-hub/`。可选的本机 Worker 使用本地任务目录。

## Mac 管理 Windows

本节以下的SMB回路适用于双机：Mac保存项目与审核，Windows独立Worker使用本机ComfyUI；
模型与原有训练工具留在Windows。单机与独立Worker配置分别位于Desktop Worker和Compute Worker目录，互不覆盖。

## 两台设备保存什么

| 位置 | 保存内容 | 是否事实源 |
|---|---|---|
| Mac 个人资料目录 | 项目、Prompt、OC、结果、Caption、审核、冻结版本、任务记录 | 是 |
| Windows 模型目录 | Checkpoint、UNet、VAE、Text Encoder、LoRA 等权重 | 对模型文件是 |
| Windows 训练目录 | 正则、训练配置、训练日志和训练结果 | 对训练过程是 |
| SMB 共享目录 | 任务、回传图片、只读模型清单和冻结数据集副本 | 否，只是通道 |
| GitHub 仓库 | 程序代码、示例配置和公开文档 | 否，不含个人数据 |

## 通信回路

```text
Mac 建立任务 JSON + 源文件 SHA-256
  → 写入 SMB/prompt-hub/outbox
  → Worker 原子移动到 processing
  → Worker 调用 Windows 本机 ComfyUI
  → 图片、workflow、日志写入 inbox/<task_id>
  → 结果信封写入 inbox/<task_id>.json
  → Mac 校验任务编号、类型、大小和 SHA-256
  → 验收后写入 Mac 结果库与 completed
```

断网、关闭浏览器或 Windows 重启不会让任务失去编号。Worker 会根据共享目录中的持久记录恢复。

## 为什么 Mac 页面不保存 Windows 密码

SMB 登录由 Finder 完成，密码由 macOS 钥匙串保管。Prompt Hub 只保存：

- Windows 主机名或局域网 IP；
- 用户给设备取的显示名；
- Mac 已挂载的共享目录路径；
- 允许使用的能力列表。

Worker 配置只保存 Windows 本机路径和 ComfyUI loopback URL，也不需要登录密码。

## 为什么模型只同步清单

Checkpoint 和 LoRA 文件很大，也应由 Windows 的模型管理工具维护。Worker 回传的清单只包含选择
工作流所需的信息：名称、相对路径、类型、metadata、来源和预览图。Mac 保存这个清单后，可以在
创作台选择模型和参数；真正加载权重仍发生在 Windows。

## 数据集怎样交付

在「数据集 → 打开 → 导出」按训练器要求选格式，创建并下载交付包。文件夹导入和审核不会改写原图。普通 JSON 与 TXT 导出的目录结构见[图文示例](../README.md#审核与导出)。

使用冻结版本的跨设备交付时，Mac 创建独立副本和 `hashes.sha256`，复制到 Windows 临时目录，校验后再改名。Windows 上的训练工具读取交付文件，原始数据集和审核记录留在资料库。

## 更新怎样隔离数据

- 普通程序更新：Mac覆盖`/Applications/Soda Prompt Hub.app`，Windows运行对应Setup；升级前主动备份并停服。
- 个人数据：保留在 Documents 下的 `prompt-library`。
- 提示词 Git 来源：由“资料管理”独立更新。
- Windows Worker：双机使用独立Worker Setup；单机随Desktop维护。不混用旧便携目录，ZIP仅作为维护选项。
- Windows 模型与训练：不随 Prompt Hub 代码升级。

具体路径与保留边界见[安装说明](COMMERCIAL_RELEASE.md#程序与个人数据)。旧源码安装目录仅适用于维护脚本，不能当作DMG默认路径。

## 程序代码怎样分层

运行时代码位于 `src/prompt_hub`，个人资料不保存在源码目录。P2 重构遵循“公开入口稳定、内部按职责拆分”：

- `api.py` 负责建立应用并组合各领域路由；
- `web.py` 只读取包内主页面资源、组装各功能页并处理设备名称转义；
- `web_assets/index.html`、`base.css`、`base.js` 分别保存主页面结构、样式和交互；
- `creative_web.py` 只组装 `web_assets/creative.css` 与 `creative.js`；其他功能页继续拥有各自规模可控的页面片段；
- `dataset_curation.py` 保留数据集审核 facade，状态记录、打标/VLM 作业和冻结导出分别位于 `dataset_curation_records.py`、`dataset_curation_jobs.py` 与 `dataset_curation_export.py`；
- `remote_nodes.py` 保留设备与任务桥 facade，LoRA/底模清单和安全校验分别位于 `remote_catalogs.py` 与 `remote_nodes_support.py`；
- `database.py` 保留提示词与来源仓储，OC Manager 仓储和 schema/helper 分别位于 `database_oc.py` 与 `database_support.py`；
- Windows Worker 开发源码位于 `windows_worker_support.py`、`windows_worker_core.py` 与 `windows_worker.py`，发行构建器会确定性合成单文件 `prompt_hub_worker.py`，普通用户部署方式不变。

这种拆分不改变页面 URL、API、SQLite schema、SMB 目录和 Worker 协议。安装包必须包含 `web_assets`，否则应用应在启动时直接报缺失资源，而不是返回残缺页面。自动生成的 Windows Worker 单文件不作为开发源码维护，并由逐字节生成测试约束。
