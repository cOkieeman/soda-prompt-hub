#if Product == "desktop"
  #define DisplayName "Soda Prompt Hub"
  #define InstallId "{D85005E7-FC6D-47D4-9C08-AD92C2AD32D0}"
#else
  #define DisplayName "Soda Compute Worker"
  #define InstallId "{05E960F7-13CC-4383-8A57-06559F3CC409}"
#endif

[Setup]
AppName={#DisplayName} 增量更新
AppVersion={#BaseVersion}.{#Revision}
AppPublisher=Soda
AppVerName={#DisplayName} {#BaseVersion} · 修订 {#Revision}
VersionInfoVersion={#BaseVersion}.{#Revision}
OutputBaseFilename=Soda-{#Product}-{#BaseVersion}-r{#Revision}-Update
OutputDir={#OutputRoot}
CreateAppDir=no
CreateUninstallRegKey=no
Uninstallable=no
UsePreviousAppDir=no
DisableProgramGroupPage=yes
DisableReadyPage=no
RestartApplications=no
CloseApplications=no
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
SetupIconFile=..\desktop-ui\app-icon.ico
Compression=lzma2
SolidCompression=yes
WizardStyle=modern

[Files]
Source: "..\windows-shell\Updates\apply.py"; Flags: dontcopy
Source: "{#PatchFile}"; DestName: "payload.zip"; Flags: dontcopy

[Messages]
SetupWindowTitle={#DisplayName} 程序更新
ButtonNext=下一步(&N)
ButtonBack=上一步(&B)
ButtonInstall=更新(&U)
ButtonFinish=完成(&F)
ButtonCancel=取消(&C)
ReadyLabel1=准备更新 {#DisplayName} 到 {#BaseVersion} 修订 {#Revision}
ReadyLabel2a=点击“更新”开始核对并替换程序文件。请先保存工作并退出本程序及其后台服务。
WizardReady=确认更新
FinishedHeadingLabel=已完成程序更新
FinishedLabelNoIcons=可以重新打开 {#DisplayName}。以后发现新版本时会弹窗提醒，确认下载和安装后才会重启。

[Code]
var
  Folder: TInputDirWizardPage;

procedure InitializeWizard();
var
  Location, Key: String;
begin
  Key := 'Software\Microsoft\Windows\CurrentVersion\Uninstall\{#InstallId}_is1';
  if not RegQueryStringValue(HKCU64, Key, 'InstallLocation', Location) then
    Location := ExpandConstant('{localappdata}\Programs\{#DisplayName}');
  if ExpandConstant('{param:APPDIR|}') <> '' then
    Location := ExpandConstant('{param:APPDIR|}');
  Folder := CreateInputDirPage(wpWelcome, '更新 {#DisplayName}', '请选择已安装的 {#BaseVersion} 程序目录',
    '等任务完成后，请在系统托盘中选择“退出并停止”。本次只替换程序文件，保留个人设置和资料。', False, '');
  Folder.Add('安装位置');
  Folder.Values[0] := RemoveBackslashUnlessRoot(Location);
end;

function PrepareToInstall(var NeedsRestart: Boolean): String;
var
  Root, Python, Params: String;
  ErrorText: AnsiString;
  Code: Integer;
begin
  Result := '';
  if WizardSilent and (ExpandConstant('{param:APPDIR|}') = '') then begin
    Result := '静默更新必须明确指定程序目录。';
    exit;
  end;
  Root := RemoveBackslashUnlessRoot(Folder.Values[0]);
  Python := Root + '\runtime\python\pythonw.exe';
  if not (FileExists(Python) and FileExists(Root + '\{#DisplayName}.exe') and
          FileExists(Root + '\INSTALL_MODE.json') and FileExists(Root + '\PACKAGE_MANIFEST.sha256')) then begin
    Result := '未找到对应程序。请返回选择正确的 {#DisplayName} 安装目录。';
    exit;
  end;
  if not FileExists(ExpandConstant('{tmp}\apply.py')) then ExtractTemporaryFile('apply.py');
  if not FileExists(ExpandConstant('{tmp}\payload.zip')) then ExtractTemporaryFile('payload.zip');
  Params := '-I -B -X utf8 "' + ExpandConstant('{tmp}\apply.py') + '" --apply --bootstrap --root "' +
    Root + '" --product {#Product} --patch "' + ExpandConstant('{tmp}\payload.zip') + '" --sha256 {#PatchSHA}';
  if not Exec(Python, Params, Root, SW_HIDE, ewWaitUntilTerminated, Code) or (Code <> 0) then begin
    Result := '程序更新失败，请检查安装目录、版本和剩余空间。';
    if LoadStringFromFile(ExpandConstant('{tmp}\update-error.txt'), ErrorText) then
      Result := UTF8Decode(ErrorText);
  end;
end;
