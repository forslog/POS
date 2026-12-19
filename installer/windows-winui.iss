#define AppVersion GetEnv("POS_APP_VERSION")
#define SourceDir GetEnv("POS_SOURCE_DIR")
#define OutputDir GetEnv("POS_OUTPUT_DIR")
#define IconFile GetEnv("POS_ICON_FILE")

[Setup]
AppId={{9B7D2E54-4C1F-49A3-8D67-1F3C9A8E2B41}
AppName=FORSLOG POS Desktop (WinUI 3)
AppVersion={#AppVersion}
AppPublisher=FORSLOG
DefaultDirName={autopf}\FORSLOG\POS-Desktop
DefaultGroupName=FORSLOG POS Desktop
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
PrivilegesRequired=admin
OutputDir={#OutputDir}
OutputBaseFilename=POS-WinUI3-Setup-v{#AppVersion}
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
SetupIconFile={#IconFile}
UninstallDisplayIcon={app}\forslog.ico
DisableProgramGroupPage=yes

[Languages]
Name: "french"; MessagesFile: "compiler:Languages\French.isl"

[Tasks]
Name: "desktopicon"; Description: "Créer un raccourci sur le bureau"; Flags: unchecked

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\FORSLOG POS Desktop"; Filename: "{app}\ForslogPOS.Desktop.exe"; IconFilename: "{app}\forslog.ico"
Name: "{autodesktop}\FORSLOG POS Desktop"; Filename: "{app}\ForslogPOS.Desktop.exe"; IconFilename: "{app}\forslog.ico"; Tasks: desktopicon

[Run]
Filename: "{app}\ForslogPOS.Desktop.exe"; Description: "Lancer FORSLOG POS Desktop"; Flags: postinstall nowait skipifsilent
