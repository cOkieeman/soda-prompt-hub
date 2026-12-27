# 在 Linux 上使用 Soda Prompt Hub

Linux x86_64 随 1.4.0 一起发布，目前为实验版。它提供源码压缩包和用户级安装脚本。先准备 `uv`、`curl` 和可联网的环境。默认使用 systemd 用户服务，无 systemd 用户会话时可以[手动启动](INSTALL.md#常用参数)。

## 快速开始

从 [1.4.0 发行页](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.0)下载 [Linux x86_64 压缩包](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/soda-prompt-hub-linux-x86_64-1.4.0-20261227.tar.gz)和 [SHA256SUMS.txt](https://github.com/cOkieeman/soda-prompt-hub/releases/download/v1.4.0/SHA256SUMS.txt)。把两份文件放在同一个空目录，在该目录校验并解压。核对输出中有这个 tar.gz 的 `OK` 再继续。

```bash
sha256sum --check --ignore-missing SHA256SUMS.txt
```

```bash
tar -xzf soda-prompt-hub-linux-x86_64-1.4.0-20261227.tar.gz
cd soda-prompt-hub
./deploy/linux/install.sh
```

看到健康检查通过后，打开 <http://127.0.0.1:8765/>。有桌面环境时也可以从应用菜单点 Soda Prompt Hub。安装脚本在程序目录里创建 `.venv`，安装完仍需保留这个目录。默认资料和模型目录在 `~/.local/share/soda-prompt-hub/`。

| 操作 | 命令 |
| --- | --- |
| 检查服务 | `soda-prompt-hub status` |
| 启动或停止 | `soda-prompt-hub start` 或 `soda-prompt-hub stop` |
| 重启 | `soda-prompt-hub restart` |
| 查看日志 | `soda-prompt-hub logs` |

## 支持状态

- 可在浏览器中整理提示词、图库、角色和训练数据。如何准备可选的打标与导出依赖，见[本地模型](../OPTIONAL_MODELS.md#源码运行依赖)。
- 需要本机 Compute Worker 时按[Worker 指南](WORKER.md)使用 `./deploy/linux/install.sh --with-worker`，另备可访问的 ComfyUI 和模型。Linux 使用本地任务目录。Mac 与 Windows 的 SMB 配对流程只适用于对应桌面版。
- 正式训练请在自己的训练器里进行。Linux 发行包不含模型权重或私有配置。

## 安装和更新

[安装指南](INSTALL.md)列出了 Git 安装、端口、数据目录和卸载方法。压缩包安装后按[发行包升级](UPDATE.md#从发行包更新)更换程序，Git 安装时才用 `soda-prompt-hub update`。升级前备份个人数据，保留旧程序和自定义启动参数。

## 怎么验证

```bash
scripts/linux/check-env.sh
./deploy/linux/status.sh
curl http://127.0.0.1:8765/api/health
```

本仓库的 [Linux CI](../../.github/workflows/linux.yml)包含代码检查、Ubuntu 22.04 和 24.04 测试以及 systemd 用户服务检查。具体结论见[各次构建记录](https://github.com/cOkieeman/soda-prompt-hub/actions/workflows/linux.yml)。

## 文档索引

| 文档 | 内容 |
| --- | --- |
| [INSTALL.md](INSTALL.md) | 安装步骤、参数、目录布局、排错 |
| [UPDATE.md](UPDATE.md) | 安全更新、回滚、从发行包更新 |
| [COMPATIBILITY_AUDIT.md](COMPATIBILITY_AUDIT.md) | 平台耦合审计（§10 实测、§11 复核、§12 CI 发现） |
| [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) | 设计决策、阶段计划、验收证据与待办 |
| [DEV_ENVIRONMENT.md](DEV_ENVIRONMENT.md) | WSL2 开发/测试环境的实际状态 |
| [WORKER.md](WORKER.md) | Linux Compute Worker：安装、配置、桥接协议、验证结果与限制 |

## 许可与署名

Linux 适配最初由社区在 [TPSROG 的仓库](https://github.com/TPSROG/soda-prompt-hub)开发。兼容性审计、阶段计划和环境记录保留当时的分支、版本与测试结果。当前安装请使用上方的 1.4.0 发行文件。

代码沿用 [MIT License](../../LICENSE)。第三方提示词、图片、模型、工作流和数据集遵循各自来源的许可或使用条款。
