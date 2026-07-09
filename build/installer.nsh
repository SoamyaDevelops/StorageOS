!macro customHeader
  BrandingText "StorageOS - Official Windows Storage Manager"
!macroend

!macro customInit
  # Prevent installing while the application is already running
  System::Call "kernel32::CreateMutex(p 0, i 0, t 'StorageOSMutex') p .r0"
  System::Call "kernel32::GetLastError() i .r1"
  ${If} $1 != 0
    MessageBox MB_OK|MB_ICONEXCLAMATION "StorageOS is currently running. Please close the application before running the installer."
    Abort
  ${EndIf}
!macroend

!macro customInstall
  # Add "Scan with StorageOS" context menu entry for directories in Windows Explorer
  WriteRegStr HKCR "Directory\shell\StorageOS" "" "Scan with StorageOS"
  WriteRegStr HKCR "Directory\shell\StorageOS" "Icon" "$INSTDIR\StorageOS.exe,0"
  WriteRegStr HKCR "Directory\shell\StorageOS\command" "" '"$INSTDIR\StorageOS.exe" "%1"'
!macroend

!macro customUnInstall
  # Clean up Windows Explorer context menu entries
  DeleteRegKey HKCR "Directory\shell\StorageOS"
!macroend
