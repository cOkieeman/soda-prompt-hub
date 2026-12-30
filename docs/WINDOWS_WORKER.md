# Windows Worker 完整指南

在 Mac 整理资料、交给另一台 Windows 出图时，把独立 Worker 装在 Windows 上。它从共享任务目录领取任务并调用这台电脑上的 ComfyUI。SMB 登录由系统处理，不用向局域网开放 ComfyUI 端口。

如果只用一台 Windows 电脑，请按[桌面版首次启动](QUICK_START.md#windows-单机首次启动)安装，桌面版已直接管理本机 Worker。

## 下载与首次配置

1. 打开 [Windows 1.4.1](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.1)，下载 `Soda-Compute-Worker-1.4.1-Setup.exe`。Mac 端请从[其他平台](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.0)下载 1.4.0 DMG。
2. Windows 安装器未签名。先核对 [Windows 安装包校验值](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.1/SHA256SUMS.txt)，遇到拦截时查看[排错说明](TROUBLESHOOTING.md)。
3. 在 Windows 安装并从开始菜单打开 Soda Compute Worker。安装器已包含 Python 3.12。
4. 在这台 Windows 电脑上启动 ComfyUI，确认实际地址能打开。Worker 默认连接 `http://127.0.0.1:8188`，如果自己的端口是 `8190`，就改成 `http://127.0.0.1:8190`。
5. 在「设置」确认共享任务目录和 ComfyUI 地址，按需填写 LoRA 和模型目录，点「保存并检查」。配置有效后，按界面状态确认接收服务已启动。
6. 回 Mac，在「设置 → 设备连接」保存主机与共享名称，在系统窗口完成首次授权。看到实时心跳和 ComfyUI 可用后再投递。

Worker 窗口可收到系统托盘。需要独立自检时先正常停止接收服务。旧版纯脚本包的操作见[便携包离线说明](../deploy/windows-worker/README-WINDOWS.md)。

## 四类路径

| 路径 | 作用 | 是否可在不同硬盘 |
|---|---|---|
| `bridge_root` | 与 Mac 交换任务和结果 | 是 |
| ComfyUI 目录 | Windows 本机执行出图 | 是 |
| `lora_roots` | 允许扫描的 LoRA 文件夹 | 是，可配置多个 |
| `model_roots` | Checkpoint、UNet、VAE 等目录 | 是，可分类配置 |

比如 Windows 共享 `D:\PromptHub-Bridge`，Mac 的 Finder 挂载后路径可能是 `/Volumes/PromptHub-Bridge`。在 Mac 页面里要填 Finder 看到的共享根目录，不要填 ComfyUI 或模型目录。

## 每天启动

```text
先开 ComfyUI → 再打开 Soda Compute Worker 并启动 → 最后从 Mac 投递
```

图形版请从主界面或系统托盘正常停止。如果有任务正处于 `processing` 状态，程序会拒绝停止，避免丢失正在生成或回传的结果。
维护脚本依然用 `Ctrl+C` 停止。意外关机后，先重新启动 ComfyUI，再启动 Worker，它会检查 `processing` 里还没结束的任务。单机锁也会防止同一台电脑同时启动两个 Worker。

图形设置只有在点击“保存并检查”时才会写入配置。如果已经有 `worker-config.json`，程序会先把它备份为 `worker-config.backup.json`，再通过同目录的临时文件完成原子替换，里面未识别的超时和身份字段也会保留。高级用户仍然可以从设置面板直接打开 JSON 文件。

## 版本与兼容性

Worker 启动后自动写入的 `worker-status.json` 会记录下面几项信息。

- `worker_version` 记录当前 Worker 版本
- `release_channel` 记录正式版、候选版或开发版通道
- `protocol_version` 记录 Mac 与 Windows 之间的通信协议版本
- `worker_build_sha256` 记录实际运行脚本的 SHA-256

Mac 设备页会分别显示“连接是否成功”和“Worker 版本是否合适”。只要协议兼容，版本较旧通常只会提示建议更新，不会误报断线。如果协议不兼容，就必须先更新 Worker。

状态文件记录上次检查的结果，是否实时在线要看 Worker 心跳和 ComfyUI 状态。Mac 启动器每 5 秒检查一次，心跳超过 25 秒就会提示中断。排查版本差异时，先核对发行标签、安装包 SHA-256 和实际执行脚本的构建哈希。

## 安全升级 Worker

1. 确认当前没有任务位于 `processing`，再从图形界面或托盘停止 Worker。
2. 运行新版 `Soda-Compute-Worker-<版本>-Setup.exe` 覆盖安装。
3. 启动新版 Worker。它会沿用原来的用户配置和日志目录，自动检查清单目录。
4. 在 Prompt Hub 的“设备连接”里重新检查，确认 Worker 版本和协议兼容。

高级用户如果继续使用便携 ZIP，建议解压到新目录并验证 manifest，再把旧目录里正在用的 `worker-config.json` 复制过去，不要反向覆盖新版示例文件。

发行 ZIP 不包含真实 `worker-config.json`、任务、模型、图片或登录信息。

## LoRA 和底模清单

在启动器「设置」里分别添加 LoRA 和底模所在的文件夹，保存后可直接同步。Worker 每次心跳只检查目录是否可用。外接盘重新连上后，等下一次心跳再同步即可。单独的「运行自检」仅供排障。

Worker 只读取配置白名单里的路径。它会回传名称、类型、相对路径、大小、修改时间、metadata、Civitai 来源和同名预览图，不会读取权重内容，也不会把大权重文件复制到 Mac。

模型清单支持 Checkpoint、Diffusion Model/UNet、VAE、Text Encoder、放大模型和 ControlNet。
LoRA Manager 检查可运行 `3-检查LoRAManager.ps1`，结果写入共享目录的 `diagnostics`。

## ComfyUI workflow

Worker 接收 ComfyUI 的 API 格式 JSON。可以先用[空白测试图工作流](../deploy/windows-worker/examples/comfyui-smoke-empty-image-v1.json)验证任务领取、回传和 SHA-256 校验。它生成 128 × 128 的空白图，无需加载底模。想看有模型的例子，可对照[海边汽水店](WORKFLOWS.md#海边汽水店)准备文件。

## 共享目录

| 目录 | 含义 |
|---|---|
| `outbox` | Mac 新投递的任务 |
| `processing` | Worker 已领取或正在执行 |
| `inbox` | Windows 已返回、等待 Mac 验收 |
| `completed` | 已完成任务记录 |
| `failed` | 失败或取消记录 |
| `packages` | ComfyUI API workflow 包 |
| `datasets` | Mac 交付给 Windows 的冻结数据集 |
| `diagnostics` | 自检和插件检查结果 |

## 安全边界

- ComfyUI URL 只允许 `127.0.0.1`、`localhost` 或 `::1`。
- 任务路径不能越过共享目录。
- manifest 和输出文件都做 SHA-256 校验。
- Worker 不保存 SMB 密码、API Key 或 token。
- 当前正式执行 ComfyUI 出图以及 LoRA/模型只读清单，训练仍在 Windows 现有工具里操作。
