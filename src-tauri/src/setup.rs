//! Coordination with windows/shutdown.nsh. Only the installer holds the
//! request open. A crashed/cancelled setup cannot leave a shutdown flag on disk.
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use std::path::Path;
use windows_sys::Win32::System::Threading::{
    CreateEventW, OpenEventW, SetEvent, SYNCHRONIZATION_SYNCHRONIZE,
};

pub struct Shutdown {
    request: Vec<u16>,
    saved: OwnedHandle,
}

impl Shutdown {
    pub fn register() -> Option<Self> {
        Self::for_exe(&std::env::current_exe().ok()?)
    }

    pub(crate) fn for_exe(exe: &Path) -> Option<Self> {
        // '|' is forbidden in Windows filenames. Keep portable installations
        // and release channels independent, even when the EXE names match.
        let key = exe.to_str()?.trim_start_matches(r"\\?\").replace('\\', "|");
        let name = |kind: &str| {
            format!(r"Local\VL-{kind}-{key}")
                .encode_utf16()
                .chain([0])
                .collect::<Vec<_>>()
        };
        let saved = name("Saved");
        // SAFETY: NUL-terminated name, default security, non-inheritable handle.
        let handle = unsafe { CreateEventW(std::ptr::null(), 1, 0, saved.as_ptr()) };
        if handle.is_null() {
            return None;
        }
        Some(Self {
            request: name("Setup"),
            // SAFETY: CreateEventW returned a new owned handle.
            saved: unsafe { OwnedHandle::from_raw_handle(handle) },
        })
    }

    pub fn requested(&self) -> bool {
        // SAFETY: request stays NUL-terminated for the lifetime of self.
        let handle = unsafe { OpenEventW(SYNCHRONIZATION_SYNCHRONIZE, 0, self.request.as_ptr()) };
        if handle.is_null() {
            return false;
        }
        // SAFETY: close only our temporary reference to the setup event.
        drop(unsafe { OwnedHandle::from_raw_handle(handle) });
        true
    }

    pub fn confirm(&self) {
        // SAFETY: the manual-reset event stays alive throughout the call.
        unsafe { SetEvent(self.saved.as_raw_handle()) };
    }
}
