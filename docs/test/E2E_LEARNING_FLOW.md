# Kiểm thử Frontend & luồng end-to-end — S2-FE-08 (SCRUM-65)

## Phạm vi
Luồng học chính sau Sprint 2 + nợ đã dọn ở Sprint 3:
**Study (bàn cờ lộ trình) → Lesson (nội dung + mini-game quiz) → nộp bài → Kết quả → đọc lại từ DB**,
các trạng thái loading / lỗi + Thử lại / khóa / rỗng, chuyển hướng trang cũ và hồi quy trang tài khoản.

Script: [`learning-flow-browser.cjs`](learning-flow-browser.cjs) — cùng khung CDP với `dashboard-browser.cjs`:
Supabase giả lập trong trang, mọi request `/api/*` bị chặn và trả dữ liệu dựng từ `Storage/LessonTemplate`
(nội dung + quiz thật, đã bỏ đáp án như server), nên không cần tài khoản / DB và **không ghi dữ liệu thật**.

## Chạy
```bash
dotnet run --launch-profile http          # app ở http://localhost:5347
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --remote-debugging-port=9347 --user-data-dir=/tmp/se347-e2e
node docs/test/learning-flow-browser.cjs  # APP_URL / CHROME_DEBUG_URL để đổi địa chỉ; E2E_DEBUG=1 in trạng thái mini-game
```

## Kịch bản & kết quả (04/12/2026, main `49ad09c`)
| # | Kịch bản | Kiểm tra | Kết quả |
|---|---|---|---|
| 1 | `/Study` tải bàn cờ | Trạng thái done / current / locked lấy từ `GET /api/learning-paths/{id}/board`; cáo ở bài đang học; số bài đã xong ở 2 chỗ; nút "Vào học" trỏ `/Lesson/{id}` | ✅ |
| 2 | Gợi ý ngoài lộ trình | Thẻ dựng từ `GET /api/lessons/recommendations?scope=outside_path`, link `/Lesson/…`, XP lấy từ `maxXp` | ✅ |
| 3 | Bàn cờ lỗi 500 | Thông báo lỗi + nút **Thử lại** hiện; bấm Thử lại → tải lại thành công, nút ẩn | ✅ |
| 4 | `/Lesson/{id}` | Nội dung + đủ câu quiz; ghi nhận mở bài `POST …/open` | ✅ |
| 5 | Mini-game quiz | Trả lời từng câu → `POST …/quiz/check` → nộp `POST …/quiz` → điểm hiện đúng, nút **Xem kết quả chi tiết →** trỏ `/Result/{id}` | ✅ |
| 6 | `/Result/{id}` ngay sau khi nộp | Đọc từ sessionStorage, hiện số câu đúng; **Làm lại** về `/Lesson/{id}…#lesson-quiz` (không còn `/MiniGame`) | ✅ |
| 7 | Đóng tab (sessionStorage trống) | Gọi `GET …/quiz/latest` → hiện kết quả từ DB; 404 `quiz_attempt_not_found` → trạng thái "Chưa có kết quả" | ✅ |
| 8 | Bài đang khóa (403 `lesson_locked`) | Màn "Bài học đang khóa" | ✅ |
| 9 | `/LessonDetail/{id}` (trang cũ) | Chuyển hướng sang `/Lesson/{id}` | ✅ |
| 10 | Hồi quy trang tài khoản | `/Account/Login`, `/Account/Signup`, `/Account/ForgetPassword` có form + ô nhập | ✅ |
| — | Lỗi JavaScript trong toàn bộ luồng | `Runtime.exceptionThrown` rỗng | ✅ |

## Hồi quy các bộ test có sẵn (cùng ngày, cùng main)
| Bộ test | Kết quả | Ghi chú |
|---|---|---|
| `dashboard-loading.cjs`, `dashboard-data.cjs` | ✅ | |
| `dashboard-browser.cjs` | ✅ | |
| `language-theme-browser.cjs` | ❌ timeout ở `/Study` | Test (SCRUM-33, 19/10) chỉ đặt cờ `userToken`, không giả lập Supabase; `/Study` gọi API thật (từ SCRUM-56) → 401 → chuyển `/Account/Login`. Cần thêm stub Supabase + mock `/api/*` như `dashboard-browser.cjs`. |
| `flashcard-browser.cjs` | ❌ `[data-card-side]` không ở mặt trước | Hỏng ở phần lật thẻ (SCRUM-73); cần người phụ trách Flashcard kiểm tra. |
| `trialtest-result-browser.cjs` | ❌ ở trang Xem lại (`.result-option--picked`) | Phần trang Kết quả pass; phần Xem lại lệch với `trialtest-review.js` hiện tại (#57). |
| `dotnet test` | 246/248 | 2 test `SeoEndpointsTests` fail: `wwwroot/robots.txt` + `sitemap.xml` tĩnh (#48) che endpoint động (#40). 61 test quiz fail do `Program.cs` map trùng `/api/quizzes` đã được sửa ở PR #58. |
