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

运行时代码放在 `src/prompt_hub`。应用在 `api.py` 里创建共享服务、注册后台任务并按顺序挂载路由。提示词检索与收藏、项目编辑与结果审核、角色、媒体和标签接口分别由 `library_routes.py`、`creative_routes.py`、`oc_routes.py`、`media_routes.py` 和 `tag_locale_routes.py` 维护。

### 页面与静态资源

`web.py` 在启动时把包内资源填入 `web_assets/index.html`，请求到来后再填入使用模式和已转义的设备名称。各页的 `*_web.py` 保留 HTML、样式和脚本常量。改页面时，先找 `web_assets` 中同名的 HTML、CSS 和 JavaScript。设备页还会插入配对说明，模型服务的默认地址由 Python 提供。

较大的入口用独占一行的 `/* @include studio/drafts.js */` 标注加载顺序。路径相对于 `web_assets`，只展开一层。片段使用与入口相同的脚本作用域。新增功能时把完整函数放在对应目录，在入口显式引用一次。无需 npm 构建，浏览器不会发起额外请求。

| 入口 | 相关目录 | 维护内容 |
| --- | --- | --- |
| `soda_atelier.css` | `atelier/` | 全站与各页样式，按入口顺序参与层叠 |
| `base.js` | `shell/` | 导航、资料源、归档搜索和同步 |
| `studio.js` | `studio/` | 草稿、工作流、任务、打标、LoRA 与事件注册 |
| `creative.js` | `creative/` | 项目、结果、工作流、角色和场景 |
| `creation_canvas.js` | `canvas/` | 创作编辑器、参考图和反推 |
| `library.js` | `library/` | 选取、配方和详情 |
| `i18n.js` | `locale/` | 词条、匹配规则和简繁转换 |

用 `web_resources.read_web_asset` 读取展开后的内容。Node 测试使用 `tests/web-assets.cjs`。如果修改引用语法，两边要一起更新。发布时递归收录整个 `web_assets` 目录。资源装配、界面行为和发布包检查分别见 `test_web_shell.py`、`test_workbench_interactions.py` 与 `test_packaging_audit.py`。

### 存储与计算

- `studio_store.py` 管理项目与图像记录，`studio_recipe.py` 处理参数默认值、旧版本迁移与校验。
- `gallery.py` 管理画廊事务与扫描，文件读取和像素核对见 `gallery_files.py`，筛选与记录展示见 `gallery_records.py`。
- `generation_evidence.py` 汇总生成记录。节点定义、图遍历、LoRA 使用判断分别见 `generation_schemas.py`、`generation_graph.py` 和 `generation_loras.py`。
- `dataset_workspace.py` 管理目录和导入，`dataset_scan.py` 处理图像检查及重复分组。创作台复用同一套图像指纹算法。
- `local_model.py` 负责模型请求，`local_model_payloads.py` 处理图像编码、返回内容校验及描述约束。
- `dataset_curation.py` 保留数据集审核 facade，状态记录、打标/VLM 作业和冻结导出分别位于 `dataset_curation_records.py`、`dataset_curation_jobs.py` 与 `dataset_curation_export.py`；
- `remote_nodes.py` 保留设备与任务桥 facade，LoRA/底模清单和安全校验分别位于 `remote_catalogs.py` 与 `remote_nodes_support.py`；
- `database.py` 保留提示词与来源仓储，OC Manager 仓储和 schema/helper 分别位于 `database_oc.py` 与 `database_support.py`；
- Windows Worker 开发源码位于 `windows_worker_support.py`、`windows_worker_core.py` 与 `windows_worker.py`，发行构建器会确定性合成单文件 `prompt_hub_worker.py`，普通用户部署方式不变。

页面 URL、API、SQLite 表结构、SMB 目录和 Worker 协议保持兼容。修改 Windows Worker 时编辑开发源码，由构建器生成单文件发行物，并用逐字节比对测试验证。
