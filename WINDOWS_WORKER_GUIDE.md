# Windows Worker 交付说明

Mac 管理另一台 Windows 电脑时，从 [Windows 1.4.0 修订 5](https://github.com/cOkieeman/soda-prompt-hub/releases/tag/v1.4.0-windows-r5)下载 `Soda-Compute-Worker-1.4.0.5-Setup.exe`。安装后从开始菜单打开控制台，按[Windows Worker 指南](docs/WINDOWS_WORKER.md)配置 ComfyUI 和共享任务目录。

[Windows 单机版](docs/QUICK_START.md#windows-单机首次启动)已经管理本机 Worker，不用单独安装这份执行器。

使用纯脚本便携包的维护人员可按[离线教程](deploy/windows-worker/README-WINDOWS.md)操作。

```text
校验发行包 → 0-首次配置.bat → 启动 ComfyUI → 1-先自检.bat → 2-启动Worker.bat
```

版本兼容、升级和 Mac/Windows 文件关系分别见：

- [正式版本体系](docs/RELEASES.md)
- [设备与文件关系](docs/ARCHITECTURE.md)
- [常见问题与排错](docs/TROUBLESHOOTING.md)
