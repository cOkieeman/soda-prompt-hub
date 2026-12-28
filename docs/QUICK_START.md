# 快速开始

第一次用，先选适合自己电脑的安装包。装好后可以跟着[海边汽水店](../README.md#第一次出图)画张图，或用自己的图片[做一份训练集](../README.md#制作训练集)。

## 下载安装包

首次安装请选择 [Windows 1.4.0 修订 5](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.0-windows-r5) 的完整安装程序，已经包含大字号和在线更新。Mac 和 Linux 请到[其他平台](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.0)下载。

- Windows 10／11 x64 选 [Desktop Setup](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0-windows-r5/Soda-Prompt-Hub-Desktop-1.4.0.5-Setup.exe)。单机装这一份就够了。如果用另一台 Windows 电脑做计算，在那台电脑上装 [Compute Worker Setup](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0-windows-r5/Soda-Compute-Worker-1.4.0.5-Setup.exe)。
- Apple Silicon Mac 选 [macOS arm64 DMG](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/Soda-Prompt-Hub-1.4.0-macOS-arm64.dmg)。搭配 Windows 多机计算时，两边要升级到相同版本。
- Linux x86_64 选[实验性源码包](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/soda-prompt-hub-linux-x86_64-1.4.0-20261227.tar.gz)。解压后进入 `soda-prompt-hub` 目录，按 [Linux 指南](linux/README.md) 运行 `./deploy/linux/install.sh`，运行前需要装好 `uv` 并保持联网。

目前 Windows 安装器还没签名，Mac 包用的是临时签名且还没公证。安装前请对照 [Windows 安装包校验值](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0-windows-r5/Soda-Windows-1.4.0.5-Setup-SHA256SUMS.txt) 或 [其他平台校验值](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/SHA256SUMS.txt) 核对文件名和哈希。在 Windows 的下载目录里打开 PowerShell，用下面这条命令就能算出安装包的哈希值。

```powershell
Get-FileHash .\Soda-Prompt-Hub-Desktop-1.4.0.5-Setup.exe -Algorithm SHA256
```

如果系统拦截或提示「已损坏」，先看[安装说明](COMMERCIAL_RELEASE.md)和[排错](TROUBLESHOOTING.md)，不要关掉系统安全保护。

## 安装前准备

- 升级前先备份个人资料，退出旧程序并停掉本机服务。Windows 新用户的默认资料目录在 `%USERPROFILE%\Documents\Soda Prompt Hub\prompt-library`。
- 安装前留出几 GB 空间，资料库、模型和训练集另算。首次下载需要联网。
- 在本机整理图片、用 WD14 CPU 打标，都不需要付费服务。用 ComfyUI 出图要自己准备服务、节点和模型，接外部 API 则要自备账号和密钥。

## Windows 单机首次启动

1. 运行 `Soda-Prompt-Hub-Desktop-1.4.0.5-Setup.exe`，安装包自带 Python、Node、Git 和 CPU 打标依赖。
2. 从开始菜单启动 Soda Prompt Hub，等 Core 就绪后点「打开工作台」，默认地址是 `http://127.0.0.1:8777/`。
3. 需要打标时，在第一次弹出的窗口里勾选「WD14 · 二次元打标」并点「下载所选模型」。如果跳过了，之后也能在「设置 → 设备连接 → 管理模型」里补装。等状态显示「可用」，就可以按[演示](../README.md#导入训练图)导入图片。
4. 用 ComfyUI 出图前，先启动它并确认网页能打开。展开「创作台 → ComfyUI 工作流 → 工作流与参考」，在「ComfyUI 地址」里填同一个网址。启动器里本机 Worker 默认连的 ComfyUI 端口是 `8188`，创作台新草稿默认是 `8190`，按实际情况分别改就行。
5. 在「设置 → 设备连接」确认本机 Worker 和 ComfyUI 状态。接入聊天或视觉模型时，在「模型服务」里填上接口地址和密钥，拉取模型后勾选保存。

把安装器放到 D 盘运行，也不会改变程序和个人资料的存放位置，各目录路径见[程序与个人数据](COMMERCIAL_RELEASE.md#程序与个人数据)。

## 在 Mac 上安装

1. 在下载目录里运行 `shasum -a 256 Soda-Prompt-Hub-1.4.0-macOS-arm64.dmg`，和同一发行页的 `SHA256SUMS.txt` 核对。Mac 包还没有 Developer ID 签名，也没经过 Apple 公证。
2. 核对无误后打开 DMG，把 `Soda Prompt Hub.app` 拖进 Applications。
3. 应用里已经自带 Python 3.12 和固定依赖，启动 Core 不需要另外装 Homebrew、Python 或 `uv`。
4. 启动台显示就绪后打开工作台，本机地址是 <http://127.0.0.1:8765/>。
5. 如果要把计算交给另一台 Windows 电脑，在 Windows 端装好并启动同一 Release 的 `Soda Compute Worker`，保持 ComfyUI 开着，再按 [Worker 指南](WINDOWS_WORKER.md) 配好共享任务目录。
6. 使用双机时，回到 Mac 网页端的「设置 → 设备连接」，填上主机和共享名。按系统提示登录共享目录后，核对一下实时 Worker 心跳和 ComfyUI 状态。

应用装在这个位置。

```text
/Applications/Soda Prompt Hub.app
```

第一次安装时，个人资料默认放在这里。

```text
$HOME/Documents/Soda Prompt Hub/prompt-library
```

如果本机已经有旧版目录 `$HOME/Documents/Codex/soda-person/prompt-library`，程序会接着沿用，不会重复复制。

## 第一次打开

进入工作台后，如果弹出「把推荐提示词资料装到本机」，核对各来源的名称和许可证提示后点「安装推荐资料库」，等下载和本地索引跑完就行。如果个别来源下载失败，后面可以在「设置 → 资料管理」里单独重试。

Kisegaeningyou 里的图片比较多，第一次下载会比纯文字仓库慢。AnimaDex 初次安装只包含仓库自带的角色、画师和作品缩略图样例。要完整公共目录的话，可以去 `animadex.net` 的 Account 页面生成一个 “Offline dataset export” token，按 AnimaDex 导入说明下载到独立的 `animadex-data` 目录。Soda Prompt Hub 不会保存 token，也不会把下好的数据写进 GitHub 仓库。点「暂时跳过」只是收起提醒，不影响后面的资料管理。

第一次进创作台会有[五步引导](images/1.4/quick-tour.png)，可以跳过，以后还能在「设置 → 新手引导」里重看。拖分隔线就能调栏宽，点顶栏的「专注」可以临时收起侧栏。每一页都会独立保存布局，想还原时点「恢复默认」就行。

## 每天使用

- Mac 从 Applications 启动，Windows 单机从开始菜单打开 Soda Prompt Hub。
- 关闭启动台窗口不会停掉服务，Core 还会继续在后台运行。
- 彻底退出时，Mac 在启动台或菜单栏选「退出并停止服务」，Windows 单机在托盘选「退出并停止本机服务」。只选「退出启动器」的话，后台服务还会留着。
- 页面打不开时，可以从启动台或菜单栏看日志，维护人员可以用源码包里的诊断脚本。

单用 Mac 就能查资料、写 Prompt、导入 OC，以及整理和打标数据集。需要连接 Windows 出图时，参考 [Windows Worker 指南](WINDOWS_WORKER.md)。

## 怎样确认安装正确

- 启动器提示就绪，点「打开工作台」能进入主导航。
- 点「提示词库」能显示检索和组合区域。
- 进入「画廊 → 本地画廊 → 全部」，能展开「添加图片与目录」并选择文件。
- 单机能直接进工作台，双机配对后可以在「设备连接」里看到实时状态。

安装遇到问题可以查[常见问题与排错](TROUBLESHOOTING.md)，平台验证范围见 [1.4.0 发行说明](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.0)。

## 从源码运行

先装好 Git 和 uv，下面这几条命令会检出 1.4.0 发行标签。

```bash
git clone --branch v1.4.0 https://github.com/cOkieeman/soda-prompt-hub.git
cd soda-prompt-hub
uv sync --locked
uv run --no-sync prompt-hub serve --host 127.0.0.1 --port 8765
```

启动后打开 `http://127.0.0.1:8765/`。资料目录和模型目录可以分别通过 `PROMPT_HUB_LIBRARY_ROOT`、`PROMPT_HUB_MODELS_ROOT` 指定。如果要在源码版里用打标和 MOSS 导出，按[可选依赖](OPTIONAL_MODELS.md)配好环境就行。
