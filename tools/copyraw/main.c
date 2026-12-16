// Namitaly Copy RAW 1.2 — one file that is both the installer and the app launcher.
//
// Run from anywhere (e.g. Downloads): installs into %LOCALAPPDATA%\Namitaly\CopyRAW,
//   writes CopyRAW.ps1, makes Desktop + Start menu shortcuts, then opens the app.
// Run from the install folder (the shortcuts point here): rewrites CopyRAW.ps1 if it is
//   missing or differs from the copy built into this exe, then starts it in PowerShell.
// Run with /uninstall: removes the shortcuts and the install folder.
#define WIN32_LEAN_AND_MEAN
#define COBJMACROS
#include <windows.h>
#include <shlobj.h>
#include <objbase.h>
#include <shobjidl.h>
#include <wchar.h>
#include "script.h" /* unsigned char SCRIPT[]; unsigned int SCRIPT_LEN; */

#define APP_TITLE L"Namitaly Copy RAW 1.2"

static void join(wchar_t *out, const wchar_t *a, const wchar_t *b) {
    lstrcpyW(out, a);
    size_t n = lstrlenW(out);
    if (n && out[n - 1] != L'\\') lstrcatW(out, L"\\");
    lstrcatW(out, b);
}

static int folder(int csidl, wchar_t *out) {
    return SUCCEEDED(SHGetFolderPathW(NULL, csidl | CSIDL_FLAG_CREATE, NULL, 0, out));
}

static void install_dir(wchar_t *out) {
    wchar_t base[MAX_PATH];
    folder(CSIDL_LOCAL_APPDATA, base);
    join(out, base, L"Namitaly");
    CreateDirectoryW(out, NULL);
    lstrcatW(out, L"\\CopyRAW");
    CreateDirectoryW(out, NULL);
}

/* Write the built-in script unless the file already holds exactly these bytes. */
static int write_script(const wchar_t *path) {
    HANDLE h = CreateFileW(path, GENERIC_READ, FILE_SHARE_READ, NULL, OPEN_EXISTING, 0, NULL);
    if (h != INVALID_HANDLE_VALUE) {
        LARGE_INTEGER sz;
        int same = 0;
        if (GetFileSizeEx(h, &sz) && sz.QuadPart == (LONGLONG)SCRIPT_LEN) {
            unsigned char *buf = (unsigned char *)HeapAlloc(GetProcessHeap(), 0, SCRIPT_LEN);
            DWORD got = 0;
            if (buf && ReadFile(h, buf, SCRIPT_LEN, &got, NULL) && got == SCRIPT_LEN)
                same = memcmp(buf, SCRIPT, SCRIPT_LEN) == 0;
            if (buf) HeapFree(GetProcessHeap(), 0, buf);
        }
        CloseHandle(h);
        if (same) return 1;
    }
    h = CreateFileW(path, GENERIC_WRITE, 0, NULL, CREATE_ALWAYS, FILE_ATTRIBUTE_NORMAL, NULL);
    if (h == INVALID_HANDLE_VALUE) return 0;
    DWORD put = 0;
    BOOL ok = WriteFile(h, SCRIPT, SCRIPT_LEN, &put, NULL) && put == SCRIPT_LEN;
    CloseHandle(h);
    return ok;
}

static int make_shortcut(const wchar_t *lnk, const wchar_t *target, const wchar_t *args, const wchar_t *dir, const wchar_t *desc) {
    IShellLinkW *sl = NULL;
    IPersistFile *pf = NULL;
    int ok = 0;
    if (FAILED(CoCreateInstance(&CLSID_ShellLink, NULL, CLSCTX_INPROC_SERVER, &IID_IShellLinkW, (void **)&sl))) return 0;
    IShellLinkW_SetPath(sl, target);
    IShellLinkW_SetArguments(sl, args ? args : L"");
    IShellLinkW_SetWorkingDirectory(sl, dir);
    IShellLinkW_SetDescription(sl, desc);
    IShellLinkW_SetIconLocation(sl, target, 0);
    if (SUCCEEDED(IShellLinkW_QueryInterface(sl, &IID_IPersistFile, (void **)&pf))) {
        ok = SUCCEEDED(IPersistFile_Save(pf, lnk, TRUE));
        IPersistFile_Release(pf);
    }
    IShellLinkW_Release(sl);
    return ok;
}

static int launch_app(const wchar_t *dir) {
    wchar_t ps1[MAX_PATH], cmd[2 * MAX_PATH + 160];
    join(ps1, dir, L"CopyRAW.ps1");
    wsprintfW(cmd, L"powershell.exe -NoProfile -ExecutionPolicy Bypass -STA -WindowStyle Hidden -File \"%s\"", ps1);
    STARTUPINFOW si; PROCESS_INFORMATION pi;
    ZeroMemory(&si, sizeof si); si.cb = sizeof si;
    si.dwFlags = STARTF_USESHOWWINDOW; si.wShowWindow = SW_HIDE;
    if (!CreateProcessW(NULL, cmd, NULL, NULL, FALSE, CREATE_NO_WINDOW, NULL, dir, &si, &pi)) return 0;
    CloseHandle(pi.hThread); CloseHandle(pi.hProcess);
    return 1;
}

static void shortcut_paths(wchar_t *desk, wchar_t *start, wchar_t *unst) {
    wchar_t d[MAX_PATH], p[MAX_PATH];
    folder(CSIDL_DESKTOPDIRECTORY, d);
    folder(CSIDL_PROGRAMS, p);
    join(desk, d, L"Copy RAW.lnk");
    join(start, p, L"Copy RAW.lnk");
    join(unst, p, L"Gỡ cài đặt Copy RAW.lnk");
}

static int uninstall(void) {
    if (MessageBoxW(NULL, L"Gỡ Copy RAW khỏi máy này?\n\nẢnh và thư mục trên NAS không bị ảnh hưởng.", APP_TITLE,
                    MB_YESNO | MB_ICONQUESTION) != IDYES) return 0;
    wchar_t dir[MAX_PATH], f[MAX_PATH], desk[MAX_PATH], start[MAX_PATH], unst[MAX_PATH];
    install_dir(dir);
    shortcut_paths(desk, start, unst);
    DeleteFileW(desk); DeleteFileW(start); DeleteFileW(unst);
    join(f, dir, L"CopyRAW.ps1"); DeleteFileW(f);
    join(f, dir, L"CopyRAW_v1.0_backup.ps1"); DeleteFileW(f);
    /* the running exe cannot delete itself: ask cmd to do it a moment after we exit */
    wchar_t exe[MAX_PATH], cmd[4 * MAX_PATH];
    join(exe, dir, L"CopyRAW.exe");
    wsprintfW(cmd, L"cmd.exe /c ping 127.0.0.1 -n 3 >nul & del /f /q \"%s\" & rmdir \"%s\"", exe, dir);
    STARTUPINFOW si; PROCESS_INFORMATION pi;
    ZeroMemory(&si, sizeof si); si.cb = sizeof si;
    if (CreateProcessW(NULL, cmd, NULL, NULL, FALSE, CREATE_NO_WINDOW, NULL, NULL, &si, &pi)) { CloseHandle(pi.hThread); CloseHandle(pi.hProcess); }
    MessageBoxW(NULL, L"Đã gỡ Copy RAW.", APP_TITLE, MB_OK | MB_ICONINFORMATION);
    return 0;
}

int WINAPI wWinMain(HINSTANCE hInst, HINSTANCE hPrev, PWSTR cmdLine, int show) {
    (void)hInst; (void)hPrev; (void)show;
    if (cmdLine && wcsstr(cmdLine, L"/uninstall")) return uninstall();

    wchar_t self[MAX_PATH], selfDir[MAX_PATH], dir[MAX_PATH], ps1[MAX_PATH];
    GetModuleFileNameW(NULL, self, MAX_PATH);
    lstrcpyW(selfDir, self);
    wchar_t *slash = wcsrchr(selfDir, L'\\');
    if (slash) *slash = 0;
    install_dir(dir);
    join(ps1, dir, L"CopyRAW.ps1");

    if (lstrcmpiW(selfDir, dir) == 0) {
        /* launcher: keep the script in step with this exe, then open the app */
        if (!write_script(ps1)) {
            MessageBoxW(NULL, L"Không ghi được file của app trong thư mục cài đặt.", APP_TITLE, MB_OK | MB_ICONERROR);
            return 1;
        }
        if (!launch_app(dir)) {
            MessageBoxW(NULL, L"Không mở được PowerShell để chạy Copy RAW.\nCopy RAW cần PowerShell có sẵn của Windows.", APP_TITLE, MB_OK | MB_ICONERROR);
            return 1;
        }
        return 0;
    }

    /* installer */
    wchar_t exe[MAX_PATH], desk[MAX_PATH], start[MAX_PATH], unst[MAX_PATH];
    join(exe, dir, L"CopyRAW.exe");
    int copied = 0;
    for (int i = 0; i < 10 && !copied; i++) { copied = CopyFileW(self, exe, FALSE); if (!copied) Sleep(500); }
    if (!copied || !write_script(ps1)) {
        MessageBoxW(NULL, L"Cài đặt chưa xong: không chép được file vào thư mục cài đặt.\nĐóng Copy RAW nếu đang mở rồi chạy lại bộ cài.", APP_TITLE, MB_OK | MB_ICONERROR);
        return 1;
    }
    CoInitialize(NULL);
    shortcut_paths(desk, start, unst);
    make_shortcut(desk, exe, NULL, dir, L"Namitaly Copy RAW");
    make_shortcut(start, exe, NULL, dir, L"Namitaly Copy RAW");
    make_shortcut(unst, exe, L"/uninstall", dir, L"Gỡ cài đặt Copy RAW");
    CoUninitialize();
    MessageBoxW(NULL, L"Đã cài xong Copy RAW 1.2!\n\nMở app từ biểu tượng Copy RAW trên Desktop hoặc trong menu Start.\nẢnh khách chọn theo mục (album, phóng, bàn, file) giờ được chép vào thư mục con riêng.", APP_TITLE, MB_OK | MB_ICONINFORMATION);
    launch_app(dir);
    return 0;
}
