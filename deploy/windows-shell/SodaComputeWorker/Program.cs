using System.Threading;

namespace SodaPromptHub.ComputeWorker;

internal static class Program
{
    private const string InstanceEventName = @"Local\SodaPromptHub.ComputeWorker.Show";

    [STAThread]
    private static void Main()
    {
        using var instanceEvent = new EventWaitHandle(
            false,
            EventResetMode.AutoReset,
            InstanceEventName,
            out var isFirstInstance);
        if (!isFirstInstance)
        {
            instanceEvent.Set();
            return;
        }

        ApplicationConfiguration.Initialize();
        try
        {
            SodaPromptHub.Updates.VersionTransition.Finish(AppContext.BaseDirectory, "worker");
        }
        catch (Exception error)
        {
            MessageBox.Show($"未能完成版本升级。请关闭占用文件的程序后重试，或使用完整安装包。\n{error.Message}",
                "Soda · 更新未完成", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            return;
        }
        using var shell = new ShellForm();
        var restoreRegistration = ThreadPool.RegisterWaitForSingleObject(
            instanceEvent,
            (_, _) =>
            {
                if (shell.IsHandleCreated && !shell.IsDisposed)
                {
                    shell.BeginInvoke(new Action(shell.RestoreFromTray));
                }
            },
            null,
            Timeout.Infinite,
            false);
        try
        {
            Application.Run(shell);
        }
        finally
        {
            restoreRegistration.Unregister(null);
        }
    }
}
