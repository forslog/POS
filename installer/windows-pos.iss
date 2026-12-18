#define AppVersion GetEnv("POS_APP_VERSION")
#define SourceDir GetEnv("POS_SOURCE_DIR")
#define OutputDir GetEnv("POS_OUTPUT_DIR")
#define IconFile GetEnv("POS_ICON_FILE")

[Setup]
AppId={{7E4C08E1-64C9-4B86-9B5B-9B2C8A5F6E13}
AppName=FORSLOG POS
AppVersion={#AppVersion}
AppPublisher=FORSLOG
DefaultDirName={autopf}\FORSLOG\POS
DefaultGroupName=FORSLOG POS
ArchitecturesAllowed=x64
ArchitecturesInstallIn64BitMode=x64
PrivilegesRequired=admin
OutputDir={#OutputDir}
OutputBaseFilename=POS-Setup-v{#AppVersion}
Compression=lzma2/ultra64
SolidCompression=yes
WizardStyle=modern
SetupIconFile={#IconFile}
UninstallDisplayIcon={app}\forslog.ico
DisableProgramGroupPage=yes

[Tasks]
Name: "desktopicon"; Description: "Créer un raccourci sur le bureau"; Flags: unchecked

[Files]
Source: "{#SourceDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs

[Icons]
Name: "{autoprograms}\FORSLOG POS"; Filename: "{app}\ForslogPOSWindows.exe"
Name: "{autodesktop}\FORSLOG POS"; Filename: "{app}\ForslogPOSWindows.exe"; Tasks: desktopicon

[Run]
Filename: "{app}\ForslogPOSWindows.exe"; Description: "Lancer FORSLOG POS"; Flags: postinstall nowait skipifsilent
