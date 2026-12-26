# TungTung Sahere

## Supabase setup

1. เปิดไฟล์ `supabase/schema.sql` ทั้งหมดแล้วรันใน Supabase Dashboard -> SQL Editor
2. สร้างบัญชีผู้ใช้ผ่านหน้าเว็บ (สมัครสมาชิก) แล้วใน SQL Editor กำหนดบทบาทผู้ใช้:
   ```sql
   update public.profiles set role = 'teacher' where email = 'teacher@example.com';
   ```
   (ไม่ต้องตั้ง role ของนักเรียน เพราะค่าเริ่มต้นเป็น `student` อยู่แล้ว)
3. ตรวจสอบว่ามีตาราง `profiles`, `logs`, `reports` และ policy/grant ครบตามไฟล์ schema
4. ถ้าใช้ GitHub Pages ให้ commit และ push ไฟล์ `js/app.js` / `supabase/schema.sql` แล้วเปิดเว็บใหม่ด้วย Ctrl+Shift+R
