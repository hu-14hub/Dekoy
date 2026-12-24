Unicode True
RequestExecutionLevel user
!include MUI2.nsh
!include x64.nsh
!include WinVer.nsh
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\DEKOY.Desktop"
!define WV "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
!define MUI_ICON "${CACHE}\..\webview2\dekoy.ico"
!define MUI_UNICON "${MUI_ICON}"
Name "DEKOY"
OutFile "${TARGET}"
InstallDir "$LOCALAPPDATA\Programs\DEKOY Desktop"
InstallDirRegKey HKCU "${KEY}" "InstallLocation"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "DEKOY"
VIAddVersionKey "FileDescription" "DEKOY for Windows"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "DEKOY contributors"
SetCompressor lzma
SetCompressorDictSize 16
ShowInstDetails nevershow
!define MUI_WELCOMEPAGE_TEXT "Install DEKOY for your Windows account.$\r$\n$\r$\nIncludes the native MPV player, Anime4K shaders, AutoSync with Silero and ONNX Runtime, Node.js and the Microsoft WebView2 Runtime. Your library and viewing history stay in your Windows profile."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\DEKOY.exe"
!insertmacro MUI_PAGE_FINISH
!define MUI_UNCONFIRMPAGE_TEXT_TOP "Remove DEKOY from this computer? Your library, settings and local media will be kept."
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

!macro Fail reason
  MessageBox MB_OK|MB_ICONSTOP "${reason}" /SD IDOK
  SetErrorLevel 1
  Abort
!macroend
!macro CheckClosed
  FindWindow $0 "DekoyDesktop"
  ${If} $0 != 0
    !insertmacro Fail "Close DEKOY and try again."
  ${EndIf}
!macroend

Function .onInit
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    !insertmacro Fail "DEKOY requires 64-bit Windows 10 or later."
  ${EndIf}
FunctionEnd

Function CheckWebView
  SetRegView 32
  ReadRegStr $0 HKLM "${WV}" "pv"
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    ReadRegStr $0 HKCU "${WV}" "pv"
  ${EndIf}
FunctionEnd

Section
  !insertmacro CheckClosed
  ReadRegStr $1 HKCU "${KEY}" "InstallLocation"
  ${If} $1 == ""
    IfFileExists "$INSTDIR\*.*" conflict 0
    IfFileExists "$SMPROGRAMS\DEKOY Desktop.lnk" conflict ready
    conflict:
    !insertmacro Fail "A DEKOY Desktop folder or shortcut already exists. Move it aside and retry."
  ${ElseIf} $1 != $INSTDIR
    !insertmacro Fail "Remove the existing installation before changing locations."
  ${EndIf}
  ready:
  Call CheckWebView
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    InitPluginsDir
    SetOutPath "$PLUGINSDIR"
    SetCompress off
    File "/oname=WebView2.exe" "${CACHE}\WebView2.exe"
    SetCompress auto
    ExecWait '"$PLUGINSDIR\WebView2.exe" /silent /install' $1
    Call CheckWebView
    ${If} $0 == ""
    ${OrIf} $0 == "0.0.0.0"
      !insertmacro Fail "WebView2 installation failed. Check Windows setup permissions and retry."
    ${EndIf}
  ${EndIf}
  ; Remove only obsolete ip@2.0.1 files left by earlier packages.
  Delete "$INSTDIR\streaming\node_modules\ip\lib\ip.js"
  Delete "$INSTDIR\streaming\node_modules\ip\README.md"
  RMDir "$INSTDIR\streaming\node_modules\ip\lib"
  IfFileExists "$INSTDIR\streaming\node_modules\ip\lib\ip.js" 0 trackerClean
    !insertmacro Fail "Could not remove the obsolete tracker dependency."
  trackerClean:
  SetOverwrite on
  !include "${CACHE}\install.nsh"
  SetOutPath "$INSTDIR"
  ClearErrors
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortCut "$SMPROGRAMS\DEKOY Desktop.lnk" "$INSTDIR\DEKOY.exe"
  IfErrors 0 +3
  SetErrorLevel 1
  Abort
  WriteRegStr HKCU "${KEY}" "DisplayName" "DEKOY"
  WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${KEY}" "DisplayIcon" "$INSTDIR\DEKOY.exe"
  WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${KEY}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  !insertmacro CheckClosed
  ReadRegStr $0 HKCU "${KEY}" "InstallLocation"
  ${If} $0 != $INSTDIR
    !insertmacro Fail "Run the registered DEKOY uninstaller from Windows Settings."
  ${EndIf}
  !include "${CACHE}\remove.nsh"
  Delete "$SMPROGRAMS\DEKOY Desktop.lnk"
  DeleteRegKey HKCU "${KEY}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR\runtime"
  RMDir "$INSTDIR\vad"
  RMDir "$INSTDIR\Anime4K"
  RMDir "$INSTDIR\art"
  RMDir "$INSTDIR\logos"
  RMDir "$INSTDIR\streaming"
  RMDir "$INSTDIR\anilist"
  RMDir "$INSTDIR"
SectionEnd
