# 快速开始

第一次用，可以跟着 [README 图文教程](../README.md#第一次安装) 试着导入几张图，在本机打标，再把训练集导出来。

## 下载安装包

打开 [1.4.0 发行页](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.0)，在「下载」表或底部的 `Assets` 中按系统下载。1.4.0 为预发布版，仓库侧栏的 `Latest` 可能仍指向旧版本。

- Windows 10／11 x64 选 [Desktop Setup](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/Soda-Prompt-Hub-Desktop-1.4.0-Setup.exe)。单机装这一份就够了。如果用另一台 Windows 电脑做计算，在那台电脑上装 [Compute Worker Setup](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/Soda-Compute-Worker-1.4.0-Setup.exe)。
- Apple Silicon Mac 选 [macOS arm64 DMG](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/Soda-Prompt-Hub-1.4.0-macOS-arm64.dmg)。搭配 Windows 多机计算时，两边需升级到相同版本。
- Linux x86_64 选[实验性源码包](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/soda-prompt-hub-linux-x86_64-1.4.0-20261227.tar.gz)。解压后进入 `soda-prompt-hub` 目录，按 [Linux 指南](linux/README.md) 运行 `./deploy/linux/install.sh`，需准备 `uv` 与网络连接。

当前 Windows 安装器未签名，Mac 包采用临时签名且未公证，安装前请对照 [SHA256SUMS.txt](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/SHA256SUMS.txt) 核对文件名与哈希。在 Windows 的下载目录里打开 PowerShell，用下面这条命令算出安装包的哈希值。

```powershell
Get-FileHash .\Soda-Prompt-Hub-Desktop-1.4.0-Setup.exe -Algorithm SHA256
```

若系统拦截或提示「已损坏」，查阅[安装说明](COMMERCIAL_RELEASE.md)和[排错](TROUBLESHOOTING.md)，不要关闭系统安全保护。

## 安装前准备

- 升级前备份个人资料，退出旧程序并停止本机服务。Windows 新用户默认资料目录为 `%USERPROFILE%\Documents\Soda Prompt Hub\prompt-library`。
- 安装前留出几 GB 空间，资料库、模型和训练集另算。首次下载需要联网。
- 在本机整理图片、用 WD14 CPU 打标，都不需要付费服务。用 ComfyUI 出图需自备服务、节点和模型，接外部 API 需自备账号和密钥。

## Windows 单机首次启动

1. 运行 `Soda-Prompt-Hub-Desktop-1.4.0-Setup.exe`，安装包已内置 Python、Node、Git 和 CPU 打标依赖。
2. 从开始菜单启动 Soda Prompt Hub，待 Core 就绪后点「打开工作台」，默认地址为 `http://127.0.0.1:8777/`。
3. 需要打标时，在首次弹出的窗口中勾选「WD14 · 二次元打标」并点「下载所选模型」。跳过后也能从「设置 → 设备连接 → 管理模型」补装。状态显示「可用」后，按[演示](../README.md#导入训练图)导入图片。
4. 用 ComfyUI 出图前先启动它并确认网页可访问，再在启动器的本机设置中填入实际地址，如果端口和默认的 `8188` 不同，记得一起改。
5. 在「设置 → 设备连接」确认本机 Worker 和 ComfyUI 状态。接入聊天或视觉模型时，在「模型服务」填入接口地址和密钥，拉取模型后勾选保存。

将安装器放到 D 盘运行不会改变程序与个人资料的存放位置，各目录路径见[程序与个人数据](COMMERCIAL_RELEASE.md#程序与个人数据)。

## Mac 管理 Windows：第一次安装

1. 打开 `Soda-Prompt-Hub-1.4.0-macOS-arm64.dmg`，将 `Soda Prompt Hub.app` 拖入 Applications。
2. 按上文校验和安全步骤确认来源。安装包目前没有 Developer ID 签名，也未经过 Apple 公证。
3. 应用内置 Python 3.12 与固定依赖来启动 Core，不需要另装 Homebrew、Python 或 `uv`。
4. 启动台显示就绪后打开工作台，本机地址为 <http://127.0.0.1:8765/>。
5. 在 Windows 端安装并启动同一 Release 的 `Soda Compute Worker`，保持 ComfyUI 运行，按 [Worker 指南](WINDOWS_WORKER.md) 配置共享任务目录。
6. 回到 Mac 网页端的「设置 → 设备连接」，填写主机与共享名。按系统提示登录共享目录后，核对实时 Worker 心跳和 ComfyUI 状态。

应用装在这个位置。

```text
/Applications/Soda Prompt Hub.app
```

第一次安装时，个人资料默认放在这里。

```text
$HOME/Documents/Soda Prompt Hub/prompt-library
```

若本机已有旧版目录 `$HOME/Documents/Codex/soda-person/prompt-library`，程序会继续沿用，不会重复复制。

## 第一次打开

首页弹出「把推荐提示词资料装到本机」时，确认各来源名称与许可证提示后点「安装推荐资料库」，等待下载和本地索引完成。若个别来源失败，后续可在「设置 → 资料管理」单独重试。

Kisegaeningyou 包含较多图片，首次下载比纯文字仓库慢。AnimaDex 首次安装仅包含仓库自带的角色、画师和作品缩略图样例。如需完整公共目录，前往 `animadex.net` 的 Account 页面生成 “Offline dataset export” token，按 AnimaDex 导入说明下载到独立的 `animadex-data` 目录。Soda Prompt Hub 不保存 token，也不会将下载数据写入 GitHub 仓库。点「暂时跳过」仅隐藏提醒，不影响资料管理功能。

## 每天使用

- Mac 从 Applications 启动，Windows 单机从开始菜单打开 Soda Prompt Hub。
- 关闭启动台窗口不会停止服务，Core 仍在后台运行。
- 彻底退出时，Mac 在启动台或菜单栏选「退出并停止服务」，Windows 单机在托盘选「退出并停止本机服务」。仅选「退出启动器」会保留后台服务。
- 页面无法打开时，从启动台或菜单栏查看日志，维护人员可使用源码包中的诊断脚本。

单用 Mac 就能查资料、写 Prompt、导入 OC，以及整理和打标数据集。需要连接 Windows 出图时，参考 [Windows Worker 指南](WINDOWS_WORKER.md)。

## 怎样确认安装正确

- 启动器提示就绪，点「打开工作台」能进入主导航。
- 点「提示词库」能显示检索和组合区域。
- 进入「画廊 → 本地画廊 → 全部」，能展开「添加图片与目录」并选择文件。
- 单机可直接进入工作台，双机配对后在「设备连接」确认实时状态。

本版验证范围写在 [1.4.0 发行说明](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.0)，历史记录见 [1.2.0 发行验证](acceptance/release-1.2.0-20261005.md)。要检查安装、升级和卸载，按[两模式手动验收清单](acceptance/manual-1.1.1-pre1-20260914.md)逐项检查。遇到异常可查[常见问题与排错](TROUBLESHOOTING.md)。
