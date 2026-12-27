# Soda Prompt Hub

在一个本地工作台里整理参考图和提示词，用 ComfyUI、NovelAI 或 Agent 创作，再把选中的作品做成训练集。

**[下载 Windows 桌面版 1.4.0](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/Soda-Prompt-Hub-Desktop-1.4.0-Setup.exe)** · [macOS](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/Soda-Prompt-Hub-1.4.0-macOS-arm64.dmg) · [Linux 实验版](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/soda-prompt-hub-linux-x86_64-1.4.0-20261227.tar.gz) · [全部文件与更新说明](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.0)

[第一次安装](#第一次安装) · [导入训练图](#导入训练图) · [批量打标](#批量打标) · [审核与导出](#审核与导出) · [创作台与提示词库](#创作台与提示词库) · [文档导航](#文档导航)

![林翩翩的角色训练集。左侧按状态筛选，中间挑选 8 张图片，右侧检查当前图片](docs/images/1.4/dataset.png)

这里用**林翩翩**的 8 张训练图，演示怎样从一组图片得到可用的训练包。跟着做时，准备几张自己的插画就行。打标全程在本机 CPU 上完成，无需单独配置显卡、ComfyUI 或付费 API。点击工作台截图可放大查看。

## 第一次安装

### 从 GitHub 找到安装包

1. 打开[仓库首页](https://github.com/cOkieeman/soda-prompt-hub)，点击右侧的 **[Releases](https://github.com/cOkieeman/soda-prompt-hub/releases)** 标题。手机上可以直接点这里的链接。
2. 找到 **[Soda Prompt Hub 1.4.0 · Windows / macOS / Linux](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.0)**。这一版标为 `Pre-release`，侧栏的绿色 `Latest` 可能指向较早的版本。
3. Windows 10／11 x64 单机用户，打开「下载」表格，点第一行的 [`Soda-Prompt-Hub-Desktop-1.4.0-Setup.exe`](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/Soda-Prompt-Hub-Desktop-1.4.0-Setup.exe)。它已包含本机 Worker、Python、Node、Git 和 CPU 打标依赖。`Code → Download ZIP` 下载的是源码。

| 点击 Releases 标题 | 在 1.4.0 发行页按系统选文件 |
| --- | --- |
| [![GitHub 仓库右侧的 Releases 标题和旧版 Latest 链接](docs/images/1.4/github-releases.png)](https://github.com/cOkieeman/soda-prompt-hub/releases) | [![发行页下载表，第一行为 Windows Desktop，第二行为独立 Worker](docs/images/1.4/github-downloads.png)](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.0) |

升级前备份个人资料并退出旧版。Windows 安装器尚未签名，Mac 包尚未公证，请先核对 [SHA256SUMS.txt](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/SHA256SUMS.txt)。另一台 Windows 电脑负责计算时才需要另装 [Compute Worker](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/Soda-Compute-Worker-1.4.0-Setup.exe)。[其他平台与安装步骤](docs/QUICK_START.md)

### 打开工作台，装好第一个打标模型

1. 运行 Desktop 安装器，完成后从开始菜单打开 **Soda Prompt Hub**。等启动器显示「本机工作台已经准备好」，点[「打开工作台」](docs/images/1.4/windows-launcher.png)。默认本机地址是 `http://127.0.0.1:8777/`。
2. 首次弹出「选择需要的本地模型」时，勾选 **WD14 · 二次元打标**，点「下载所选模型」。如果已经点过「稍后再说」，从 **设置 → 设备连接 → 管理模型** 进入，点对应卡片的「下载并安装」。
3. 等卡片显示 **可用**，并提示「文件校验和本机推理自检通过」。只想整理图片或写提示词，可以跳过下载。

![WD14 安装完毕，状态为可用，本机推理自检通过](docs/images/1.4/wd14-ready.png)

<details><summary>三栏怎么调，跳过的新手引导在哪里重看？</summary>

第一次进入创作台会有五步引导。可以跳过，以后从「设置 → 新手引导」重看。拖动分隔线调节栏宽，用顶栏按钮收起侧栏或切换「专注」。每页分别记住布局，点「恢复默认」可重置。右上角「设置」可以切换深浅色、字体、字号和语言。

![五步引导的第一步，三个创作入口和跳过按钮](docs/images/1.4/quick-tour.png)

</details>

## 导入训练图

1. 打开 **画廊 → 本地画廊 → 全部**，展开「添加图片与目录」。在右侧点「选择文件」，选好图片，分类选「我的作品」，点「添加图片」。如果图片已按文件夹整理，左侧「映射已有目录」可以保留原文件的位置。

![右侧一次选入 8 个文件，左侧也可以登记现有目录](docs/images/1.4/gallery-import.png)

2. 回到图片列表，勾选缩略图下方的复选框，或点「选取本页」。确认数量，点 **加入数据集**，展开[「创建新数据集」](docs/images/1.4/new-dataset.png)，填写名称，训练目标选 **Anima**，再点「加入」和「打开数据集」。
3. 在 **图片与挑选** 里点「查重」，再逐张「采用」或「淘汰」。本例的 8 张已经挑好，直接点「全部采用」。看到「8 张图片，8 张已采用」，就和本文开头的画面一致了。

## 批量打标

1. 点顶部的 **打标器**，找到刚建好的项目，点「打开打标器」。
2. 展开 **打标设置**，把「标注方式」改成 **WD14 CPU**。
3. 左侧点「全选待标注图片」，核对「本次批量打标」的数量，再点右上角的 **开始批量打标（已选 8 张）**。

![开始前左上角显示已打标 0、未打标 8，打标设置选中 WD14 CPU](docs/images/1.4/tagger-start.png)

**运行中**　下图已经完成 2 张，正在标注第 3 张。左侧的「已打标」和「未打标」随任务更新，底部显示进度，右下角可以展开任务详情。切走页面后，也可以回到 **数据集 → 任务与记录** 查看结果。

![WD14 正在标注第 3 张，已打标 2，未打标 6，右下角显示 2 / 8 和 25%](docs/images/1.4/tagger-progress.png)

## 审核与导出

**已打标 8，未打标 0** 表示 8 张图都有了草稿。缩略图下面仍会写「待审核」。点左侧缩略图，核对中间的原图和右侧的「详细描述」「全图 tags」。

「书房侧影」里，林翩翩手里确实拿着书。WD14 却给「窗边」也加了同样的标签。在「窗边」的「全图 tags」中，点标签旁的 × 删掉 `book` 和 `holding_book`，再从「详细描述」里删掉相同的词。**这两处要分别检查。** 这次还去掉了两个互相矛盾的眼睛颜色标签和一个不准确的窗形标签，最终保留 39 个标签。

<details><summary>展开对照「窗边」修改前的标注草稿</summary>

![自动打标后有 8 份草稿，窗边仍为待审核，右侧显示 44 个候选标签](docs/images/1.4/tagger-draft.png)

</details>

核对完一张，勾选 **已逐图审核并确认**，点 **保存标注**。左侧会变成「已确认」。逐张处理完后，这组图的 8 个缩略图都显示「已确认」。

![窗边审核后保留 39 个标签，下方已勾选确认，左侧 8 张图片均为已确认](docs/images/1.4/tagger-reviewed.png)

回到 **数据集 → 打开 → 导出**。先对照右栏「已采用 8 张，其中 8 张标注已确认」。**只要还有一张已采用的图没确认，就无法创建交付包。** 回到「标注与审核」补齐，或在「图片与挑选」中对不需要的图点「淘汰」。

标注格式选 **JSON 与 TXT**，点「创建交付包」，再点「下载交付包 · 8 张图片」。解压后，`images/` 里每张图都配有同名的 `.txt` 和 `.json`，根目录的 `manifest.json` 记录本次导出。已有标注的训练集也能从「导入同名 TXT / JSON 标注」开始审核。

![Anima 项目导出页面，右侧采用与确认数量一致，左下方有交付包下载链接](docs/images/1.4/export.png)

<details><summary>需要物件框、关系或 MOSS 原生格式</summary>

选择 PixAI + KohakuGBC 前，先按[可选模型说明](docs/OPTIONAL_MODELS.md)安装模型并配置视觉 API。在打标器里用「新增框线」标记物件，拖动框线调整位置。下图的柏树和麦田是手工标注示例。MOSS 项目选「MOSS 原生 GBC + JSON + TXT」可导出 KohakuMossTrainer 数据集和配置。

![麦田与柏树的两个手工物件框，右侧为全图描述、标签及物件编辑区](docs/images/1.4/region-editor.png)

</details>

## 创作台与提示词库

**提示词库**　点卡片看详情，点「放入『前缀』槽」加入组合，也可直接点卡片上的「＋ 前缀」。右边可以调整目标槽位和语法，选「追加」或「替换」，再点「按槽位发到 ComfyUI 创作台」。从「设置 → 资料管理」接入自己的词库，或看 [Soda-Wildcards 用法](docs/STYLE_SOURCES.md#soda-wildcards)。

![浅色主题下的提示词库，将麦田与柏树的示例词条放入右侧前缀槽](docs/images/1.4/prompt-library.png)

**多图反推**　展开创作台的「反推」，添加两张图，给不同栏位指定参考图。下图用海浪作场景参考，用油画作画风参考。选择已接入的视觉模型，按需点「全部栏位」或「只取画风」，再点「反推提示词」。得到结果后可以「追加到正文」或「分栏套用」。

| 场景取自《神奈川冲浪里》 | 画风取自《麦田与柏树》 |
| --- | --- |
| ![场景栏选择神奈川冲浪里](docs/images/1.4/reverse-scene.png) | ![画风栏选择麦田与柏树](docs/images/1.4/reverse-style.png) |

| 创作入口 | 第一次怎样用 |
| --- | --- |
| ComfyUI 工作流 | 启动自己的 ComfyUI，核对地址和所需节点、模型。点「导入工作流」选择 API 格式 JSON，填写主题、正文、负面词与后缀，核对[成图节点](docs/WORKFLOWS.md#studio-成图节点与输出目录)再点「生成」。手写、Wildcard 和 Raffle 可在「随机词与批次」选择。 |
| NovelAI | 点「登录 NovelAI」，选好账号或第三方图片连接，打开[「NovelAI 出图参数」](docs/images/1.4/novelai-settings.png)选择模型和采样参数。左侧可添加角色、图生图、局部重绘、风格迁移和精准参考。 |
| 插件／Agent | 从[对话页](docs/images/1.4/agent.png)点「管理连接」，填写接口地址与密钥，拉取模型，勾选后保存。选聊天模型，按需加入参考图和预设。调用生图工具还需单独配置图片服务。 |

**画廊**　回看成图和可读取的生成记录，点「送到创作台」继续调整。想按作者找参考，打开「在线画廊」，在「画师采集」输入画师名或主页，核对账号后点「探测新作」。详见[画师采集与联合打标](docs/ARTIST_PIPELINE.md)。

## 文档导航

| 需要了解的内容 | 文档 |
| --- | --- |
| 安装、升级、启动器与排错 | [快速开始](docs/QUICK_START.md) · [安装说明](docs/COMMERCIAL_RELEASE.md) · [故障处理](docs/TROUBLESHOOTING.md) |
| 出图、素材与数据集操作 | [核心工作流](docs/WORKFLOWS.md) · [创作辅助](docs/CREATIVE_AI_GUIDE.md) · [详细使用手册](docs/USER_MANUAL_DRAFT.md) |
| 资料来源与可选模型 | [画风来源](docs/STYLE_SOURCES.md) · [画师采集与联合打标](docs/ARTIST_PIPELINE.md) · [模型下载](docs/OPTIONAL_MODELS.md) |
| 其他平台与多机连接 | [Mac 使用](docs/MAC_GUIDE.md) · [Windows Worker](docs/WINDOWS_WORKER.md) · [Linux 实验性支持](docs/linux/README.md) · [文件与设备关系](docs/ARCHITECTURE.md) |
| 版本、产品与开发 | [版本体系](docs/RELEASES.md) · [Desktop 计划](docs/DESKTOP_PRODUCT_PLAN.md) · [界面规格](docs/DESKTOP_UI_SPEC.md) · [开发计划](DEVELOPMENT_PLAN.md) |

## 从源码运行

```bash
git clone --branch v1.4.0 https://github.com/cOkieeman/soda-prompt-hub.git
cd soda-prompt-hub
uv sync --locked
uv run --no-sync prompt-hub serve --host 127.0.0.1 --port 8765
```

打开 `http://127.0.0.1:8765/`。`PROMPT_HUB_LIBRARY_ROOT` 和 `PROMPT_HUB_MODELS_ROOT` 分别指定资料与模型目录。源码版的打标与 MOSS 导出环境见[可选依赖](docs/OPTIONAL_MODELS.md)。

## 许可证与示例素材

代码采用 [MIT License](LICENSE)。图片、提示词、模型和数据集的使用权由各自来源决定。林翩翩训练图仅用于界面演示，仓库不附训练原图或权重。工作台截图来自 1.4.0 独立示例库，启动器使用随包提供的就绪预览。

提示词库和物件框示例使用大都会艺术博物馆开放的公共领域作品，包括[麦田与柏树](https://www.metmuseum.org/art/collection/search/436535)、[神奈川冲浪里](https://www.metmuseum.org/art/collection/search/45434)、[柏树](https://www.metmuseum.org/art/collection/search/437980)、[鸢尾花](https://www.metmuseum.org/art/collection/search/436528)、[戴草帽的自画像](https://www.metmuseum.org/art/collection/search/436532)、[玫瑰](https://www.metmuseum.org/art/collection/search/436534)、[花园里的莫奈一家](https://www.metmuseum.org/art/collection/search/436965)和[摇篮曲](https://www.metmuseum.org/art/collection/search/437984)。
