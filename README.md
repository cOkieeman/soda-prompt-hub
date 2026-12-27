# Soda Prompt Hub

Soda Prompt Hub 是个本地画图工作台。平时用它收参考图、攒提示词，接上 ComfyUI、NovelAI 或 Agent 就能出图。要做训练集，也可以直接从画廊里挑图、打标。

**[下载 Windows 桌面版 1.4.0](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/Soda-Prompt-Hub-Desktop-1.4.0-Setup.exe)** · [macOS](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/Soda-Prompt-Hub-1.4.0-macOS-arm64.dmg) · [Linux 实验版](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/soda-prompt-hub-linux-x86_64-1.4.0-20261227.tar.gz) · [全部文件与更新说明](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.0)

[第一次安装](#第一次安装) · [导入训练图](#导入训练图) · [批量打标](#批量打标) · [审核与导出](#审核与导出) · [创作台与提示词库](#创作台与提示词库) · [文档导航](#文档导航)

![林翩翩的角色训练集。左侧按状态筛选，中间挑选 8 张图片，右侧检查当前图片](docs/images/1.4/dataset.png)

下面用林翩翩的 8 张插画演示怎么做一份训练集。想跟着试，挑几张自己的图就行。这次打标只用本机 CPU，不需要显卡、ComfyUI 或付费 API。

## 第一次安装

### 从 GitHub 找到安装包

1. 打开[仓库首页](https://github.com/cOkieeman/soda-prompt-hub)，点右侧的 [Releases](https://github.com/cOkieeman/soda-prompt-hub/releases)。
2. 进入 [Soda Prompt Hub 1.4.0 · Windows / macOS / Linux](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.0)。1.4.0 标着 `Pre-release`，侧栏绿色的 `Latest` 可能仍指向旧版。
3. Windows 10／11 x64 单机用户在「下载」表第一行下载 [`Soda-Prompt-Hub-Desktop-1.4.0-Setup.exe`](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/Soda-Prompt-Hub-Desktop-1.4.0-Setup.exe)，内含本机 Worker、Python、Node、Git 和 CPU 打标依赖。页面顶部的 `Code → Download ZIP` 只是源码包。

| 点开 Releases 标题 | 在 1.4.0 发行页按系统选文件 |
| --- | --- |
| [![GitHub 仓库右侧的 Releases 标题和旧版 Latest 链接](docs/images/1.4/github-releases.png)](https://github.com/cOkieeman/soda-prompt-hub/releases) | [![发行页下载表，第一行为 Windows Desktop，第二行为独立 Worker](docs/images/1.4/github-downloads.png)](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.0) |

升级前先备份个人资料并退出旧版。Windows 安装器尚未签名，Mac 包尚未公证，安装前对照 [SHA256SUMS.txt](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/SHA256SUMS.txt) 校验。如果用另一台 Windows 电脑做计算，再到那台电脑上装 [Compute Worker](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/Soda-Compute-Worker-1.4.0-Setup.exe)。[Mac 和 Linux 安装步骤](docs/QUICK_START.md)。

### 打开工作台，装好第一个打标模型

1. 运行 Desktop 安装器，完成后从开始菜单启动 Soda Prompt Hub。待启动器显示「本机工作台已经准备好」，点[「打开工作台」](docs/images/1.4/windows-launcher.png)，浏览器默认打开 `http://127.0.0.1:8777/`。
2. 首次弹出「选择需要的本地模型」时，勾选「WD14 · 二次元打标」并点「下载所选模型」。如果先点了「稍后再说」，之后可在「设置 → 设备连接 → 管理模型」里点「下载并安装」。
3. 看到「可用」和「文件校验和本机推理自检通过」，WD14 就装好了。只整理图片或写提示词，可以跳过这步。

![WD14 安装完毕，状态为可用，本机推理自检通过](docs/images/1.4/wd14-ready.png)

<details><summary>三栏怎么调，跳过的新手引导在哪里重看？</summary>

首次进创作台有五步引导，跳过后可在「设置 → 新手引导」重看。拖动分隔线可以调栏宽，顶栏可收起侧栏或切到「专注」。各页布局独立保存，点「恢复默认」还原。深浅色、字体、字号和语言在右上角「设置」里改。

![五步引导的第一步，三个创作入口和跳过按钮](docs/images/1.4/quick-tour.png)

</details>

## 导入训练图

1. 进入「画廊 → 本地画廊 → 全部」，点「添加图片与目录」。右侧点「选择文件」挑图，分类选「我的作品」，点「添加图片」。图片已在本地按目录分好时，用左侧「映射已有目录」直接关联，不改动原文件位置。

![右侧一次选入 8 个文件，左侧也可以登记现有目录](docs/images/1.4/gallery-import.png)

2. 回到列表勾选图片，或点「选取本页」。核对数量后点「加入数据集」，展开[「创建新数据集」](docs/images/1.4/new-dataset.png)填名称，训练目标选 Anima，再点「加入」和「打开数据集」。
3. 在「图片与挑选」里先点「查重」，再逐张选「采用」或「淘汰」。这 8 张已经挑过了，直接点「全部采用」，状态变为「8 张图片，8 张已采用」。

## 批量打标

1. 点顶部「打标器」，找到刚建好的项目，点「打开打标器」。
2. 展开「打标设置」，将「标注方式」改为 WD14 CPU。
3. 左侧点「全选待标注图片」，核对「本次批量打标」数量，点右上角「开始批量打标（已选 8 张）」。

![开始前左上角显示已打标 0、未打标 8，打标设置选中 WD14 CPU](docs/images/1.4/tagger-start.png)

图里前 2 张已经标好，正在标第 3 张。左侧的「已打标」和「未打标」会跟着变，点右下角可以看任务详情。中途切到别的页面，打标仍会继续，回来后去「数据集 → 任务与记录」看结果。

![WD14 正在标注第 3 张，已打标 2，未打标 6，右下角显示 2 / 8 和 25%](docs/images/1.4/tagger-progress.png)

## 审核与导出

看到「已打标 8，未打标 0」，说明 8 张图都有了草稿，缩略图下方仍是「待审核」。点左侧缩略图，对照原图检查右侧的「详细描述」和「全图 tags」。

看「书房侧影」和「窗边」这两张。林翩翩只在书房那张里拿着书，WD14 却给两张都加了 `book` 和 `holding_book`。选中「窗边」，点「全图 tags」里这两个标签旁的 ×，再把「详细描述」里残留的两个词删掉。这张图还有两个互相矛盾的瞳色标签，窗形也标错了。去掉这 5 个误标，44 个标签还剩 39 个。

<details><summary>展开对照「窗边」修改前的标注草稿</summary>

![自动打标后有 8 份草稿，窗边仍为待审核，右侧显示 44 个候选标签](docs/images/1.4/tagger-draft.png)

</details>

每核对完一张，勾选「已逐图审核并确认」，点「保存标注」。左侧缩略图下方就会从「待审核」变成「已确认」。

![窗边审核后保留 39 个标签，下方已勾选确认，左侧 8 张图片均为已确认](docs/images/1.4/tagger-reviewed.png)

回到「数据集 → 打开 → 导出」，看右栏的两个数。这里是「已采用 8 张，其中 8 张标注已确认」。两个数对不上就无法导出。回「标注与审核」补齐漏掉的图，或在「图片与挑选」里对不打算用的图点「淘汰」。

训练要用另外的工具，导出格式按训练器的要求选。这里选「JSON 与 TXT」，点「创建交付包」，再点「下载交付包 · 8 张图片」。解压后，`images/` 下每张图配有同名 `.txt` 和 `.json`，根目录的 `manifest.json` 记录本次导出。已有标注的数据集，也可从「导入同名 TXT / JSON 标注」导入后继续审核。

![Anima 项目导出页面，右侧采用与确认数量一致，左下方有交付包下载链接](docs/images/1.4/export.png)

<details><summary>需要物件框、关系或 MOSS 原生格式</summary>

使用 PixAI + KohakuGBC 前，先按[可选模型说明](docs/OPTIONAL_MODELS.md)装好模型并配好视觉 API。在打标器里点「新增框线」圈出物件，拖动可调位置，下图为麦田与柏树的手工标注示例。MOSS 项目选「MOSS 原生 GBC + JSON + TXT」，可导出 KohakuMossTrainer 数据集与配置。

![麦田与柏树的两个手工物件框，右侧为全图描述、标签及物件编辑区](docs/images/1.4/region-editor.png)

</details>

## 创作台与提示词库

攒词条和组合提示词都在「提示词库」。点卡片看详情，点「放入『前缀』槽」或卡片上的「＋ 前缀」加入组合。右侧可改目标槽位和语法，选「追加」或「替换」，配好后点「按槽位发到 ComfyUI 创作台」。自己的词库可以在「设置 → 资料管理」里接入，Wildcard 写法见 [Soda-Wildcards 用法](docs/STYLE_SOURCES.md#soda-wildcards)。

![浅色主题下的提示词库，将麦田与柏树的示例词条放入右侧前缀槽](docs/images/1.4/prompt-library.png)

在创作台展开「反推」，可以添加多张参考图，给不同栏位分别指定来源。下面的示例用了两张图，场景取自海浪，画风取自油画。选好已接入的视觉模型，按需点「全部栏位」或「只取画风」，点「反推提示词」，出结果后点「追加到正文」或「分栏套用」。

| 场景取自《神奈川冲浪里》 | 画风取自《麦田与柏树》 |
| --- | --- |
| ![场景栏选择神奈川冲浪里](docs/images/1.4/reverse-scene.png) | ![画风栏选择麦田与柏树](docs/images/1.4/reverse-style.png) |

| 创作入口 | 第一次怎样用 |
| --- | --- |
| ComfyUI 工作流 | 先启动 ComfyUI，确认地址、节点和模型齐全。点「导入工作流」选 API 格式 JSON，填写主题、正文、负面词和后缀，核对[成图节点](docs/WORKFLOWS.md#studio-成图节点与输出目录)后点「生成」。手写、Wildcard 与 Raffle 在「随机词与批次」里选。 |
| NovelAI | 点「登录 NovelAI」，选好账号或第三方图片连接，打开[「NovelAI 出图参数」](docs/images/1.4/novelai-settings.png)配置模型与采样参数。左侧支持角色、图生图、局部重绘、风格迁移和精准参考。 |
| 插件／Agent | 在[对话页](docs/images/1.4/agent.png)点「管理连接」，填写接口地址和密钥，拉取模型后勾选保存。选好聊天模型，按需添加参考图和预设，调用生图工具需另配图片服务。 |

出图后去「画廊」看图和生成记录。想接着改上次那张，点「送到创作台」。按作者找参考时，进「在线画廊」的「画师采集」，输入画师名或主页，核对账号后点「探测新作」，详见[画师采集与联合打标](docs/ARTIST_PIPELINE.md)。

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

启动后打开 `http://127.0.0.1:8765/`。资料目录与模型目录可分别通过 `PROMPT_HUB_LIBRARY_ROOT`、`PROMPT_HUB_MODELS_ROOT` 指定。如需在源码版里使用打标和 MOSS 导出，按[可选依赖](docs/OPTIONAL_MODELS.md)配置环境。

## 许可证与示例素材

代码采用 [MIT License](LICENSE) 开源，图片、提示词、模型和数据集的授权以各自来源为准。林翩翩训练图仅用于界面演示，仓库不含训练原图与模型权重。工作台截图取自 1.4.0 独立示例库，启动器界面为随包提供的就绪预览。

提示词库与物件框示例来自大都会艺术博物馆公共领域藏品，包括[麦田与柏树](https://www.metmuseum.org/art/collection/search/436535)、[神奈川冲浪里](https://www.metmuseum.org/art/collection/search/45434)、[柏树](https://www.metmuseum.org/art/collection/search/437980)、[鸢尾花](https://www.metmuseum.org/art/collection/search/436528)、[戴草帽的自画像](https://www.metmuseum.org/art/collection/search/436532)、[玫瑰](https://www.metmuseum.org/art/collection/search/436534)、[花园里的莫奈一家](https://www.metmuseum.org/art/collection/search/436965)和[摇篮曲](https://www.metmuseum.org/art/collection/search/437984)。
