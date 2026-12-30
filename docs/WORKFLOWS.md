# 核心工作流

想照着画一张图，先看[海边汽水店](#海边汽水店)。已有素材，可以从[整理训练集](#整理训练集)开始。安装和首次启动见[快速开始](QUICK_START.md)。

## 海边汽水店

这次用 Windows 桌面版 1.4.0 连接本机 ComfyUI，生成一张 1024 × 1024 的插画。下面的 [API 工作流](examples/anima-lemon-soda.json)保留了这次出图实际提交的 9 个节点和参数。点开后在 GitHub 文件页点「Download raw file」就能下载 JSON。

![创作台中的海边汽水店，左边是导入的工作流、尺寸和种子，右边是本批预览和历史](images/1.4/studio-anima.png)

### 先核对模型

工作流使用 Anima Aesthetic v1.1，没有附加 LoRA。以下三个文件由 ComfyUI 加载，需要自己先备好，并在 ComfyUI 里确认能正常选到。

| 节点 | 字段 | 示例文件 |
| --- | --- | --- |
| 1 · UNETLoader | `unet_name` | `anima-aesthetic-v1.1.safetensors` |
| 2 · CLIPLoader | `clip_name` | `qwen_3_06b_base.safetensors` |
| 3 · VAELoader | `vae_name` | `qwen_image_vae.safetensors` |

导入后展开「高级工作流设置 → 更多节点参数」，把表中三个字段改成自己 ComfyUI 下拉框里的相对路径。示例底模放在子目录中。假如你的模型就在搜索目录的最外层，`unet_name` 只填文件名就行。

<details><summary>展开看模型路径和采样参数在界面上的位置</summary>

![更多节点参数里的 unet_name、clip_name、vae_name、采样器和文件名前缀](images/1.4/workflow-values.png)

</details>

也可以在导入前用文本编辑器改 JSON。Windows 路径里的单个反斜杠在 JSON 中要写成 `\\`。第 9 个节点把成图保存到输出目录下的 `Anima` 文件夹，文件名前缀是 `SodaHub_LemonSoda`。

创作台可以导入 ComfyUI 普通保存的画布 JSON 和 API JSON。导入画布时会在本机展开子图，解析连线、变量和控件，跳过注释及已禁用的节点。多层存图目录会简化为底模目录加文件名前缀。原文件保持不变，导入不会出图。

导入后核对正文、负面词、尺寸和输出节点。若自定义节点没有保存足够的控件信息，提示会标出对应节点。可在装有这些插件的 ComfyUI 里打开原文件，导出 API 格式后再导入。出图电脑也要装好对应插件和模型。

### 导入并出图

1. 先在浏览器里打开自己的 ComfyUI，确认能正常访问。回到「创作台 → ComfyUI 工作流」，展开左侧「工作流与参考」，把实际访问的地址填入「ComfyUI 地址」。这次示例用的是 `http://127.0.0.1:8190`，Windows 桌面版工作台自身的地址是 `http://127.0.0.1:8777/`。
2. 点「导入工作流」，选中刚才下载的 JSON。示例会提示「已导入 9 个节点」，输出节点选「自动选择成图」或「保存成图 · #9」都可以。如果识别有误，展开「高级工作流设置」核对字段映射。
3. 在「随机词与批次」里选「手写」。如果导入前写过内容，先把想留下的词另存下来，再逐栏核对。示例里第 4 节点是正面词，第 5 节点是负面词。正面词已经包含画风，整段放在正文即可，不用重复填前缀。
4. 尺寸选 1024 × 1024，填好**出图种子** `27122026` 并锁定。抽词种子只管随机词。底栏点「参数」，检查步数 `34` 和 CFG `4`，数量选 1。采样器 `er_sde` 和调度器 `sgm_uniform` 在「高级工作流设置 → 更多节点参数」里。
5. 点「预览本批提示词」，确认右栏里的词和出图种子无误后，点一次「生成」，等底部提示「已出图，图片已加入画廊」即可。

<details><summary>把同一段正面词拆开用，换场景时保留画风</summary>

这次演示把第一段存成了示例词条「夏日水粉」。在「提示词库 → 通用 / ComfyUI」里点卡片上的「＋ 前缀」，选「追加」，再点「按槽位发到 ComfyUI 创作台」，它就会填入「主题与风格」。自己的资料库里没有这个示例词条也没关系，直接复制下面三段一样能用，记得先从正文里删掉重复的第一段。

**主题与风格**

```text
masterpiece, best quality, safe, no humans, watercolor (medium), gouache (medium)
```

**正文**

```text
orange tabby cat, soda, lemon slice, ice cubes, drinking straw, seaside cafe, ocean, sailboat, blue sky, cumulus clouds, summer, sunlight. A fluffy ginger cat rests its chin on a sunlit wooden counter beside a tall glass of sparkling blue lemonade. One paw touches the melting ice on the counter. Bright turquoise water and a tiny white sailboat fill the view through the open window. A red and white striped awning frames the top. Golden rim light, vivid washes of color, textured paper.
```

**负面词**

```text
worst quality, low quality, artist name, blurry, jpeg artifacts, chromatic aberration, text, watermark, logo, signature
```

</details>

### 从画廊接着画

点「前往画廊」，选中图片，点「查看详情」。图里的「海边汽水店」是出图后取的名字，实际文件名以 `SodaHub_LemonSoda` 开头。

![画廊里能找到同一张橘猫插画、出图种子和分栏提示词](images/1.4/gallery-anima.png)

点「发送到创作台」会替换当前提示词。如果只想借用画风，可以单独点「主题与风格」旁的「复制」。想再画同一张，要核对模型、工作流、尺寸、采样参数和出图种子，不过模型版本或运行环境不同，画面也可能会有变化。

### Studio 成图节点与输出目录

「输出节点」默认自动选择成图。工作流里有多个 SaveImage 时，可以指定要收录哪一个。如果只有一个最终 PreviewImage，创作台也会自动收录。纯预览工作流包含多个预览节点时，再手动选择。

连接本机 ComfyUI 时，创作台会从 `/system_stats` 读取启动参数 `--output-directory`。也可以到「设置 → 图片 API 与本机工具 → 本机 ComfyUI 工具」里填写「对应的 ComfyUI 地址」和「共享输出目录」，点「保存输出目录映射」。手动映射的优先级更高。这里只填输出根目录，例如 `D:\ComfyUI-Shared\output`，不要把文件名前缀里的 `Anima` 也加进去。

正式输出通过哈希校验后，画廊会直接引用原图并生成缩略图。外置盘断开时，先恢复原路径。输出目录识别失败时，改好映射后重试接收原任务就行，不用重复生成。

如果选中的临时预览和同一次生成的正式输出字节一致，或者两张普通单帧 PNG 的完整像素和显示信息一致，画廊就会引用正式输出并保留它的文件哈希。纯预览工作流、和已核验正式输出不一致的临时预览，以及未映射的远程服务返回的图片，则由画廊保存原图。

## 模型与 LoRA

1. 在启动器「设置」里分别填写 `LoRA roots` 和 `Model roots`，点击「保存并检查」。Worker 会自动报告可用目录。同步 LoRA 还要启动 ComfyUI，底模清单可以单独同步。
2. 打开「模型与 LoRA」，分别在「本地 LoRA 库」和「本地底模」点「同步清单」。同步的是文件名、相对路径、来源、预览等资料，权重留在原来的机器上。
3. 回「创作台 → ComfyUI 工作流」，在「附加 LoRA」点「＋ 挑选 LoRA」。先核对适用底模和触发词。做对照时固定种子、尺寸和采样参数，每次只改一项。

## 整理训练集

[林翩翩的 8 张插画](../README.md#制作训练集)演示了从选图、打标、删误标到导出的全过程。如果手头已经有图，也可以直接从下面两个入口开始。

- **画廊选图**。勾选要用的图片，点「加入数据集」，创建新数据集或选择已有项目。进入「图片与挑选」，查重后逐张决定是否采用。
- **文件夹或 ZIP**。点「数据集 → 导入文件夹／压缩包」。选好文件夹后点「读取文件夹并开始检查」，程序会只读扫描原图和同名 TXT。也可以点「选择 zip 文件」，再点「上传并导入 zip」。

第一次打标前，先到「设置 → 设备连接 → 管理模型」装好 WD14。打标器显示「已打标」就说明已经有了草稿。接着逐张对照原图，核对「全图 tags」和「详细描述」，勾选「已逐图审核并确认」再保存。导出前核对好已采用和已确认的张数，后续训练用你自己的训练器进行。

### 物件框与 MOSS 导出

用 PixAI + KohakuGBC 之前，先按[可选模型说明](OPTIONAL_MODELS.md)装好模型并配好视觉 API。在打标器里点「新增框线」圈出物件，拖动可以调整位置，下图是麦田与柏树的手工标注示例。做 MOSS 项目时选「MOSS 原生 GBC + JSON + TXT」，就能导出 KohakuMossTrainer 所需的数据集和配置。

![麦田与柏树的两个手工物件框，右侧为全图描述、标签及物件编辑区](images/1.4/region-editor.png)

## 另一台电脑负责计算

Mac 上的资料、提示词和审核记录都保存在 Mac 本机，Windows 负责运行 ComfyUI 和[独立 Worker](WINDOWS_WORKER.md)。使用共享目录传递任务时，先在「设置 → 设备连接」核对共享访问、实时心跳和 ComfyUI 状态。

任务投递后由 Worker 领取，完成后把结果写回共享目录。任务状态提示待接收时，按卡片操作。管理端校验任务编号、大小和 SHA-256 后再导入。排查时可对照[任务目录说明](WINDOWS_WORKER.md#共享目录)。

Windows 关机后仍可在 Mac 整理已保存的资料、改提示词和审核数据集。远程出图、同步模型清单和复制交付包要等 Windows 重新上线。
