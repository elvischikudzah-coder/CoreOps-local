; Inno Setup script: makes build\Vantora-Setup.exe from the release build (see build-windows.bat).
[Setup]
AppName=Vantora
AppVersion=1.0.0
AppPublisher=Vantora
DefaultDirName={autopf}\Vantora
DefaultGroupName=Vantora
OutputDir=..\build
OutputBaseFilename=Vantora-Setup
SetupIconFile=runner\resources\app_icon.ico
UninstallDisplayIcon={app}\vantora_desktop.exe
Compression=lzma2
SolidCompression=yes
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequiredOverridesAllowed=dialog

[Files]
Source: "..\build\windows\x64\runner\Release\*"; DestDir: "{app}"; Flags: recursesubdirs ignoreversion

[Icons]
Name: "{group}\Vantora"; Filename: "{app}\vantora_desktop.exe"
Name: "{autodesktop}\Vantora"; Filename: "{app}\vantora_desktop.exe"; Tasks: desktopicon

[Tasks]
Name: "desktopicon"; Description: "Create a desktop shortcut"; Flags: unchecked

[Run]
Filename: "{app}\vantora_desktop.exe"; Description: "Open Vantora"; Flags: nowait postinstall skipifsilent
