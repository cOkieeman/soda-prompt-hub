# 商业分发与安装说明

Windows 请从 [Windows 1.4.0 修订 5](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.0-windows-r5) 下载，核对[Windows 安装包校验值](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0-windows-r5/Soda-Windows-1.4.0.5-Setup-SHA256SUMS.txt)。[其他平台](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.0)的软件和校验值保留在原发行页。

| 我用的设备 | 下载哪个文件 |
| --- | --- |
| Windows 10／11 x64 单机 | `Soda-Prompt-Hub-Desktop-1.4.0.5-Setup.exe` |
| Apple Silicon Mac | `Soda-Prompt-Hub-1.4.0-macOS-arm64.dmg` |
| 另一台负责计算的 Windows x64 电脑 | `Soda-Compute-Worker-1.4.0.5-Setup.exe` |
| Linux x86_64 | [实验性源码包](linux/INSTALL.md) `soda-prompt-hub-linux-x86_64-1.4.0-20261227.tar.gz` |
| 需要源码和构建脚本 | `Soda-Prompt-Hub-Source-1.4.0.zip` |

Windows 单机版管理本机 Core 和 Worker，无需配置共享目录。如果是用 Mac 管理另一台 Windows，就在 Windows 那台电脑上安装独立 Worker 并配置共享，两边保持同一个发行版本。

跨平台基础版本标为 `Pre-release`。Windows 安装器没有产品签名，Mac 应用采用 ad-hoc 签名，尚未公证。Mac 包已在 Apple Silicon 构建环境完成验证，实体 Mac 上的图形界面升级尚未实测。具体平台验证范围见发行页。

## 普通用户安装

### macOS Apple Silicon

1. 核对安装包的 SHA-256，再打开 DMG，将 `Soda Prompt Hub.app` 拖入 `Applications`。应用内置 Python 和依赖。
2. 如果系统提示无法验证开发者，按[排错说明](TROUBLESHOOTING.md)核对来源和提示。
3. 升级前先备份并选「退出并停止服务」，再覆盖 `/Applications/Soda Prompt Hub.app`。卸载程序可删除这个 App，个人资料另行保留。

构建器在每次更新代码、图标或运行时后重新签名，以 `codesign --verify --deep --strict` 检查应用。包内清单校验运行时与资源，DMG 另有 SHA-256。

### Windows 10/11 x64

1. 确认安装包来自本项目发行页，校验 SHA-256 后双击 Setup。若系统阻止，先保留提示并查阅[排错](TROUBLESHOOTING.md)。
2. 安装器使用当前 Windows 用户的目录，自动检查 WebView2 Runtime。Desktop 和 Worker 都包含 Python 3.12。桌面版另带 Node、Git、CPU 打标和 MOSS 导出所需依赖。
3. Windows 单机从开始菜单打开 Soda Prompt Hub，工作台默认地址是 `http://127.0.0.1:8777/`。另一台计算机上的独立 Worker 请按[首次配置](WINDOWS_WORKER.md#下载与首次配置)设置。
4. 升级前先备份并停止对应服务，再运行新版安装器。需要卸载时，从开始菜单或系统「已安装的应用」操作。

整理资料时不必启动 ComfyUI。用它出图前，请自行安装 ComfyUI、模型和节点，再按[示例](WORKFLOWS.md#海边汽水店)核对服务地址。

## 程序与个人数据

| 内容 | 默认位置 | 卸载时处理 |
|---|---|---|
| Mac App | `/Applications/Soda Prompt Hub.app` | 删除 App |
| Mac 个人资料 | `~/Documents/Soda Prompt Hub` | 保留 |
| Windows Desktop 程序 | `%LOCALAPPDATA%\Programs\Soda Prompt Hub` | 删除 |
| Windows Worker 程序 | `%LOCALAPPDATA%\Programs\Soda Compute Worker` | 删除 |
| Windows 个人资料 | `%USERPROFILE%\Documents\Soda Prompt Hub` | 保留 |
| Windows Worker 配置与日志 | `%LOCALAPPDATA%\Soda Prompt Hub\Compute Worker` | 保留 |
| Windows 单机 Worker 配置 | `%LOCALAPPDATA%\Soda Prompt Hub\Desktop Worker` | 保留 |

单机版和独立 Worker 的配置是分开保存的。把下载的安装包放在 D 盘，并不等于迁移了应用、AppData 或个人资料，也不要手动把已安装的程序目录拖到别处。

程序更新只会替换程序目录。数据库、提示词资料、图片、模型、Worker 配置、bridge 任务和日志都不会因为覆盖安装或卸载而被删除。如果确实要清除个人数据，请先做好备份，再手动删除对应的数据目录。

## 诊断与隐私

Windows Desktop 和 Worker 的主界面和托盘菜单都可以导出诊断 ZIP。诊断包只包含版本信息、有限的运行状态，以及最多 8 个日志文件的末尾 512 KiB，同时会对用户主目录、token、password、API key 和 Bearer 值做脱敏处理。以下内容不会打进诊断包。

- `worker-config.json`、数据库或完整 Prompt 库
- bridge 里的任务和返回图片
- 模型、LoRA、数据集原图或权重
- SMB 密码或外部模型 API Key

提交诊断包前，仍建议先自己打开检查一遍内容。

## 维护者发布检查

1. 确认 `pyproject.toml`、根 `RELEASE.json` 和 Worker `RELEASE.json` 都是目标版本，当前源码为 `1.4.0 stable`。
2. 在 Windows 构建两个 Setup，并核对 Microsoft WebView2 bootstrapper 的有效签名。
3. 在 Mac 构建自包含 DMG，运行 `hdiutil verify`，并验证 App 内 `MANIFEST.sha256`。
4. 在 Windows 实机执行 `deploy/windows-installer/test-lifecycle.ps1`，验证覆盖安装、包内 Python、卸载保留数据和重装。
5. 运行全量测试、Ruff、JavaScript 语法、两个 C# 工程 build 和 `git diff --check`。
6. 验证 Linux x86_64 源码包与全平台源码 ZIP，生成统一 SHA-256 清单，公布文件大小、签名状态和系统要求。
7. 发布前扫描绝对个人路径、凭据、真实 `worker-config.json`、`.venv`、`__pycache__` 与 `.pyc`。

每个版本单独记录原生安装、升级、卸载和重装结果。使用[手动验收清单](../MANUAL_ACCEPTANCE_GUIDE.md)区分实机验证、构建校验和未测项目。
对外商业再分发还需核对第三方组件许可及源码提供义务，尤其随包 Git，见[安装器分发边界](../deploy/windows-installer/README.md#当前刻意保留的限制)。
完成签名后仍需重新执行安装、升级、卸载和 hash 验收。
