; Inno Setup script: makes build\CoreOps-Setup.exe from the release build (see build-windows.bat).
[Setup]
AppName=CoreOps
AppVersion=1.0.0
AppPublisher=CoreOps
DefaultDirName={autopf}\CoreOps
DefaultGroupName=CoreOps
OutputDir=..\build
OutputBaseFilename=CoreOps-Setup
SetupIconFile=runner\resources\app_icon.ico
UninstallDisplayIcon={app}\coreops_desktop.exe
Compression=lzma2
SolidCompression=yes
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequiredOverridesAllowed=dialog

[Files]
Source: "..\build\windows\x64\runner\Release\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{group}\CoreOps"; Filename: "{app}\coreops_desktop.exe"
Name: "{autodesktop}\CoreOps"; Filename: "{app}\coreops_desktop.exe"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: unchecked

[Run]
Filename: "{app}\coreops_desktop.exe"; Description: "Open CoreOps"; Flags: nowait postinstall skipifsilent
