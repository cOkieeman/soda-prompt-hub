# 快速开始

第一次使用可以跟着 [README 图文教程](../README.md#第一次安装) 导入几张图，完成一次本地打标和导出。

## 下载安装包

打开 [1.4.0 发行页](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.0)。本次为预发布版，点击页面「下载」表中的对应文件名，或展开下方的 `Assets`。仓库侧栏的 `Latest` 可能仍指向旧版本。

- **Windows 10／11 x64** 下载 [Desktop Setup](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/Soda-Prompt-Hub-Desktop-1.4.0-Setup.exe)。只有另一台 Windows 设备负责计算时，才在那台设备安装 [Compute Worker Setup](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/Soda-Compute-Worker-1.4.0-Setup.exe)。
- **Apple Silicon Mac** 下载 [macOS arm64 DMG](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/Soda-Prompt-Hub-1.4.0-macOS-arm64.dmg)。多机计算请同步更新 Windows Worker。
- **Linux x86_64** 下载[实验性源码包](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/soda-prompt-hub-linux-x86_64-1.4.0-20261227.tar.gz)。解压后进入 `soda-prompt-hub`，按 [Linux 指南](linux/README.md) 运行 `./deploy/linux/install.sh`。需要 `uv` 和网络。

Windows 安装器尚未签名，Mac 包采用临时签名，尚未公证。请核对 [SHA256SUMS.txt](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/SHA256SUMS.txt) 中对应的文件名和哈希。Windows 用户在下载目录打开 PowerShell，运行以下命令即可查看哈希。

```powershell
Get-FileHash .\Soda-Prompt-Hub-Desktop-1.4.0-Setup.exe -Algorithm SHA256
```

遇到安全阻止或“已损坏”提示，先查看[安装说明](COMMERCIAL_RELEASE.md)和[排错](TROUBLESHOOTING.md)，请保留系统安全保护。

## 安装前准备

- 升级前先备份个人资料，退出旧版并停止本机服务。Windows 新用户的默认资料目录是 `%USERPROFILE%\Documents\Soda Prompt Hub\prompt-library`。
- 预留数 GB 空间。资料库、模型和训练集另占空间，首次下载需要网络。
- 本地整理图片和 WD14 打标可以独立使用。通过 ComfyUI 出图时需要另行准备服务、节点和模型。使用外部 API 时请准备相应账号和密钥。

## Windows 单机首次启动

1. 运行 `Soda-Prompt-Hub-Desktop-1.4.0-Setup.exe`。安装包自带 Python、Node、Git 和 CPU 打标依赖。
2. 从开始菜单打开 **Soda Prompt Hub**，等待 Core 就绪，点「打开工作台」。浏览器默认地址为 `http://127.0.0.1:8777/`。
3. 要给插画打标，在首次模型窗口勾选「WD14 · 二次元打标」后点「下载所选模型」。跳过后可从「设置 → 设备连接 → 管理模型」补装。等状态显示「可用」，再按[演示](../README.md#导入训练图)导入图片。
4. 需要 ComfyUI 时先启动它，确认网页能打开，再把实际地址填进启动器的本机设置。使用其他端口时请同时改掉默认的 `8188`。
5. 在「设置 → 设备连接」查看本机 Worker 与 ComfyUI 状态。接入聊天或视觉模型时，到「模型服务」填写接口地址与密钥，拉取并勾选模型，再保存。

安装包放在 D 盘不会自动迁移已安装应用和个人资料。具体位置见[程序与个人数据](COMMERCIAL_RELEASE.md#程序与个人数据)。

## Mac 管理 Windows：第一次安装

1. 打开 `Soda-Prompt-Hub-1.4.0-macOS-arm64.dmg`。
2. 把 `Soda Prompt Hub.app` 拖入 Applications。
3. 按上面的校验与系统安全提示说明确认来源；当前包没有 Developer ID 签名或 Apple 公证。
4. App 会使用包内 Python 3.12 和固定依赖启动 Core，不需要安装 Homebrew、Python 或 `uv`。
5. 启动台显示就绪后打开工作台；本机地址仍是 <http://127.0.0.1:8765/>。
6. Windows 安装并打开同套 Release 的 `Soda Compute Worker`，保持 ComfyUI 开启，按[Worker 指南](WINDOWS_WORKER.md)设置共享任务目录。
7. Mac WebUI“设置 → 设备连接”按引导填写主机和共享名，在系统窗口完成首次共享登录，再检查实时 Worker 心跳与 ComfyUI 状态。

安装后的程序位置：

```text
/Applications/Soda Prompt Hub.app
```

新用户的个人资料位置：

```text
$HOME/Documents/Soda Prompt Hub/prompt-library
```

如果电脑已经有旧版 `$HOME/Documents/Codex/soda-person/prompt-library`，程序会继续沿用旧目录，
不会复制出第二套资料。

## 第一次打开

首页出现“把推荐提示词资料装到本机”时：

1. 先查看来源名和许可证提示；
2. 点“安装推荐资料库”；
3. 等待下载和本地索引完成；
4. 某个来源失败时可稍后在“设置 → 资料管理”中单独重试。

Kisegaeningyou 包含较多视觉图片，第一次下载可能比纯文字仓库慢。AnimaDex 首次安装只使用仓库
自带的角色、画师和作品缩略图样例；完整公共目录需要在 `animadex.net` 的 Account 页面生成
“Offline dataset export” token，并按 AnimaDex 自己的导入说明下载到独立 `animadex-data` 目录。
Prompt Hub 不保存 token，也不会把下载数据放进 GitHub 仓库。点“暂时跳过”只隐藏当前提醒，
不会关闭资料管理功能。

## 每天使用

- 启动：Mac 从 Applications 打开应用；Windows 单机从开始菜单打开 Soda Prompt Hub。
- 关闭启动台：关闭窗口；Core 会继续在后台运行。
- 完全退出：Mac 启动台或菜单栏应用图标中选择“退出并停止服务”；Windows 单机托盘选择“退出并停止本机服务”。只选“退出启动器”会保留服务。
- 页面打不开：从启动台或菜单栏打开日志；维护人员仍可使用源码包中的诊断脚本。

只用 Mac 时，现在就可以查资料、写 Prompt、导入 OC、整理和打标数据集。需要 Windows 出图时，
继续阅读[Windows Worker 指南](WINDOWS_WORKER.md)。

## 怎样确认安装正确

- 启动器提示工作台已就绪，点击「打开工作台」后能看到主导航。
- 点击「提示词库」能看到检索和组合区域。
- 进入「画廊 → 本地画廊 → 全部」，可展开「添加图片与目录」并选择文件。
- 单机可直接进入工作台。双机配对后，在「设备连接」检查实时状态。

本次验证范围见 [1.4.0 发行说明](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.0)。历史记录见 [1.2.0 发行验证](acceptance/release-1.2.0-20261005.md)。完整安装生命周期可按[两模式手动验收清单](acceptance/manual-1.1.1-pre1-20260914.md)继续验证。

若不符合，按[常见问题与排错](TROUBLESHOOTING.md)处理。
