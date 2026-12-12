# 画风与构图资料来源

本轮根据《ComfyUI 画风、构图与 LoRA 配置指南》筛选资料源，并于 2026-10-05 核对上游数据。
Prompt Hub 负责检索、收藏、记录和组织提示词；ComfyUI 节点在绘图设备端运行。

## 已接入的新增来源

| 来源 | 导入内容 | 模型与预览 |
| --- | --- | --- |
| [Krea2 Style Explorer](https://github.com/ThetaCursed/Krea2-Style-Explorer) | `app/data.js` 中的完整风格描述；本次验证 1,596 条 | 标记为 `krea2`，上游目标为 Krea 2 Turbo；关联本地 `images/<folder>/<id>.webp` |
| [Anima Style Explorer](https://github.com/ThetaCursed/Anima-Style-Explorer) | 画师标签索引 | `anima`；缺失预览时仍导入文字；历史图片按画师名匹配并注明版本 |
| [Illustrious / NoobAI Style Explorer](https://github.com/ThetaCursed/Illustrious-NoobAI-Style-Explorer) | 画师标签索引 | `illustrious-noobai`；仅关联实际存在的本地 WebP |
| [Neons Style Explorer](https://github.com/Neon-Sparks/ComfyUI-NeonsStyleExplorer) | `styles/*.json` 中的自然语言描述、负面描述、标签、别名与轴分类；本次验证 1,419 条 | 模型兼容性未验证，不指定模型；上游不附带风格预览图 |

Krea2 Style Explorer 和已有的 Krea Open Prompts 是独立来源。前者提供 Krea 2 Turbo 风格描述，
后者提供通用修饰词和预设，不能因为名字相近就认为它们的数据或模型相同。

Neons 的 `style` 作为画风条目，`format` 作为构图修饰词，`finish` 作为质感修饰词。
自然语言保存在正文，负面描述保存在负面提示词字段，Danbooru 标签及别名保留在 metadata 中，
不会自动把两种语法混进同一个 Prompt。`10_other.json` / `Extra` 中重复收录的 Krea2 内容跳过。
这只使用上游数据文件，不执行上游 Python 或 JavaScript，也不安装 ComfyUI 插件依赖。

新增来源均沿用上游稳定 ID，因此条目重排后收藏、评分和备注仍对应原条目。
Git 来源链接包含导入时的 commit。只读本地映射记录目录文本的 SHA-256，不伪造 Git 版本链接。没有内容分级信息的条目标记为 `unrated`，
在“全部分级”下可见，不自动归为“普通”。Neons 的模型兼容性须在实际工作流中测试。

## 在工作台使用

在「提示词库」搜索框下选择资料来源。桌面侧栏会显示各来源的总条数，当前筛选的命中数显示在结果区。手机直接用下拉框切换。要浏览所有库的画风，先选「全部来源」，再点「画风」。「全部 NAI 配方」只合并两份 NovelAI 索引。

选定来源后可以收藏当前网址。例如 `?view=prompts&source=neons-local-moss` 打开本机 MOSS 画风，`?view=prompts&source=soda-wildcards` 打开 Soda 词库。链接只指定来源，另一台设备需要先接入相应资料。

1. 使用包含本次改动的 Core，打开“提示词库”上方的资料来源更新区域。
2. 找到 **Krea2 Style Explorer** 或 **Neons Style Explorer**，分别点击“拉取”。
3. 拉取结束后自动建立索引，在来源筛选中选择对应资料库。
4. 搜索并收藏条目。Krea2 本地预览文件存在时可用“只看带图”；Neons 没有预览，查看它时需关闭此筛选。
5. 后续使用“检查并更新”同步上游，或在来源数据已准备好时重建索引。

Krea2 图库包含较多 WebP 图片，首次拉取需要网络和磁盘空间；应用首次资料库安装操作也会包含新增来源。
来源文件损坏、格式不支持、重复 ID 或已索引来源扫描为空时，会报告失败并保留该来源原有索引。
缺失的 Krea2 图片不生成空预览卡；媒体接口仍限制目录和格式，并拒绝越界路径。

## 指南中其他仓库的用途

| 仓库或资源 | 本轮判断 |
| --- | --- |
| [AnimaDex](https://github.com/zetaneko/AnimaDex) | 已有角色、画师和作品导入器，继续使用，避免重复接入 |
| Anima Style Explorer | 已接入。当前预览已拆到独立资产库，可复用准备好的本地离线目录 |
| Illustrious-NoobAI Style Explorer | 已作为独立模型资料源接入 |
| [BooruTagCart](https://github.com/xhoxye/BooruTagCart) | 中文标签词典值得后续评估；现有标签补全已有相似能力，先核对重复、翻译来源和代码／数据许可证 |
| [ComfyUI LoRA Manager](https://github.com/willmiao/ComfyUI-Lora-Manager) | 适合绘图设备上的 LoRA 预览与元数据管理；Prompt Hub 已有底模／LoRA 只读目录，后续可评估元数据互通 |
| [XY KSampler Plot](https://github.com/Ynead/xy_ksampler_plot) | 适合设备端权重对比；须先验证模型、采样器和节点兼容，再考虑接成 Workflow Profile |
| [rgthree-comfy](https://github.com/rgthree/rgthree-comfy)、[ComfyUI Manager](https://github.com/ltdrdata/ComfyUI-Manager) | 设备端工作流整理与插件管理工具，不是提示词数据源 |
| [anima-t8](https://github.com/T8mars/comfyui-anima-t8)、[anima-style-nodes](https://github.com/fulletLab/comfyui-anima-style-nodes)、[Anima-Tools](https://github.com/nregret/Comfyui-Anima-Tools)、[Anima Artist Mixer](https://github.com/An1X3R/Anima-Artist-Mixer) | 先在 Anima 工作流中按需选用，避免同时引入多个重叠面板；本轮未验证节点运行 |
| FilmGrab、ShotDeck、PureRef、Eagle 等 | 作为构图参考或素材管理入口使用，本轮不批量采集图片 |

## 验证与边界

- Krea2 数据核对版本：`eb690aa57bc6974af6b4b3b8c5a780195bcadf78`。
- Neons 数据核对版本：`00525c6c1dcebae042cf50504780f20c2f2e2e90`。
- 真实文本目录解析得到 3,015 条唯一来源内 ID 的记录；测试库另验证搜索、收藏、重建和本地预览。
- 公共仓库仍由用户按需拉取。上述数量只代表核对版本，上游更新后可能变化。
- 代码／目录许可按上游 MIT 及 Neons `THIRD-PARTY-NOTICES.md` 保留；预览图、后续模型及 LoRA 的使用条件仍需分别核实。
- 未生成图片，未验证 GPU、ControlNet、LoRA 权重或实际模型的画风表现。

## 复用已有本地图库

Mac 体验验收版可在“设置 → 资料管理”中操作：

1. 在对应资料库旁点“使用已有文件夹”或“更换目录”。
2. 填写当前电脑能访问的绝对目录；Mac 共享目录须先挂载。
3. 保存映射，再点“刷新本地资料”建立索引。保存路径本身不会下载或重建资料。

这个入口支持下列九个已适配来源，不会把任意图片文件夹当成提示词库。
AnimaDex 的外部资料目录可在同一表单设置。
全部使用本地映射时，隐藏全局联网更新按钮；每个来源仍可查看路径和原始来源。

配置仍保存在资料库的 `sources/local-sources.json` 中，也可手动设置来源绝对路径：

```json
{
  "format": "soda-local-sources-v1",
  "sources": {
    "anima-style-explorer": {"path": "E:\\个人开发项目\\画风库\\repositories\\Anima-Style-Explorer"},
    "krea2-style-explorer": {"path": "E:\\个人开发项目\\画风库\\repositories\\Krea2-Style-Explorer"}
  }
}
```

全部九个内置来源都支持这种映射。AnimaDex 的条目还可指定绝对 `data_path` 指向包含 `import/characters.csv`、`import/artists.csv` 和缩略图的外部资料目录。映射目录可以没有 `.git`；程序读取目录数据并建立自己的索引，
不复制完整图片，不执行第三方代码，不运行 Git fetch、merge 或 clone。点击刷新仅重建索引。
目录断开、配置无效时报告错误并保留原有索引，不会自动重新下载。Mac 须使用已挂载共享的绝对路径，
例如 `/Volumes/PromptHub-5060Ti/Public-Style-Libraries/repositories/Anima-Style-Explorer`。

可选历史预览仍使用 `sources/style-explorers.json` 的 `soda-style-explorers-v1` 配置：
`libraries` 以来源 ID 为键，包含历史目录的绝对 `path` 和完整 40 位 Git `revision`。
配置损坏只关闭历史预览；当前来源导入不受影响。历史预览按正文匹配，不按可被重复使用的数字 ID 匹配。
图片分区字段缺失只影响预览；有效文字仍会保留。

### GitHub URL 与本地映射共存

资料管理里的每个预设资料库都可通过“选择来源”切换读取方式。选择 GitHub URL 后，下载与更新只操作 Hub 管理的仓库目录；选择本地映射后，按用户填写的绝对路径只读建立索引。两种目录和上次填写的映射路径都会保留，切换设置不会自动下载、删除文件或重建索引。保存后按所选方式点击下载、检查更新或刷新本地资料。旧映射配置未填写 mode 时仍按本地映射读取。

## NovelAI 本地画风配方

这两个来源单独映射，可以只启用一个。未配置时，Hub 不扫描个人目录，也不会把它们列入推荐下载。

1. 打开「设置 → 资料管理」，点「本地映射」，在「韩网配方」或「白板 714 画风」旁点「选择来源」。还没填路径的本地库也会出现在「未连接或需处理」里。
2. 填写本机可访问的图库根目录（例如 `05_nai`）或其中的 `00_整理索引` 目录，点「保存来源设置」。第二个库会预填已保存的目录，确认后再保存。也可以分别指定不同目录。
3. 点击对应来源旁的「刷新本地资料」只读取该库，或在页面顶部刷新所有本地资料。保存映射本身不会导入内容。
4. 在「提示词库」选「白板 714 画风」「韩网配方」或两库都已索引时的「全部 NAI 配方」。画师名支持部分匹配，英文大小写、空格和下划线可混用，也可以带 `artist:` 前缀。可同时用关键词、低步数、收藏和带图条件筛选。资料未评级，使用「全部分级」查看。

| 来源 | JSONL 内容 | 画风和预览 |
| --- | --- | --- |
| 白板 714 画风（`nai-whiteboard`） | `whiteboard_714_recipes.jsonl`，每行一个对象。稳定键 `id`，例如 `W001`。画风取 `clean_style_prompt`，`raw_prompt` 只供对照。可带 `artists`、`negative_prompt`、`source_model` 和采样参数 | 用 `file_name` 在图库内匹配唯一的同名 PNG。未找到或存在多个同名文件时只显示文字。画师列表为空时用画风词或编号查找 |
| 韩网配方（`nai-korean`） | `artist_recipe_catalog.jsonl`，稳定键 `recipe_key`。全局画师取 `artist_string`，`character_artist_strings` 保留从 1 开始的 `slot` 和独立画师串 | `sample_path` 相对图库根目录。可选的同目录 `all_metadata_index.jsonl` 以 `sample_id` 和路径同时匹配代表图，只取模型和采样参数。代表图步数仅供这张样图参考 |

「仅低步数」按实际记录的正整数步数 1–22 判定，重算 `is_low_step_style`，无步数的配方不计入。当前核对的两份索引共 1,936 条。白板 714 条中有 68 条低步数，包含 V5 和 V4.5 两个版本。韩网 1,222 条里有 376 条代表图为低步数。数量随本机文件变化。

卡片「追加到 NovelAI」保留现有正文和设置。韩网配方中的角色画师只追加到对应角色栏。想同步 UC 或参数时，点「查看详情」，逐项勾选后可先对照再应用。具体行为见[创作指南](CREATIVE_AI_GUIDE.md#从提示词库套用-novelai-画风)。

画风对比支持 2–4 张原图同步放大。卡片点画师名可跨库联查。成功追加配方后，「最近使用」按最后套用时间排序，同一条只保留一次。收藏分组和最近使用按来源及稳定编号记录在当前 Hub 资料库的 SQLite 中，重建同一来源后仍能对应。分组只适用于已收藏的配方。分组名留空可移出分组，取消收藏保留使用记录。详情和筛选用法见[比较和组合画风](CREATIVE_AI_GUIDE.md#比较和组合画风)。

Hub 只索引文本和本地相对路径。选择 `00_整理索引` 时，其父目录是图库根目录。其他自定义目录默认以自身为根。媒体地址只认已索引的图片引用，卡片按需读取并在内存生成最长边不超过 384 像素的 WebP，查看大图直接读取原图。断开目录或刷新遇到无效索引时，已建立的文字索引和收藏保留。原图离线时需重新连接。两份 JSONL 和原图都无需放入 Hub 代码仓库。

## Soda-Wildcards

在「设置 → 资料管理」选择 Soda-Wildcards 来源，映射包含 `dist/review_catalog.json` 的根目录，保存后点「刷新本地资料」。打开「画廊 → Soda-Wildcards」，可并排查看已有的 Krea2 和 Anima 预览图，按主线、子线和关键词筛选。在卡片上选模型和画幅，点「用作创作台正文」会把所选版本填入 ComfyUI 创作台的手写正文。需要收藏、备注或组合多条提示词时，在「提示词库」选择同一来源。

画廊默认只看有预览的词条。取消「只看有预览」即可选用尚未配图的提示词。在「提示词库」点击卡片加入组合，在详情的「模型与画幅」切换版本，右侧合并预览和卡片发送按钮会跟随选择。单条「用作创作台正文」替换草稿正文，组合选择「正文 → 应用到创作台」则追加到已有正文。两种操作都会切到手写正文，供下次生成使用。

同一词库也可以随机抽取。在「设置 → 图片 API 与本机工具」填写 ComfyUI 安装目录，打开「创作台 → ComfyUI 工作流 → 随机词与批次」，选择 Wildcard，启用 Wildcard V2 后选「Soda-Wildcards 新主力池」。模型家族决定扫描的 `soda_anima`、`soda_krea2` 或 `soda_moss` 目录。已安装同名 `_21x9.txt` 的池可切换宽画幅，Anima 推荐 1472×640，Krea2 和 MOSS 推荐 1536×704。可以先用本地展开预览整句，也可交给本机 8190 的 Impact Pack 抽取。
