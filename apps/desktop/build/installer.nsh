; AirBridge NSIS custom hook — gỡ sạch khóa HKCU Explorer context menu khi người dùng gỡ cài đặt.
; Chỉ đụng HKCU (không yêu cầu quyền Administrator, không đụng khóa hệ thống khác).
!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\*\shell\AirBridgeSendToiPhone"
!macroend
