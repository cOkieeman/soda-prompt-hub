# Mac 使用与维护

只用 Mac 就能整理图库、写提示词和审核数据集。想把计算交给另一台 Windows，可以在那台电脑上安装[独立 Worker](WINDOWS_WORKER.md)。项目和审核记录保存在 Mac。

## 启动、停止与诊断

从 [1.4.0 发行页](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.0)下载 `Soda-Prompt-Hub-1.4.0-macOS-arm64.dmg`。目前提供 Apple Silicon 版本。对照 `SHA256SUMS.txt` 校验后，将应用拖入 Applications。启动台就绪后打开工作台，默认地址为 `http://127.0.0.1:8765/`。应用位置如下。

```text
/Applications/Soda Prompt Hub.app
```

这是一个自包含应用，内置了 Python 和依赖，不需要提前装 Python，也不用首次运行安装脚本或自己准备外部 `.venv`。
个人资料默认保存在 `~/Documents/Soda Prompt Hub/prompt-library`。如果是旧安装沿用下来的目录，可能会继续使用原位置，具体以启动器“打开数据目录”显示的为准。日志入口指向 `~/Library/Logs/Soda Prompt Hub`。

- 双击应用会检查 Core、显示启动状态并提供工作台入口。
- 关闭窗口或点“收起窗口”只会隐藏启动台，Core 仍在后台运行。
- 点“退出启动器”会退出应用界面，同时保留 Core 运行。
- 点“退出并停止服务”可从启动台窗口或屏幕顶部菜单栏的应用图标里进入，注意这不是 Dock 上的右键菜单。
- 启动失败时窗口会显示错误信息，先看日志再重试，不要连续打开多个实例。

停服前先在 WebUI 里等扫描、打标、草稿等任务结束，或手动取消。停服按钮只在确认目标进程身份后才可用，程序会校验同一用户、Core 命令、端口和启动时间，确认无误才请求正常退出，也能识别并接管已有的匹配 Core。如果身份变化或退出超时就会报错，不会按端口强杀无关程序。“重启 Core”仍只作用于当前启动器启动的进程。停止 Mac Core 不会停止 Windows 独立 Worker。

## 连接 Windows

先在 Windows 上启动 ComfyUI 和独立的 Soda Compute Worker，再到 Mac WebUI 的“设置 → 设备连接”按配对引导保存主机和共享名称，并在系统窗口里完成 SMB 授权。密码由 macOS 钥匙串保存，不用填进 Prompt Hub。

启动器每 5 秒检查一次连接。“共享已连接”只说明任务目录可以访问，显示“已连接 · 可以计算”才表示 Worker 心跳持续正常且 ComfyUI 可用。心跳超过 25 秒会显示中断，之前的自检记录不能说明当前在线。连接恢复或断开时界面都会有状态反馈，未配对或 Windows 离线也不影响在 Mac 上整理已保存的资料。具体 Worker 配置见[Windows Worker 指南](WINDOWS_WORKER.md)。

## 安全更新顺序

1. 备份个人资料并确认没有正在写入的任务，外部原图请单独备份。
2. 下载目标构建的 DMG，核对日期、标签和 SHA-256。双机使用时，同时确认 Windows Worker 的版本。
3. 从当前启动器选择“退出并停止服务”，失败时先按日志排查原因。
4. 用 DMG 中的新 App 覆盖 Applications 中的旧 App，不拖动个人资料目录。
5. 从 Applications 启动新版，核对项目、个人配置和旧图。双机用户再看「设置 → 设备连接」中的实时状态。

覆盖 DMG 中的应用前请自己备份，旧版源码更新器的自动回滚不适用于这个安装方式。删除 App 会卸载程序，个人资料保留在原目录。

1.4.0 是预发布包，使用 ad-hoc 签名，尚未做 Developer ID 签名和 Apple 公证。Apple Silicon 构建环境已完成打包验证，实体 Mac 上的图形界面升级仍待验证。系统拦截时先看[排错](TROUBLESHOOTING.md)。

## 备份与恢复

先在「设置 → 资料管理 → 个人资料备份」点「创建完整备份」。[备份和恢复](USER_MANUAL_DRAFT.md#备份与恢复)里列出了要另外保管的文件。维护人员也可以在使用同一资料目录的源码环境运行以下命令。

```bash
uv run --no-sync prompt-hub backup
uv run --no-sync prompt-hub verify-backup /绝对路径/备份目录
uv run --no-sync prompt-hub restore /绝对路径/备份目录 \
  --destination "$HOME/Documents/Soda Prompt Hub/restore-tests/prompt-hub-YYYYMMDD"
```

恢复目标目录必须还不存在或是空的，核对无误后再决定是否切换为正式资料位置，不要覆盖正在使用的资料库。
外部数据集原图、公共资料来源和大模型并没有包含在个人数据备份里，请按需要另行保存。

## 维护附录：旧源码安装与轻量启动器

以下仅适用于维护人员和已有源码安装，不是 DMG 用户的必做步骤。

- 旧源码默认安装目录为 `$HOME/Applications/Soda Prompt Hub`，不要与 `/Applications/Soda Prompt Hub.app` 混淆。
- `deploy/mac` 的启动、停止、诊断和更新 `.command` 用于该源码安装。
- 更新源码安装时，完整解压新源码包，在新包的 `deploy/mac` 运行 `更新-Soda-Prompt-Hub.command`。更新器会先停服、备份资料和旧程序，再准备依赖并初始化，失败时会尝试恢复旧程序。
- 该更新器的旧程序快照默认保存在 `~/Library/Application Support/Soda Prompt Hub/program-backups`，不要以为普通 DMG 覆盖安装也有这项保障。

构建轻量启动器可使用下面这条命令。

```bash
uv run --no-sync python scripts/build_mac_portable_launcher.py \
  --runtime-root-hint "$HOME/Applications/Soda Prompt Hub"
```

它依赖外部源码运行环境。构建面向普通用户的自包含应用请改用下面这条命令。

```bash
.venv/bin/python scripts/build_mac_commercial_release.py
```

构建后要验证 App 的 manifest、ad-hoc 签名和 DMG 哈希。ad-hoc 签名不等于 Developer ID 签名或公证，正式签名后必须重新验收，不能复用原哈希。

## 自定义位置与监听

- `PROMPT_HUB_LIBRARY_ROOT` 指定个人资料目录。
- `PROMPT_HUB_MODELS_ROOT` 指定本地模型目录。
- `PROMPT_HUB_INSTALL_ROOT` 指定旧源码安装或更新目录，不能用来移动 DMG App。
- `PROMPT_HUB_PORT` 指定页面端口，默认是 8765。

普通用户不用设置这些变量。维护人员在启动、备份或恢复时，务必确认使用的是同一个资料位置。
默认监听 `127.0.0.1` 仅供本机访问，开启局域网监听属于高级配置，Mac 连 Windows 配对并不需要改这一项。
