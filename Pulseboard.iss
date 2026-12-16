#define MyAppName "Pulseboard"
#define MyAppVersion "1.0.0"
#define MyAppPublisher "Pulseboard"
#define MyAppExeName "Click to Open.bat"

[Setup]
AppId={{4B2D7A8E-1F36-4C8A-9D50-72EAC612B093}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppPublisher={#MyAppPublisher}
LicenseFile=..\LICENSE.txt
DefaultDirName={localappdata}\Programs\Pulseboard
DefaultGroupName={#MyAppName}
DisableProgramGroupPage=yes
OutputDir=..\dist
OutputBaseFilename=Pulseboard-Setup-{#MyAppVersion}
SetupIconFile=..\Pulseboard.ico
UninstallDisplayIcon={app}\Pulseboard.ico
PrivilegesRequired=lowest
Compression=lzma2
SolidCompression=yes
WizardStyle=modern

[Tasks]
Name: "desktopicon"; Description: "Create a &desktop shortcut"; GroupDescription: "Additional shortcuts:"

[Files]
Source: "..\index.html"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\styles.css"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\app.js"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\monitor.ps1"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\Click to Open.bat"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\Pulseboard.svg"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\Pulseboard.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "..\LICENSE.txt"; DestDir: "{app}"; DestName: "LICENSE.txt"; Flags: ignoreversion

[Icons]
Name: "{autoprograms}\Pulseboard"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\Pulseboard.ico"
Name: "{autodesktop}\Pulseboard"; Filename: "{app}\{#MyAppExeName}"; WorkingDir: "{app}"; IconFilename: "{app}\Pulseboard.ico"; Tasks: desktopicon

[Run]
Filename: "{app}\{#MyAppExeName}"; Description: "Launch Pulseboard"; WorkingDir: "{app}"; Flags: postinstall shellexec skipifsilent nowait unchecked
