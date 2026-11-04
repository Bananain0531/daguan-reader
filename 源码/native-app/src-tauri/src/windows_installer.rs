//! Restricted Windows shell handoff. Never registered as a renderer command.
use std::{ffi::{OsStr,OsString},os::windows::ffi::{OsStrExt,OsStringExt},path::{Path,PathBuf}};
use transight_update_service::UpdateError;
use windows_sys::Win32::{Foundation::{CloseHandle,GetLastError},System::{SystemInformation::GetSystemDirectoryW,Com::{CoInitializeEx,CoUninitialize,COINIT_APARTMENTTHREADED,COINIT_DISABLE_OLE1DDE}},UI::{Shell::{ShellExecuteExW,SHELLEXECUTEINFOW,SEE_MASK_NOCLOSEPROCESS,SEE_MASK_NOASYNC,SEE_MASK_FLAG_NO_UI},WindowsAndMessaging::SW_SHOWNORMAL}};
fn error(code:&'static str)->UpdateError{UpdateError{code,message:"Windows 未完成安装交接；如取消了系统确认，可重新保存后重试。"}}
fn wide(value:&OsStr)->Vec<u16>{value.encode_wide().chain(Some(0)).collect()}
struct Plan { program:PathBuf, parameters:Option<OsString> }
fn plan(package:&Path,kind:&str,system:&Path)->Result<Plan,UpdateError>{
    if !package.is_absolute() || package.as_os_str().encode_wide().any(|v|v==0||v==34||v==10||v==13){return Err(error("invalid_package_path"));}
    match kind {
        "exe"=>Ok(Plan{program:package.to_owned(),parameters:None}),
        "msi"=>{let mut parameters=OsString::from("/i \"");parameters.push(package.as_os_str());parameters.push("\" /norestart");Ok(Plan{program:system.join("msiexec.exe"),parameters:Some(parameters)})},
        _=>Err(error("unsupported_installer")),
    }
}
pub(super) fn launch(package:&Path,kind:&str)->Result<(),UpdateError>{
    let mut directory=vec![0u16;32768];
    let count=unsafe{GetSystemDirectoryW(directory.as_mut_ptr(),directory.len() as u32)};
    if count==0 || count as usize>=directory.len(){return Err(error("installer_unavailable"));}
    let system=PathBuf::from(OsString::from_wide(&directory[..count as usize]));
    let plan=plan(package,kind,&system)?;
    let program=wide(plan.program.as_os_str());let parameters=plan.parameters.as_ref().map(|value|wide(value));let verb=wide(OsStr::new("open"));
    // This worker owns COM initialization and releases it only if initialization
    // succeeded. No installer is launched until the update service validates it.
    let com=unsafe{CoInitializeEx(std::ptr::null(),(COINIT_APARTMENTTHREADED|COINIT_DISABLE_OLE1DDE) as u32)};
    let mut info=SHELLEXECUTEINFOW::default();info.cbSize=std::mem::size_of::<SHELLEXECUTEINFOW>() as u32;
    info.fMask=SEE_MASK_NOCLOSEPROCESS|SEE_MASK_NOASYNC|SEE_MASK_FLAG_NO_UI;info.lpVerb=verb.as_ptr();info.lpFile=program.as_ptr();info.lpParameters=parameters.as_ref().map_or(std::ptr::null(),|value|value.as_ptr());info.nShow=SW_SHOWNORMAL;
    let accepted=unsafe{ShellExecuteExW(&mut info)}!=0;let last_error=if accepted{0}else{unsafe{GetLastError()}};
    if !info.hProcess.is_null(){unsafe{CloseHandle(info.hProcess)};}
    if com>=0 {unsafe{CoUninitialize()};}
    if !accepted{return Err(error(if last_error==1223{"installer_cancelled"}else{"installer_launch_failed"}));}Ok(())
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn fixed_launch_plan_preserves_unicode_and_spaces_without_renderer_arguments(){
        let package=Path::new(r"C:\私有 缓存\verified-123.msi");let system=Path::new(r"C:\Windows\System32");
        let msi=plan(package,"msi",system).unwrap();assert_eq!(msi.program,system.join("msiexec.exe"));assert_eq!(msi.parameters.unwrap(),OsString::from("/i \"C:\\私有 缓存\\verified-123.msi\" /norestart"));
        let exe=plan(Path::new(r"C:\私有 缓存\verified-123.exe"),"exe",system).unwrap();assert!(exe.parameters.is_none());assert!(plan(package,"cmd",system).is_err());
        assert!(plan(Path::new("relative.exe"),"exe",system).is_err());
    }
}
