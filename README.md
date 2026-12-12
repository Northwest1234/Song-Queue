# คิวเพลงผ่าน QR

## วิธีเอาขึ้นออนไลน์ (ทำบนคอม)

1. ดาวน์โหลดไฟล์ทั้งหมด แล้วจัดโฟลเดอร์แบบนี้
   - `api/queue.js`
   - `public/index.html`
   - `public/request.html`
   - `public/common.js`
   - `public/style.css`
   - `README.md`
2. สมัคร GitHub (github.com) แล้วกด New repository
3. กด "uploading an existing file" แล้วลากโฟลเดอร์ `api`, `public` และ `README.md` ไปวาง แล้วกด Commit
4. สมัคร Vercel (vercel.com) ด้วยบัญชี GitHub
5. กด Add New > Project เลือก repository เมื่อครู่ แล้วกด Deploy (ไม่ต้องแก้ค่าอะไร)
6. ในโปรเจกต์ เปิดแท็บ Storage สร้างฐานข้อมูล Redis ของ Upstash (เลือกแผนฟรี) แล้ว Connect กับโปรเจกต์ (ถ้ามีช่อง prefix ให้ใช้ค่าเดิม)
7. ไปที่ Settings > Environment Variables เพิ่ม `OWNER_PASSWORD` ตั้งรหัสยาวๆ ที่เดายาก
8. ไปที่ Deployments กดเมนู ... ของอันล่าสุด แล้วกด Redeploy

## วิธีใช้

- เปิดลิงก์เว็บ (ลงท้าย .vercel.app) บนคอมที่ต่อลำโพง ใส่รหัส แล้วกดเริ่ม
- เพื่อนสแกน QR วางลิงก์ YouTube แล้วกดส่ง
- ถ้าเพลงแรกไม่เล่นเอง ให้กดปุ่มเล่นบนวิดีโอหนึ่งครั้ง
- เปิดเครื่องเล่นแค่เครื่องเดียว

เมนูของ Vercel อาจเปลี่ยนชื่อได้
