; Offline, per-user installer for Finch for Windows.
; Pass the absolute paths of APP_DIR and OUT_FILE and the VERSION to makensis.
Unicode True
RequestExecutionLevel user
SetCompressor zlib
!include "MUI2.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"
!define REG_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\app.finch.finance"

Name "Finch"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\Finch"
BrandingText "Finch  ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Finch"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "Finch for Windows 11"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Finch contributors"

!define MUI_ICON "${ROOT}\Finch.ico"
!define MUI_UNICON "${ROOT}\Finch.ico"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Install Finch"
!define MUI_WELCOMEPAGE_TEXT "Keep your accounts, budgets and investments together, even when offline.$\r$\n$\r$\nSetup adds Finch to your Start menu. Your financial records stay in a local SQLite database for your Windows account.$\r$\n$\r$\nThis offline build is for Windows 11 x64. Close Finch before upgrading."
!define MUI_FINISHPAGE_RUN "$INSTDIR\Finch.exe"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!define MUI_UNCONFIRMPAGE_TEXT_TOP "Remove Finch from this account? Your local financial records, recovery copies and exports will be preserved."
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP "This package requires 64-bit Windows."
    Abort
  ${EndIf}
FunctionEnd

Section "Finch"
  SetShellVarContext current
  SetRegView 64
  SetOutPath "$INSTDIR"
  File /r "${APP_DIR}\*.*"
  File "${ROOT}\Finch.ico"
  File "${ROOT}\updates\Finch.Update.exe"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$SMPROGRAMS\Finch.lnk" "$INSTDIR\Finch.exe" "" "$INSTDIR\Finch.ico"
  WriteRegStr HKCU "${REG_KEY}" "DisplayName" "Finch"
  WriteRegStr HKCU "${REG_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${REG_KEY}" "DisplayIcon" "$INSTDIR\Finch.ico"
  WriteRegStr HKCU "${REG_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${REG_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKCU "${REG_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${REG_KEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKCU "${REG_KEY}" "EstimatedSize" $0
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  SetRegView 64
  ClearErrors
  Delete "$INSTDIR\Finch.exe"
  IfErrors 0 +3
    MessageBox MB_ICONEXCLAMATION "Close Finch, then run the uninstaller again."
    Abort
  Delete "$INSTDIR\Finch.Update.exe"
  Delete "$SMPROGRAMS\Finch.lnk"
  Delete "$INSTDIR\Finch.ico"
  !include "${ROOT}\.cache\remove-installed.nsh"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DeleteRegKey HKCU "${REG_KEY}"
SectionEnd
