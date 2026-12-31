// Nạp các module đăng ký route quản trị (side effect). Import từ worker/index.ts, KHÔNG từ
// router.ts, để tránh vòng phụ thuộc (module route import `route` từ router.ts).
import './stock-docs';
import './products';
import './uploads';
import './customers';
import './suppliers';
import './orders';
import './payments';
import './quotes';
import './debts';
import './imports';
import './reports';
import './system';
import './pancake-sync';
import './pancake-admin';
import '../blog/admin';
import './vouchers';
import './website';
import './notifications';
import './reviews';
import './videos';
