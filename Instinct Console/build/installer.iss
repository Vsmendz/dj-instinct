#define Product "Instinct Console"
#define ExeName "Instinct Console.exe"
#ifndef AppVersion
  #error Informe a versao por /DAppVersion ou use installer.py
#endif
[Setup]
AppId={{B2228D58-F2E9-4B9F-9943-59B81CFF25AF}
AppName={#Product}
AppVersion={#AppVersion}
AppPublisher=Vsmendz
AppPublisherURL=https://github.com/Vsmendz/dj-instinct
AppSupportURL=https://github.com/Vsmendz/dj-instinct/issues
AppUpdatesURL=https://github.com/Vsmendz/dj-instinct/releases
VersionInfoVersion={#AppVersion}.0
DefaultDirName={localappdata}\Programs\{#Product}
DefaultGroupName={#Product}
DisableProgramGroupPage=yes
AllowNoIcons=yes
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
WizardStyle=modern
OutputDir=..\release
OutputBaseFilename=Instinct-Console-{#AppVersion}-Setup-x64
UninstallDisplayIcon={app}\{#ExeName}
Compression=lzma2/fast
SolidCompression=yes
SetupLogging=yes
CloseApplications=yes
RestartApplications=no

[Languages]
Name: "brazilianportuguese"; MessagesFile: "compiler:Languages\BrazilianPortuguese.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "..\Windows-{#AppVersion}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{group}\{#Product}"; Filename: "{app}\{#ExeName}"; WorkingDir: "{app}"
Name: "{autodesktop}\{#Product}"; Filename: "{app}\{#ExeName}"; WorkingDir: "{app}"; Tasks: desktopicon

[Run]
Filename: "{app}\{#ExeName}"; WorkingDir: "{app}"; Description: "{cm:LaunchProgram,{#Product}}"; Flags: nowait postinstall skipifsilent
