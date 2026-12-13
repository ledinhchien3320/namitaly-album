# Namitaly album

Trang giao ảnh của Namitaly Studio. Khách mở link để xem, thích, chọn, bình luận và tải ảnh. Studio quản lý album, xem ảnh khách chọn và lọc file RAW ra thư mục riêng cho hậu kỳ.

- Trang web: https://ledinhchien3320.github.io/namitaly-album/
- Link gửi khách có dạng `…/#/a/<mã album>`

## Cách hoạt động

- **Ảnh nằm trên Google Drive của tiệm.** Album lưu ID thư mục Drive (ảnh gốc và ảnh đã chỉnh). Hàm `drive-sync` (Supabase Edge Function) đọc danh sách ảnh bằng khoá `GOOGLE_API_KEY` rồi ghi vào bảng `photos`. Ảnh hiển thị qua `lh3.googleusercontent.com/d/<id>=w<rộng>`, còn `=s0` là bản gốc.
- **Dữ liệu** trên Supabase project `namitaly-album` (`zyttszqgiuighxhygcan`, Singapore): `albums`, `photos`, `marks` (thích/chọn theo tên file), `comments`, `staff`, `studio_settings`. Khách không đăng nhập; mọi thao tác của khách đi qua các hàm `public_album`, `public_set_mark`, `public_add_comment`, `public_submit`, có kiểm tra mật khẩu album.
- **Nhân viên:** người đăng ký đầu tiên là quản lý. Các tài khoản sau chờ duyệt trong Cài đặt.
- **Lọc ảnh** chạy hoàn toàn trên máy (Chrome/Edge, File System Access API). Công cụ chỉ chép file, không xoá hay di chuyển file gốc.

## Làm việc với mã

```bash
npm install
npm run dev        # chạy thử trên máy
npm test           # kiểm tra phần ghép tên file
./deploy.sh        # build rồi đẩy lên nhánh gh-pages
```

Cấu trúc cơ sở dữ liệu nằm trong lịch sử migration của Supabase project. Hàm Drive nằm ở `supabase/functions/drive-sync/`.

Khi gắn tên miền riêng: thêm tên miền trong GitHub → Settings → Pages, rồi build với `BASE=/ ./deploy.sh`.
