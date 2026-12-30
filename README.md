# Soda Prompt Hub

Soda Prompt Hub 是个本地画图工作台。可以在这里攒提示词、收参考图，接上 ComfyUI 或 NovelAI 出图。想练 LoRA 时，从画廊里挑图，打标、改词，再把训练集交给训练器。

**[下载 Windows 桌面版 1.4.1](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.1/Soda-Prompt-Hub-Desktop-1.4.1-Setup.exe)** · [macOS](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/Soda-Prompt-Hub-1.4.0-macOS-arm64.dmg) · [Linux 实验版](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/soda-prompt-hub-linux-x86_64-1.4.0-20261227.tar.gz) · [全部文件与更新说明](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.1)

[界面预览](#界面预览) · [下载安装](#下载安装) · [第一次出图](#第一次出图) · [整理提示词和参考图](#整理提示词和参考图) · [制作训练集](#制作训练集) · [常见问题与文档](#常见问题与文档) · [关于这个项目](#关于这个项目)

## 界面预览

这张「海边汽水店」是我用创作台接本机 ComfyUI 画的。左边写画面，中间看图，右边能翻之前的结果。

![创作台用 Anima 生成的海边汽水店，窗台上趴着一只橘猫，旁边是一杯柠檬汽水](docs/images/1.4/studio-anima.png)

| [画廊 · 找回这张图用过的词](#第一次出图) | [提示词库 · 搭配画风](#整理提示词和参考图) | [打标器 · 检查自动标注](#制作训练集) |
| --- | --- | --- |
| [![画廊里这张图的生成资料](docs/images/1.4/gallery-anima.png)](docs/images/1.4/gallery-anima.png) | [![浅色主题的提示词库](docs/images/1.4/prompt-library.png)](docs/images/1.4/prompt-library.png) | [![对照原图逐个改标签](docs/images/1.4/tagger-reviewed.png)](docs/images/1.4/tagger-reviewed.png) |

## 下载安装

1. 打开 [Windows 1.4.1](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.1)，首次安装选文件名以 `-Setup.exe` 结尾的完整安装包。已安装 1.4.0 的用户可在启动器点「检查更新」。没有该按钮时，用[小型升级程序](docs/WINDOWS_UPDATES.md#如何升级)。
2. Windows 10／11 x64 选 [`Soda-Prompt-Hub-Desktop-1.4.1-Setup.exe`](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.1/Soda-Prompt-Hub-Desktop-1.4.1-Setup.exe)，单机装这一份就够了。`Code → Download ZIP` 下载的是源码。Apple Silicon Mac、Linux x86_64 和双机用户看[快速开始](docs/QUICK_START.md)。

| 点开 Releases 标题 | 选择 Windows 完整安装包（旧版截图仅示意入口） |
| --- | --- |
| [![GitHub 仓库右侧的 Releases 标题和旧版 Latest 链接](docs/images/1.4/github-releases.png)](https://github.com/cOkieeman/soda-prompt-hub/releases) | [![发行页下载表，第一行为 Windows Desktop，第二行为独立 Worker](docs/images/1.4/github-downloads.png)](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.1) |

3. 使用完整安装包覆盖安装前，请先备份资料并退出旧版。Windows 安装器还没签名，Mac 包也还没公证。安装前先对照 [Windows 安装包校验值](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.1/SHA256SUMS.txt) 或 [其他平台校验值](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/SHA256SUMS.txt) 校验。
4. 从 Windows 开始菜单启动 Soda Prompt Hub。等启动器显示「本机工作台已经准备好」，点[「打开工作台」](docs/images/1.4/windows-launcher.png)，浏览器会打开 `http://127.0.0.1:8777/`。
5. 第一次打开会有[五步引导](docs/images/1.4/quick-tour.png)，可以跳过，以后在「设置 → 新手引导」里重看。左右栏都能拖动、收起，每一页都会单独记住布局。

手头已经有图，想先做训练集的话，可以直接从[导入训练图](#导入训练图)开始。整理图库和用 WD14 打标只用本机 CPU 就能跑。

## 第一次出图

下面用 Anima 画一只趴在汽水店窗台上打盹的橘猫。先启动自己的 ComfyUI，确保能打开它的网页。安装包里没有 ComfyUI 和生图模型。

1. 打开[海边汽水店工作流](docs/examples/anima-lemon-soda.json)，点 GitHub 文件右上角的「Download raw file」。先备好[示例用的三个模型文件](docs/WORKFLOWS.md#先核对模型)，也可以用自己的 API 格式工作流。
2. 在「创作台 → ComfyUI 工作流」点「导入工作流」，选刚才下载的 JSON。展开左下方「工作流与参考」，把「ComfyUI 地址」填成前面能打开的那个网址。这次用的是 `http://127.0.0.1:8190`。
3. 在「高级工作流设置 → [更多节点参数](docs/images/1.4/workflow-values.png)」里核对三个模型的相对路径。选「随机词与批次 → 手写」，检查正负面词和尺寸。出图种子填 `27122026` 并锁定，底栏设 34 步、CFG 4、数量 1。这张没挂 LoRA。
4. 点「生成」，等底部出现「已出图，图片已加入画廊」。点「前往画廊」，选中这张图，再点「查看详情」。

![画廊详情，右边记录了这张图的主题、正文、负面词、模型和种子 27122026](docs/images/1.4/gallery-anima.png)

想换个场景画，先存好手头的草稿，再点右下角「发送到创作台」。这个操作会替换当前提示词，留着画风、只改正文就行。如果想重画原图，记得再核对一下工作流、模型和种子。

想给自己的工作流加 LoRA，可以先[同步清单](docs/WORKFLOWS.md#模型与-lora)，再到「附加 LoRA」点「＋ 挑选 LoRA」。

其他创作入口见 [NovelAI 出图参数](docs/images/1.4/novelai-settings.png)或[插件／Agent 的接入步骤](docs/CREATIVE_AI_GUIDE.md)。调用外部服务时，提示词和上传的参考图会发给对应的服务方，也可能产生费用。

## 整理提示词和参考图

- 这次把**常用的画风词**存成了示例词条[「夏日水粉」](docs/WORKFLOWS.md#导入并出图)。在「提示词库」选「通用 / ComfyUI」，点卡片上的「＋ 前缀」，右侧选「追加」，再点「按槽位发到 ComfyUI 创作台」，这段词就会填进「主题与风格」。示例 JSON 里已经带了这段，跟着出图时不用再加一遍。
- 在**智能检索**里可以按文字查词条，装好 CLIP 并更新索引后还能以图搜图。「角色库」可以从 OC Manager 导入角色，查角色资料和存过的词。常用的随机词表见 [Soda-Wildcards](docs/STYLE_SOURCES.md#soda-wildcards)。
- 想收集**同一位画师的作品**，在「画廊 → 在线画廊 → 画师采集」填画师名或主页，核对账号后点「探测新作」。[画师采集说明](docs/ARTIST_PIPELINE.md)里有各站的登录方式。

<details><summary>想要第一张图里的海浪，第二张图里的笔触，怎么分别取？</summary>

在创作台展开「反推」，可以添加多张参考图，给不同栏位分别指定来源。下面用了两张图做示例，场景参考海浪，画风参考油画。选好已接入的视觉模型，按需要点「全部栏位」或「只取画风」，再点「反推提示词」，出结果后点「追加到正文」或「分栏套用」。

| 场景取自《神奈川冲浪里》 | 画风取自《麦田与柏树》 |
| --- | --- |
| ![场景栏选择神奈川冲浪里](docs/images/1.4/reverse-scene.png) | ![画风栏选择麦田与柏树](docs/images/1.4/reverse-style.png) |

</details>

## 制作训练集

下面用林翩翩的 8 张插画走一遍。你可以挑几张自己的图跟着做。打标用 WD14 CPU，第一次先在「选择需要的本地模型」里勾选「WD14 · 二次元打标」，点「下载所选模型」。如果之前跳过了，就去「设置 → 设备连接 → 管理模型」补装，等状态变成[「可用」](docs/images/1.4/wd14-ready.png)。

### 导入训练图

1. 进入「画廊 → 本地画廊 → 全部」，点「添加图片与目录」。右侧点「选择文件」挑图，分类选「我的作品」，点「添加图片」。如果图片本来就在硬盘里按目录分好了，直接用左侧的「映射已有目录」关联进来就行，不会改动原文件位置。

![右侧一次选入 8 个文件，左侧也可以登记现有目录](docs/images/1.4/gallery-import.png)

2. 回到列表勾选图片，或点「选取本页」。核对数量后点「加入数据集」，展开[「创建新数据集」](docs/images/1.4/new-dataset.png)填好名称，训练目标选 Anima，再点「加入」和「打开数据集」。
3. 在「图片与挑选」里先点「查重」，再逐张选「采用」或「淘汰」。这 8 张已经挑过了，直接点「全部采用」，状态会变成「8 张图片，8 张已采用」。

![林翩翩的角色训练集。左侧按状态筛选，中间挑选 8 张图片，右侧检查当前图片](docs/images/1.4/dataset.png)

### 批量打标

1. 点顶部「打标器」，找到刚建好的项目，点「打开打标器」。
2. 展开「打标设置」，把「标注方式」改成 WD14 CPU。
3. 左侧点「全选待标注图片」，核对「本次批量打标」数量，点右上角「开始批量打标（已选 8 张）」。

![开始前左上角显示已打标 0、未打标 8，打标设置选中 WD14 CPU](docs/images/1.4/tagger-start.png)

图里前 2 张已经标好，正在标第 3 张。左侧的「已打标」和「未打标」会跟着变，点右下角可以看任务详情。中途切到别的页面，后台也会接着标，回来去「数据集 → 任务与记录」看结果就行。

![WD14 正在标注第 3 张，已打标 2，未打标 6，右下角显示 2 / 8 和 25%](docs/images/1.4/tagger-progress.png)

### 审核与导出

看到「已打标 8，未打标 0」，说明 8 张图都有了草稿，这时缩略图下方还是「待审核」。点左侧缩略图，对照原图检查右侧的「详细描述」和「全图 tags」。

看「书房侧影」和「窗边」这两张。林翩翩只在书房那张里拿着书，WD14 却给两张都加了 `book` 和 `holding_book`。选中「窗边」，点「全图 tags」里这两个标签旁的 ×，再把「详细描述」里残留的两个词删掉。这张图还有两个互相矛盾的瞳色标签，窗形也标错了。去掉这 5 个误标，44 个标签还剩 39 个。

<details><summary>展开对照「窗边」修改前的标注草稿</summary>

![自动打标后有 8 份草稿，窗边仍为待审核，右侧显示 44 个候选标签](docs/images/1.4/tagger-draft.png)

</details>

每核对完一张，勾选「已逐图审核并确认」，点「保存标注」。左侧缩略图下方就会从「待审核」变成「已确认」。

![窗边审核后保留 39 个标签，下方已勾选确认，左侧 8 张图片均为已确认](docs/images/1.4/tagger-reviewed.png)

回到「数据集 → 打开 → 导出」，看右栏的两个数字。这里是「已采用 8 张，其中 8 张标注已确认」。两个数字对不上就导出不了，需要回「标注与审核」把漏掉的图补齐，或在「图片与挑选」里把不打算用的图点「淘汰」。

训练要用另外的工具，导出格式按训练器的要求选。这里选「JSON 与 TXT」，点「创建交付包」，再点「下载交付包 · 8 张图片」。解压后，`images/` 下每张图都配有同名 `.txt` 和 `.json`，根目录的 `manifest.json` 记录了这次导出的信息。手头要是有已经打好标的数据集，也能通过「导入同名 TXT / JSON 标注」导进来接着审。

![Anima 项目导出页面，右侧采用与确认数量一致，左下方有交付包下载链接](docs/images/1.4/export.png)

需要标注物件或关系，可以看[手工画框示例和 MOSS 导出步骤](docs/WORKFLOWS.md#物件框与-moss-导出)。

## 常见问题与文档

- **浏览器打不开工作台怎么办？** Windows 桌面版默认用 `8777`，Mac 和[源码示例](docs/QUICK_START.md#从源码运行)用 `8765`。先看启动器是否就绪。ComfyUI 有自己的地址，别填成工作台的端口。
- **ComfyUI 出图了，画廊里找不到？** 先核对[输出节点和共享输出目录](docs/WORKFLOWS.md#studio-成图节点与输出目录)，修好后重试接收这次的结果，免得又画一遍。
- **家里只有一台 Windows 电脑，也要装 Worker 吗？** 桌面版已经带了本机 Worker。只有打算让另一台 Windows 电脑负责计算，才需要单独安装 [Compute Worker](docs/WINDOWS_WORKER.md)。

| 需要了解的内容 | 文档 |
| --- | --- |
| 安装、升级、启动器与排错 | [快速开始](docs/QUICK_START.md) · [安装说明](docs/COMMERCIAL_RELEASE.md) · [故障处理](docs/TROUBLESHOOTING.md) |
| 出图、素材与数据集操作 | [核心工作流](docs/WORKFLOWS.md) · [创作辅助](docs/CREATIVE_AI_GUIDE.md) · [详细使用手册](docs/USER_MANUAL_DRAFT.md) |
| 资料来源与可选模型 | [画风来源](docs/STYLE_SOURCES.md) · [画师采集与联合打标](docs/ARTIST_PIPELINE.md) · [模型下载](docs/OPTIONAL_MODELS.md) |
| 其他平台与多机连接 | [Mac 使用](docs/MAC_GUIDE.md) · [Windows Worker](docs/WINDOWS_WORKER.md) · [Linux 实验性支持](docs/linux/README.md) · [文件与设备关系](docs/ARCHITECTURE.md) |
| 版本、产品与开发 | [Windows 程序更新](docs/WINDOWS_UPDATES.md) · [版本体系](docs/RELEASES.md) · [Desktop 计划](docs/DESKTOP_PRODUCT_PLAN.md) · [界面规格](docs/DESKTOP_UI_SPEC.md) · [开发计划](DEVELOPMENT_PLAN.md) |

## 关于这个项目

我常常是翻到一张旧图，才想起那次调出来的颜色很好看。可当时用了哪几个词，挂了哪个 LoRA，光看图又想不起来。做 Soda Prompt Hub，就是想让这些东西能跟着图一起留下来。下次想画的时候，翻到它，接着改。

代码采用 [MIT License](LICENSE) 开源，图片、提示词、模型和数据集的授权以各自来源为准。林翩翩训练图仅用于界面演示，仓库不含训练原图与模型权重。工作台截图取自 1.4.0 独立示例库，启动器界面为随包提供的就绪预览。

提示词库与物件框示例来自大都会艺术博物馆公共领域藏品，包括[麦田与柏树](https://www.metmuseum.org/art/collection/search/436535)、[神奈川冲浪里](https://www.metmuseum.org/art/collection/search/45434)、[柏树](https://www.metmuseum.org/art/collection/search/437980)、[鸢尾花](https://www.metmuseum.org/art/collection/search/436528)、[戴草帽的自画像](https://www.metmuseum.org/art/collection/search/436532)、[玫瑰](https://www.metmuseum.org/art/collection/search/436534)、[花园里的莫奈一家](https://www.metmuseum.org/art/collection/search/436965)和[摇篮曲](https://www.metmuseum.org/art/collection/search/437984)。
