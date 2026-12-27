# Linux 更新指南

通过 Git 克隆的程序可以使用更新脚本。解压 tar.gz 安装的程序请选择[从发行包更新](#从发行包更新)。升级前请等任务写入结束，备份个人资料，记下原端口、数据路径和 Worker 配置。

## 更新做了什么

`./deploy/linux/update.sh` 依次执行：

1. 打印更新前的用户数据度量（数据库大小 / 修改时间 / 资料库字节数）；
2. 检查工作区是否干净，有未提交改动时**拒绝更新**（可用 `--force` 覆盖）；
3. `git fetch --prune --tags`，然后 **只允许快进**（`git merge --ff-only`）；
4. `uv sync --locked` 同步依赖；
5. 重新生成已安装的 Core / Worker systemd unit，并收紧 Worker 配置权限；
6. 重启 Core、正在运行的 Worker（或直接运行的 Core 实例）；
7. 轮询 `/api/health` 确认服务恢复；
8. 再次打印数据度量并逐项比对，给出“资料库与数据库未发生改动”的结论。

脚本**不包含任何删除动作**，也不会触碰资料库、数据库、图片、Prompt、Workflow 与模型目录。

## 标准流程

```bash
cd <程序目录>
./deploy/linux/update.sh
# 或
soda-prompt-hub update
```

### 参数

| 参数 | 说明 |
| --- | --- |
| `--ref <分支或标签>` | 快进到指定引用（默认当前分支的上游跟踪分支） |
| `--force` | 允许在工作区有未提交改动时继续 |

### 更新前建议

```bash
# 备份个人资料（可选，但推荐在跨版本更新前做一次）
uv run --no-sync prompt-hub backup --destination ~/soda-backup
```

## 从发行包更新

发行包没有 Git 历史。把新包解压到单独的程序目录，旧目录先保留，便于核对和回退。

1. 从目标版本的发行页下载 tar.gz 和 `SHA256SUMS.txt`，在新目录[校验并解压](INSTALL.md#方式-b从-targz-发行包安装)。核对新包名和校验结果。
2. 确认没有运行中的任务，先停用正在运行的本机 Worker，再用 `soda-prompt-hub stop` 停止 Core。
3. 进入新解压的 `soda-prompt-hub` 目录，执行 `./deploy/linux/install.sh`，脚本会沿用已有安装记录中的数据位置。原来启用了 Worker 或使用其他安装选项的，请保留相应参数。不要把自定义资料路径改成默认路径。
4. 用 `soda-prompt-hub status` 检查新服务，在浏览器里核对项目、画廊和模型。如有 Worker，也要核对其进程和配置。确认新版本正常后再整理旧程序目录。

压缩包安装要回退时，返回保留的旧程序目录，按原安装参数重新运行安装脚本。跨版本回退前先确认旧程序能读取当前资料格式，备份不要覆盖。

## Git 安装的回滚

```bash
cd <程序目录>
git log --oneline -10          # 找到上一个版本提交
git switch --detach <提交>
uv sync --locked
systemctl --user restart soda-prompt-hub
curl http://127.0.0.1:8765/api/health
```

程序版本与个人数据分开保存。回退前先核对资料格式是否兼容，必要时在新目录验证升级前的备份。

## 常见问题

| 现象 | 说明 |
| --- | --- |
| `工作区有未提交改动，已停止` | 先提交或 stash 改动；确认无妨再加 `--force` |
| 快进失败（`fatal: Not possible to fast-forward`） | 本地分支与上游分叉了，需要人工合并后再更新 |
| 更新后健康检查失败 | `journalctl --user -u soda-prompt-hub -n 50`；必要时用上面的回滚步骤 |
| 数据统计发生变化 | 若你刚在界面里写入内容属正常；否则请检查差异 |
