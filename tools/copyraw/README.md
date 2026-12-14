# Copy RAW 1.1 (phòng hậu kỳ)

- `CopyRAW.ps1`: app (PowerShell + WPF). Tab **Khách chọn** gọi `raw_copy_queue()` trên Supabase, chép RAW ảnh khách chọn từ `albums.nas_folder` sang `Thư mục hậu kỳ\Tên album`, rồi ghi `raw_copied_at` / `raw_copy_note`.
- `main.c`: vừa là bộ cài vừa là `CopyRAW.exe` khởi chạy app. Mã `CopyRAW.ps1` được nhúng vào exe, và exe ghi lại file đó mỗi lần mở, nên **mọi thay đổi phải build lại exe**.

Build (cần `pip install ziglang`):

```bash
python3 - <<'PY'
d=open('CopyRAW.ps1','rb').read()
open('script.h','w').write('static const unsigned char SCRIPT[]={'+','.join(map(str,d))+'};\nstatic const unsigned int SCRIPT_LEN=%d;\n'%len(d))
PY
python3 -m ziglang cc -target x86_64-windows-gnu -O2 -municode -Wl,--subsystem,windows -o CopyRAW_Setup_v1.1.exe main.c app.rc -lole32 -lshell32 -luuid
```

Lưu ý PowerShell: tên biến không phân biệt hoa thường (`$k` đè lên `$K`).
