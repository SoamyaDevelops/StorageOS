!macro customHeader
  BrandingText "StorageOS - Official Windows Storage Manager"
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
