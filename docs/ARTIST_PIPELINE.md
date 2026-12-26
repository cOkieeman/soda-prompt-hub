# 画师采集与本地联合打标

画廊 → 在线画廊默认显示三栏。左栏切换图库来源，中栏搜索与翻页，右栏查看所选作品。点击「查看详情」打开大图查看器。画师采集可直接使用左栏搜索框。输入画师名或主页链接后按回车，核对账号，选择来源和每站数量，点击「探测新作」。Pixiv 和 X 使用网页通道，其他站走 artfetch。预览可能请求原图，只有勾选并执行采集或本地反推才导入数据集。采集记录存在当前浏览器本地，保留最近 20 次任务组合，重新打开会读取本地任务结果和已采集文件。记录是当时的候选快照，实际草稿以数据集为准。不同通道的作品按各自工作区打标与查重。

点图查看详情，勾选框用于批量操作。选择「本地六模型反推」后，未采集的图片先下载再推理。「推荐保留」「疑似杂图」「重复备选」按本批推理建议筛选。右侧可排除冲突项、修改候选，只有「采纳所选」更新对应 Anima 草稿。点击左栏任一图库来源可返回普通浏览。

数据集导入区 → 跨站采集画师 → 解析账号 → 人工核对来源和账号 → 探测作品 → 选择加载预览或打开作品页 → 勾选后采集。每次最多选择 60 件。默认 sfw 和训练筛选。联网检查会请求各站，登录配置由 artfetch 及其依赖管理。主页按 Danbooru 目录解析，未匹配时可手改账号。失败来源可取消其他站点后重新探测，下载失败项保留勾选。

相同来源和账号组合复用一个数据集。原图位于资料库的 `artist-imports/<账号组合摘要>`，同组按 SHA-256 去重，跨组独立。每条来源存在 `.sources/<探测任务>-<序号>.json`。支持 PNG、JPEG、WebP，单文件上限 64 MB。只使用探测结果中的原图链接，校验可用的尺寸和 MD5。需私有会话才能下载、链接过期或缺少原图的作品会失败。Hub 不接收站点密钥，不运行 stage，也不把联合输出传给 --tagger-json。

在数据集用“重复检查 → 近似重复”比较和筛选，再选择 1–100 张图片，进入准备标签的 Anima 区域，选择联合打标。已有本地目录可跳过采集。默认 6 模型均衡复核。4、6、13 组都要求相应的完整权重和校准包。缺失时可另选 WD14。模型状态检查核对权重缓存、校准包清单及清单所列文件的 SHA-256，实际加载时上游再次校验。

候选保存在后台任务结果中。“载入上次候选”读取本浏览器记录的最近任务原始结果。采纳前检查图片哈希与原 Anima 文本，采纳后进入草稿和快照。保留不写入。最终确认、回滚和导出使用已有数据集功能。Codex JSON 包含来源、评分、分级、冲突、原文和候选，当次操作决定仅在当前面板导出时附带。不要把包含私人信息的 JSON 发给未授权方。

AI 复核默认关闭。仅疑难选取规则冲突、原标签被移除或存在低于 0.5 的候选分数的图片。分数门槛只用于复核筛选。主动发送时使用模型管理中指定的标注辅助模型。文本模式只发送现有 Anima 文本、标签和分级评分。看图另附最长边 1024 的 JPEG 预览。复核建议不自动写入。

## 安装与环境

在对应上游源码目录分别执行下列命令。artfetch 需要支持 Rust 2024 的工具链。booru-consensus 建议使用独立 Python 3.12 环境。

```powershell
cargo build --release --locked
# 在 booru-consensus 目录
uv venv --python 3.12
uv pip install ".[runtime]"
```

将两个可执行文件加入 PATH，或在启动 Core 的环境中设置以下变量。可执行文件路径只能由本机操作者配置。

| 变量 | 值 |
| --- | --- |
| HUB_ARTFETCH | artfetch.exe 完整路径 |
| HUB_BOORU_CONSENSUS | 独立环境 Scripts 下的 booru-consensus.exe 完整路径 |
| HUB_BOORU_CACHE | Hugging Face hub 缓存目录，内含 models-- 开头的子目录。留空沿用上游默认值 |
| HUB_BOORU_BUNDLES | 校准包父目录，默认资料库下的 models/booru-consensus |

从 [校准包仓库](https://huggingface.co/kefallrain/booru-consensus-bundles) 获取对应子目录，保留 manifest.json 和其余文件。模型与许可见“检查模型与许可”。先由本人阅读并决定是否接受 [EVA02 访问条件](https://huggingface.co/animetimm/eva02_large_patch14_448.dbv4-full)。检查 DTQ 的 DINOv3 许可。下载须由用户自行发起。以下六模型示例使用默认 HF 缓存，需要已安装 hf 命令并设置校准包父目录。

```powershell
hf download kefallrain/booru-consensus-bundles --include "v2_balanced6/*" --local-dir "$env:HUB_BOORU_BUNDLES"
hf download SmilingWolf/wd-swinv2-tagger-v3 selected_tags.csv
hf download deepghs/wd14_tagger_with_embeddings SmilingWolf/wd-swinv2-tagger-v3/model.onnx
hf download Misaka41Z/wd-eva02-tagger-2026-canary-onnx model.onnx selected_tags.csv
hf download KaraKaraWitch/haruka-tagger haruka-tagger.onnx haruka-tagger_metadata.json
hf download Mexes/pixai-tagger-v1.0-onnx-fp32-fp16-int8 model_fp16.onnx selected_tags.csv
hf download animetimm/eva02_large_patch14_448.dbv4-full model.onnx selected_tags.csv preprocess.json config.json
hf download realphongha/danbooru-tag-query --include "models/DanbooruTagQuery_l16_448x448/*"
```

当前六模型校准包要求 WD SwinV2 的 1024 维特征，普通 ONNX 缺少该输出。标签 CSV 仍取自 SmilingWolf，带特征的 ONNX 放在 DeepGHS 对应快照的嵌套目录。

重启 Core。联合命令设置 HF_HUB_OFFLINE=1，按 JSONL 的 image 和 decision_profile 验证对应关系。每 8 张重新启动一次 CLI。

## 源码验证

从 Hub 源码根目录运行。测试依赖临时资料库和模拟 CLI，未请求真实画师或付费模型。

```powershell
$env:PYTHONPATH = (Resolve-Path src).Path
uv run --no-sync pytest tests/test_artist_pipeline.py --no-cov -q
node --check src/prompt_hub/web_assets/artist_pipeline.js
```

## 筛选与冲突

“仅解析账号”表示只获取了目录匹配结果。探测才会调用来源程序。命令行模式中 Pixiv 需要 gallery-dl，X 需要 twitter CLI。缺依赖时无法判断登录状态。探测成功后仍需勾选并验证能下载原文件。

候选按推荐图、疑似杂图、重复备选分组。照片看模型的实拍分数，文字海报结合宣传或文字标签、边缘密度、色块与主体置信度筛选。阈值是经验值，建议检查待复核项。只对当前任务中扫描哈希未变、感知哈希相同、宽高比和缩略图差异都小的图片择优。优先普通插画、透明信息、更高像素数、PNG、生成元数据。其余近似图仍由数据集重复检查处理。选择推荐图会替换当前勾选，不改审核状态。AI 复核只考虑当前筛选下未处理的候选。

明确多人时，内置规则允许不同发色及男女同框，solo 与多人计数仍冲突。自定义规则按原配置运行。

## CPU 低内存引擎

在已经装好 booru-consensus、onnx、onnxruntime 的独立 Python 3.12 环境中，从源码根目录执行 `python -m pip install ./scripts/consensus_runtime`。将该环境的脚本目录加入 PATH，或用 HUB_BOORU_CONSENSUS 指定 booru-lowmem 的完整路径。显式指定的路径优先。启动 Hub 前配置好权重和校准包。适配的是上游 8e8033aa3f34，依赖其模型工厂接口，升级需重新验证。

每次最多 4 张，逐模型、单图 CPU 推理，沿用上游预处理、校准、融合与解码。后续批次调用失败时，可选中未完成项重试。仅对已验证哈希的 PixAI FP16 图，在四层全局注意力中把查询分 16 组，各组都保留完整键和值，最后拼回。输入图片没有切块。分块图引用原文件权重，不能单独搬走。未知哈希使用原图计算。设置 HUB_PIXAI_SPLIT=0 可关闭分块，保留串行模式。


## Pixiv 和 X 官方登录与选图

在在线图库或数据集打开“跨站采集画师”。解析画师，核对并勾选 Pixiv 和 X。首次使用时分别点击登录，在官方窗口完成验证，返回 Hub 点击“浏览 Pixiv / X 作品”。窗口登录和命令行授权互相独立，不用导入浏览器凭据。系统需要 Chrome 或 Edge，也可用 HUB_LOGIN_BROWSER 指向受信任的 Chromium 系浏览器。专用会话位于资料库 private/site-browser 下，各站独立，不能公开分享该目录。只能从本机发起浏览器操作。

- Pixiv 允许免登录查看公开全年龄插画首图，最多检查前 12 件。X 从画师媒体页读取当前可见的图片链接，可能少于请求数量。请确认作品归属与分级。网页模式不应用命令行的日期、分级、训练和遮挡条件。
- 点击预览可放大。勾选后采集保存原图与来源。“采集并用六模型反推”将单张原图加入隔离于标注的数据集目录，显示本地标签候选，不自动写入说明。“导入并反推”将图片作为参考导入画廊并打开创作工作台。视觉模型需另外选择并主动运行。
- 本地导入可恢复 .sources 中与文件名、SHA-256 和 Pixiv 或 X 域名相符的来源。画师和风格同名分数取较高值，原始分类仍保留。不同作品系列或角色后缀不一致只提示复核。

## Windows 站点账号

在「跨站采集画师 → 站点账号 · 配置 Cookie」中，分别填写本人已登录官网的值，点击「保存并验证」。Pixiv 仅需 PHPSESSID，X 使用同一会话的 auth_token 和 ct0。不要粘贴整段请求头。不要把值放入聊天、命令行、工单或截图。使用后请清理剪贴板。

页面仅限本机同源访问。Windows 使用当前用户 DPAPI，分别保存在当前资料库 private/site-credentials 下。已保存的字段不回显，保存与验证分别报告。更换 Windows 账号或设备、站点会话失效后需要重新配置。点击「清除」删除本机保存项，站点注销需前往官网。不要共享 private 目录。

使用「浏览 Pixiv / X 作品」时，已配置站点优先使用临时浏览器上下文，每次连接官网检查状态，结束后关闭。无法确认登录时显示错误，避免自动重试登录。清除后恢复公开浏览或独立窗口模式。此配置不写入外部命令行工具。
