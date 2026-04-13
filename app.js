const CONFIG = window.CONFIG || {};
const API = {
  webAppUrl: CONFIG.WEB_APP_URL || '',
  appToken: CONFIG.APP_TOKEN || '',
  appOrigin: CONFIG.APP_ORIGIN || window.location.origin,
};

function buildQuery(params) {
  const qs = new URLSearchParams();
  Object.entries(params || {}).forEach(([k, v]) => {
    if (v !== undefined && v !== null) qs.append(k, String(v));
  });
  return qs.toString();
}

async function apiGet(action, params) {
  const query = buildQuery(Object.assign({}, params || {}, {
    action: action,
    appToken: API.appToken,
    origin: API.appOrigin,
    _: Date.now()
  }));
  const res = await fetch(API.webAppUrl + '?' + query, {
    method: 'GET',
    redirect: 'follow',
    credentials: 'omit',
    cache: 'no-store'
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch (e) { throw new Error('API ไม่ได้ส่ง JSON กลับมา: ' + text.slice(0, 200)); }
  if (!res.ok || data.ok === false) throw new Error(data.message || ('HTTP ' + res.status));
  return data;
}

// ใช้ text/plain เพื่อลดโอกาส preflight
async function apiPost(action, payload) {
  const res = await fetch(API.webAppUrl, {
    method: 'POST',
    redirect: 'follow',
    credentials: 'omit',
    cache: 'no-store',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: action,
      appToken: API.appToken,
      origin: API.appOrigin,
      payload: payload || {}
    })
  });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch (e) { throw new Error('API ไม่ได้ส่ง JSON กลับมา: ' + text.slice(0, 200)); }
  if (!res.ok || data.ok === false) throw new Error(data.message || ('HTTP ' + res.status));
  return data;
}

// ===================[ GLOBAL STATE ]===================
    // เก็บ session token, ชื่อครู, headers และรายการล่าสุด
    var APP = {
      token: null,
      teacherName: '',
      headers: [],
      items: []
    };

    // ===================[ HELPERS / UI ]===================

    /** แสดง/ซ่อน Loading overlay */
    function showLoading(on) {
      var el = document.getElementById('loading');
      if (on) el.classList.add('show'); else el.classList.remove('show');
    }

    /** แสดงข้อความสั้น ๆ บนการ์ดล็อกอิน */
    function setLoginMsg(msg) {
      document.getElementById('loginMsg').textContent = msg || '';
    }

    /** แปลง ISO string -> วันที่ไทย (พ.ศ.) */
    function toThaiDate(iso) {
      // รองรับ null/ว่าง
      if (!iso) return '-';
      var d = new Date(iso);
      if (isNaN(d.getTime())) return '-';
      // ใช้ปฏิทินไทยอัตโนมัติ (browser ส่วนใหญ่รองรับ)
      return d.toLocaleDateString('th-TH', { day: 'numeric', month: 'long', year: 'numeric' });
    }

    /** คืนค่า text ปลอดภัย (กัน null/undefined) */
    function safe(v){ return (v === null || v === undefined || v === '') ? '-' : String(v); }

    /** ดึงรูปจากคีย์ของ headers (สะดวกต่อการเปลี่ยนชื่อหัวคอลัมน์ในอนาคต) */
    function getField(obj, keyAltArray) {
      for (var i = 0; i < keyAltArray.length; i++) {
        var k = keyAltArray[i];
        if (Object.prototype.hasOwnProperty.call(obj, k)) return obj[k];
      }
      return null;
    }

    /** ล้างค่าตัวกรองทั้งหมด */
    function clearFilters() {
      document.getElementById('classLevel').value = '';
      document.getElementById('room').value = '';
      document.getElementById('search').value = '';
    }

    // =============[ LOGIN / LOGOUT / SESSION ]============

    async function doLogin() {
  var idCard = document.getElementById('idCard').value.trim();
  var phone  = document.getElementById('phone').value.trim();

  if (!idCard || !phone) {
    setLoginMsg('กรุณากรอกเลขบัตรฯ และเบอร์โทรให้ครบถ้วน');
    return;
  }

  showLoading(true);
  try {
    const res = await apiPost('login', { idCard: idCard, phone: phone });
    APP.token = res.token;
    APP.teacherName = res.name || 'คุณครู';
    logClient('login_success', { teacherName: APP.teacherName });

    document.getElementById('loginCard').style.display = 'none';
    document.getElementById('filterCard').style.display = '';
    document.getElementById('resultSection').style.display = '';
    document.getElementById('welcomeName').textContent = APP.teacherName;
    setLoginMsg('');
    await initFiltersAndLoad();
  } catch (err) {
    setLoginMsg('เกิดข้อผิดพลาด: ' + (err && err.message ? err.message : err));
  } finally {
    showLoading(false);
  }
}

    function doLogout() {
      // ล้าง state ฝั่งหน้าเว็บ (session token เก็บใน CacheService ฝั่งหลังบ้านจะหมดอายุเอง)
      APP.token = null;
      APP.teacherName = '';
      APP.headers = [];
      APP.items = [];

      // รีเซ็ต UI
      document.getElementById('loginCard').style.display = '';
      document.getElementById('filterCard').style.display = 'none';
      document.getElementById('resultSection').style.display = 'none';
      clearFilters();
      setLoginMsg('ออกจากระบบแล้ว');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    // =============[ FILTERS / FETCH DATA ]===============

    /** เติมตัวเลือกชั้น/ห้อง จาก backend */
    async function initFiltersAndLoad() {
  if (!APP.token) return;
  showLoading(true);
  try {
    const res = await apiGet('filters', { token: APP.token });
    var selClass = document.getElementById('classLevel');
    var selRoom  = document.getElementById('room');

    selClass.querySelectorAll('option:not([value=""])').forEach(function(o){ o.remove(); });
    selRoom.querySelectorAll('option:not([value=""])').forEach(function(o){ o.remove(); });

    (res.classLevels || []).forEach(function(v){
      var op = document.createElement('option');
      op.value = v; op.textContent = v;
      selClass.appendChild(op);
    });

    (res.rooms || []).forEach(function(v){
      var op = document.createElement('option');
      op.value = v; op.textContent = v;
      selRoom.appendChild(op);
    });

    await applyFilters();
  } catch (err) {
    alert('เกิดข้อผิดพลาด: ' + (err && err.message ? err.message : err));
  } finally {
    showLoading(false);
  }
}

    /** ดึงข้อมูลตามตัวกรองจาก backend */
    async function applyFilters() {
  var filters = {
    classLevel: document.getElementById('classLevel').value.trim(),
    room:       document.getElementById('room').value.trim(),
    query:      document.getElementById('search').value.trim()
  };

  showLoading(true);
  try {
    const res = await apiPost('students', {
      token: APP.token,
      filters: filters
    });
    APP.headers = res.headers || [];
    APP.items   = res.items || [];
    renderList();
    setupLazyImages();
    logClient('apply_filters', { filters: filters, resultCount: res.total || 0 });
  } catch (err) {
    alert('เกิดข้อผิดพลาด: ' + (err && err.message ? err.message : err));
  } finally {
    showLoading(false);
  }
}

    // Debounce การพิมพ์ค้นหา (ลดการยิง backend ถี่เกินไป)
    var searchTimer = null;
    function onSearchInput() {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(applyFilters, 350);
    }

    // ===================[ RENDERING LIST ]==================

    function renderList() {
      var list = document.getElementById('resultList');
      list.innerHTML = '';
      var total = APP.items.length;
      document.getElementById('resultInfo').textContent = total + ' รายการ';

      if (!total) {
        list.innerHTML = '<div class="card muted">ไม่พบข้อมูลที่ตรงกับตัวกรอง</div>';
        return;
      }

      // ชื่อคีย์สำคัญที่ "คาดว่า" จะพบใน headers ตามสเปก (ตั้งหลายชื่อไว้เพื่อยืดหยุ่น)
      var keyMap = {
        classLevel: ['ระดับชั้น'],
        room: ['ห้อง'],
        title: ['คำนำหน้าชื่อ'],
        firstName: ['ชื่อ'],
        lastName: ['นามสกุล'],
        nick: ['ชื่อเล่น'],
        stdNo: ['เลขที่'],
        stdId: ['เลขประจำตัวนักเรียน'],
        citizen: ['เลขประจำตัวประชาชน'],
        birthdayIso: ['วันเกิด'],            // ISO จากฝั่งหลังบ้าน
        tsIso: ['timestamp','Timestamp','เวลาอัปเดตล่าสุด','ล่าสุดที่แก้ไข','DD'], // เผื่อชื่อแตกต่าง
        imgOut: ['ลิงก์รูป “ภายนอกที่พัก”','ภายนอกที่พัก','ภายนอก'],
        imgIn:  ['ลิงก์รูป “ภายในที่พัก”','ภายในที่พัก','ภายใน'],
        imgStd: ['ลิงก์รูปถ่ายนักเรียน','รูปถ่ายนักเรียน','รูปนักเรียน','CZ']
      };

      // วนสร้างการ์ดนักเรียน
      APP.items.forEach(function(obj, idx){
        var classLevel = safe(getField(obj, keyMap.classLevel));
        var room       = safe(getField(obj, keyMap.room));
        var title      = safe(getField(obj, keyMap.title));
        var firstName  = safe(getField(obj, keyMap.firstName));
        var lastName   = safe(getField(obj, keyMap.lastName));
        var nick       = safe(getField(obj, keyMap.nick));
        var stdNo      = safe(getField(obj, keyMap.stdNo));
        var stdId      = safe(getField(obj, keyMap.stdId));
        var citizen    = safe(getField(obj, keyMap.citizen));
        var birthday   = getField(obj, keyMap.birthdayIso);
        var ts         = getField(obj, keyMap.tsIso);

        var imgStd = getField(obj, keyMap.imgStd) || getField(obj, keyMap.imgOut) || getField(obj, keyMap.imgIn) || '';

        var card = document.createElement('div');
        card.className = 'card';

        var inner = document.createElement('div');
        inner.className = 'student-card';

// ภาพโปรไฟล์/รูปนักเรียน (ถ้ามี)
var avatar = document.createElement('div');
avatar.className = 'avatar';
avatar.innerHTML = imgStd
  ? ('<img class="lazy-img" loading="lazy" decoding="async" data-src="'+ imgStd +'" alt="student">')
  : '<div style="width:100%;height:100%;display:flex;align-items:center;justify-content:center;color:#aaa;font-size:12px;">ไม่มีรูป</div>';


        var info = document.createElement('div');

        var name = document.createElement('div');
        name.className = 'student-name';
        name.textContent = title + firstName + ' ' + lastName + (nick && nick !== '-' ? ' (' + nick + ')' : '');

        var sub = document.createElement('div');
        sub.className = 'student-sub';
        sub.textContent = 'ชั้น ' + classLevel + '/' + room + ' • เลขที่ ' + stdNo + ' • เลข นร. ' + stdId;

        var sub2 = document.createElement('div');
        sub2.className = 'student-sub mt-1';
        sub2.textContent = 'วันเกิด: ' + toThaiDate(birthday) + ' • อัปเดตล่าสุด: ' + toThaiDate(ts);

        var actions = document.createElement('div');
        actions.className = 'actions';
        var btn = document.createElement('button');
        btn.className = 'btn secondary';
        btn.textContent = 'รายละเอียด';
        btn.onclick = function(){ toggleDetails(card, obj); };

        actions.appendChild(btn);



// >>> ปุ่มพิมพ์ (ใหม่)
var btnPrint = document.createElement('button');
btnPrint.className = 'btn secondary';
btnPrint.textContent = 'พิมพ์';
btnPrint.title = 'พิมพ์รายละเอียดรายบุคคล (A4 เดียว)';
btnPrint.onclick = function(){ printStudent(obj); };  // ส่งข้อมูลทั้งแถวไปสร้างหน้าแบบพิมพ์
actions.appendChild(btnPrint);



        info.appendChild(name);
        info.appendChild(sub);
        info.appendChild(sub2);
        info.appendChild(actions);

        inner.appendChild(avatar);
        inner.appendChild(info);

        // พื้นที่รายละเอียด (แบบเปิด/ปิด)
        var details = document.createElement('div');
        details.className = 'details';
        details.innerHTML = renderDetailsTable(obj);

        card.appendChild(inner);
        card.appendChild(details);

        list.appendChild(card);
      });
    }

    /** เปิด/ปิดรายละเอียดของการ์ด */
function toggleDetails(card, obj) {        // ← เพิ่มพารามิเตอร์ obj
  var det = card.querySelector('.details');
  if (!det) return;
  var opening = !det.classList.contains('open');
  det.classList.toggle('open');
  if (opening) {
    setupLazyImages();                      // โหลดรูปเมื่อเปิดรายละเอียด
    // log: เปิดดูรายละเอียด
    logClient('open_details', {
      student: card.querySelector('.student-name')?.textContent || '',
      classRoom: card.querySelector('.student-sub')?.textContent || ''
    });
  }
}








/**
 * สร้างหน้า “สำหรับพิมพ์” รายบุคคล แล้วเรียก window.print()
 * - ใช้กลุ่มหมวดเดียวกับรายละเอียดหน้าแอป (เรียงตามสเปกคอลัมน์ A..DD)
 * - ปรับฟอนต์/ช่องไฟเล็กและแน่นผ่าน @media print
 */
function printStudent(obj){
  logClient('print_student_start', {});

  // -------------- helper --------------
  function headerAt(i){ return (APP.headers && APP.headers[i]) ? APP.headers[i] : ('คอลัมน์ ' + i); }
  function rawAt(i){ var k = headerAt(i); return Object.prototype.hasOwnProperty.call(obj, k) ? obj[k] : null; }
  function displayAt(i){
    var v = rawAt(i);
    if (i === 9 || i === 107) return toThaiDate(v); // J (วันเกิด), DD (timestamp)
    if (typeof v === 'string' && /^https?:\/\/lh3\.googleusercontent\.com/.test(v)) {
      return { img: v }; // รูป thumbnail
    }
    return (v === null || v === undefined || v === '') ? '-' : String(v);
  }
  function row(label, value){
    // คืนแถวตาราง 1 บรรทัด (รองรับรูป)
    var labelEsc = escapeHtml(label);
    if (value && typeof value === 'object' && value.img) {
      return '<tr><th>'+labelEsc+'</th><td><img class="img-thumb" src="'+value.img+'" alt="img"></td></tr>';
    }
    var text = (value === null || value === undefined || value === '') ? '-' : escapeHtml(String(value));
    return '<tr><th>'+labelEsc+'</th><td>'+text+'</td></tr>';
  }

  // -------------- เตรียมข้อมูลหัวเรื่องพิมพ์ --------------
  // ชื่อ-ชั้น-ห้อง-เลขที่-เลข นร.-เลขบัตร-วันเกิด ฯลฯ เพื่อ header สวย ๆ
  // ดึงโดยประมาณจาก key ที่ใช้ในหน้าแสดงผล
  var keyMap = {
    classLevel: ['ระดับชั้น'],
    room: ['ห้อง'],
    title: ['คำนำหน้าชื่อ'],
    firstName: ['ชื่อ'],
    lastName: ['นามสกุล'],
    nick: ['ชื่อเล่น'],
    stdNo: ['เลขที่'],
    stdId: ['เลขประจำตัวนักเรียน'],
    citizen: ['เลขประจำตัวประชาชน'],
    birthdayIso: ['วันเกิด'],
    tsIso: ['timestamp','Timestamp','เวลาอัปเดตล่าสุด','ล่าสุดที่แก้ไข','DD']
  };
  function getField(keyArr){
    for (var i=0;i<keyArr.length;i++){
      var k = keyArr[i];
      if (Object.prototype.hasOwnProperty.call(obj, k)) return obj[k];
    }
    return '';
  }
  var headline = (getField(keyMap.title)||'') + (getField(keyMap.firstName)||'') + ' ' + (getField(keyMap.lastName)||'');
  var meta = {
    cls: getField(keyMap.classLevel)||'-',
    room: getField(keyMap.room)||'-',
    no: getField(keyMap.stdNo)||'-',
    sid: getField(keyMap.stdId)||'-',
    cid: getField(keyMap.citizen)||'-',
    dob: toThaiDate(getField(keyMap.birthdayIso)),
    ts: toThaiDate(getField(keyMap.tsIso))
  };

  // -------------- โครงหมวดตามสเปกคอลัมน์ --------------
  var groups = [
    { title:'1. ข้อมูลพื้นฐานนักเรียน', cols:[0,1,2,3,4,5,6,7,8,9,10,11,12] },
    { title:'2. ประวัติการเรียน', cols:[13,14,15,16,17,18,19,20] },
    { title:'3. ข้อมูลสุขภาพ', cols:[21,22,23,24,25] },
    { title:'4.1 ที่อยู่ (ตามทะเบียนบ้าน)', cols:[26,27,28,29,30,31,32] },
    { title:'4.2 ที่อยู่ (ปัจจุบัน)', cols:[33,34,35,36,37,38,39] },
    { title:'5. ประเภทความด้อยโอกาส', cols:[40] },
    { title:'6. ประเภทความพิการ', cols:[41] },
    { title:'7. ข้อมูลบิดา-มารดา', cols:[42,43,44,45,46,47,48,49,50,51,52,53,54,69] },
    { title:'8. ข้อมูลผู้ปกครอง', cols:[55,56,57,58,59,60,61,62,63,64,65,66,67,68] },
    { title:'9. ข้อมูลพี่น้อง (จำนวนคน)', cols:[70,71,72,73,74,75,76,77] },
    { title:'10. ในครอบครัวนักเรียนสนิทสนมกับใครมากที่สุด', cols:[78] },
    { title:'11. เมื่อเวลาทุกข์ใจ/มีปัญหา ส่วนใหญ่นักเรียนปรึกษา', cols:[79] },
    { title:'12. ภาพประกอบการเยี่ยมบ้านนักเรียน', cols:[80,81,103] },
    { title:'13. สถานะที่อยู่อาศัย', cols:[82] },
    { title:'14. ลักษณะกายภาพของบ้าน', cols:[83] },
    { title:'15. ครัวเรือนมีภาระพึ่งพิง', cols:[84] },
    { title:'16. ความปลอดภัยของที่อยู่อาศัยและสภาพแวดล้อมบริเวณบ้าน', cols:[85] },
    { title:'17. นักเรียนพักอาศัยอยู่กับ', cols:[86] },
    { title:'18. การเดินทางมาโรงเรียนของนักเรียน', cols:[87,88] },
    { title:'19. ระยะทางจากบ้านถึงโรงเรียน', cols:[89] },
    { title:'20. ระยะเวลาในการเดินทางจากบ้านถึงโรงเรียน', cols:[90] },
    { title:'21. สภาพแวดล้อมระหว่างการเดินทางจากที่พักมาโรงเรียน', cols:[91] },
    { title:'22. แหล่งไฟฟ้าหลัก', cols:[92] },
    { title:'23. แหล่งน้ำดื่ม', cols:[93] },
    { title:'24. สภาพที่พักอาศัยและความปลอดภัยด้านภัยพิบัติ', cols:[94] },
    { title:'25. เพื่อนสนิทของนักเรียน', cols:[95,96,97,98,99,100,101,102] },
        { title:'26. คัดกรอง ข้อมูลการศึกษา', cols:[108,109,110,111,112,113,114,115,116] }, // DE..DM
    { title:'27. คัดกรอง การเรียน', cols:[117,118,119,120,121,122,123,124,125] },       // DN..DV
    { title:'28. คัดกรอง สุขภาพกาย', cols:[126,127,128,129,130,131] },                  // DW..EB
    { title:'29. คัดกรอง เศรษฐกิจ', cols:[132,133,134,135,136,137,138] },               // EC..EI
    { title:'30. คัดกรอง สวัสดิภาพ', cols:[139,140,141,142,143,144,145,146] },          // EJ..EQ
    { title:'31. คัดกรอง พฤติกรรม', cols:[147,148,149,150,151,152,153] },                        // ER..EX
    { title:'32. คัดกรอง สุุขภาพจิต', cols:[154,155,156] },                                       // EY..FA

    { title:'บันทึก/แก้ไขล่าสุด', cols:[107] }
  ];

  // -------------- ประกอบ HTML สำหรับพิมพ์ --------------
  var html = '';

  // Head (โลโก้ + ไตเติล)
  html += '<div class="print-head">';
  html += '  <div class="logo"><img src="https://lh3.googleusercontent.com/d/1PY3-yFweflSKXfDU61gdra4o-AApf_nU" alt="logo"></div>';
  html += '  <div>';
  html += '    <div class="print-title">Hero Obec Care for Teachers — โรงเรียนสิงห์บุรี</div>';
  html += '    <div class="print-sub">รายละเอียดรายบุคคล (รูปแบบพิมพ์ A4 แบบย่อ)</div>';
  html += '  </div>';
  html += '</div>';

  // ชื่อ/ชั้น/ห้อง/เลขที่/เลขนร./เลขบัตร/วันเกิด/อัปเดต
  html += '<div class="print-meta">';
  html += row('ชื่อนักเรียน', headline);
  html += row('ชั้น/ห้อง', meta.cls + ' / ' + meta.room);
  html += row('เลขที่', meta.no);
  html += row('เลขประจำตัวนักเรียน', meta.sid);
  html += row('เลขประจำตัวประชาชน', meta.cid);
  html += row('วันเกิด', meta.dob);
  html += row('อัปเดตล่าสุด', meta.ts);
  html += '</div>';

  // ส่วนเนื้อหาแบบ 2 คอลัมน์
  html += '<div class="print-columns">';
  groups.forEach(function(g){
    // สร้างเฉพาะหมวดที่มีข้อมูลจริงอย่างน้อย 1 ช่อง
    var rows = '';
    g.cols.forEach(function(i){
      if (!APP.headers || typeof APP.headers[i] === 'undefined') return;
      var label = headerAt(i);
      var value = displayAt(i);
      // ข้ามค่าว่างธรรมดาเพื่อประหยัดเนื้อที่
      if (!(value && typeof value === 'object' && value.img) && (value === '-' || value === '' || value === null || value === undefined)) {
        return;
      }
      rows += row(label, value);
    });
    if (rows) {
      html += '<div class="print-section">';
      html +=   '<div class="print-section-title">'+ escapeHtml(g.title) +'</div>';
      html +=   '<table class="print-table">' + rows + '</table>';
      html += '</div>';
    }
  });
  html += '</div>';

  // footer
  var printedAt = toThaiDate(new Date().toISOString());
  html += '<div class="print-footer">';
  html +=   '<div>พิมพ์โดย: Hero Obec Care for Teachers</div>';
  html +=   '<div>วันที่พิมพ์: ' + printedAt + '</div>';
  html += '</div>';

  // เติมลง printArea แล้วสั่งพิมพ์
  var area = document.getElementById('printArea');
  area.innerHTML = html;



// เว้น 1 เฟรมให้เลย์เอาต์นิ่ง ลดโอกาสเกิดหน้าว่าง
requestAnimationFrame(function(){
  window.print();
});


  // เรียก dialog พิมพ์ (หน้าเว็บจะซ่อนส่วนอื่นอัตโนมัติด้วย CSS @media print)
  window.print();

  // เคลียร์/รีเซ็ตได้ตามต้องการ (ไม่จำเป็นต้องลบ เพราะมองไม่เห็นในโหมดปกติ)
}







function renderDetailsTable(obj) {

    // ---------- helpers ----------
    /** คืนชื่อหัวคอลัมน์ตาม index; ถ้าไม่มีหัวข้อ ให้ตั้ง fallback */
    function headerAt(i){
      return (APP.headers && APP.headers[i]) ? APP.headers[i] : ('คอลัมน์ ' + i);
    }
    /** อ่านค่าจาก obj ตาม index ของคอลัมน์ */
    function rawAt(i){
      var k = headerAt(i);
      return Object.prototype.hasOwnProperty.call(obj, k) ? obj[k] : null;
    }
    /** แปลงค่าเพื่อแสดงผล:
     * - วันที่: J(9), DD(107) → ไทย
     * - รูป: ลิงก์ lh3.googleusercontent → ชนิดพิเศษ {img: url}
     * - อื่น ๆ: คืนข้อความหรือ '-' */
    function displayAt(i){
      var v = rawAt(i);

      // วันที่ J & DD ถูกแปลงเป็น ISO มาแล้วจาก backend -> แสดงเป็นไทย
      if (i === 9 || i === 107) {
        return toThaiDate(v); // ถ้า null/ว่าง ฟังก์ชันจะคืน '-'
      }

      // แสดงรูปจากฐานข้อมูล (เฉพาะโดเมน lh3)
      if (typeof v === 'string' && /^https?:\/\/lh3\.googleusercontent\.com/.test(v)) {
        return { img: v };
      }

      // ค่าทั่วไป
      return (v === null || v === undefined || v === '') ? '-' : String(v);
    }
    /** เรนเดอร์ 1 แถว key-value (รองรับรูป/ข้อความ) */
    function rowKV(label, value){
      var labelEsc = escapeHtml(label);
      if (value && typeof value === 'object' && value.img) {
        // แสดงรูปตัวอย่าง
return (
  '<div class="kv">' +
    '<div class="k">' + labelEsc + '</div>' +
    '<div class="v"><img class="lazy-img zoomable" loading="lazy" decoding="async" ' +
      'data-src="'+ value.img +'" data-full="'+ value.img +'" alt="img" ' +
      'style="width:100%;max-height:220px;object-fit:cover;border-radius:12px;border:1px solid #eee;cursor:zoom-in;" /></div>' +
  '</div>'
);

      } else {
        var text = (value === null || value === undefined || value === '') ? '-' : String(value);
        return (
          '<div class="kv">' +
            '<div class="k">' + labelEsc + '</div>' +
            '<div class="v">' + escapeHtml(text) + '</div>' +
          '</div>'
        );
      }
    }

    // ---------- โครงสร้าง "หมวดหมู่" ตามสเปก ----------
    // หมายเหตุ: ระบุ index ชัดเจนเพื่อให้ตรงตามคอลัมน์ที่กำหนด
    var groups = [
      {  // 1) ข้อมูลพื้นฐานนักเรียน (A–M)
        title: '1. ข้อมูลพื้นฐานนักเรียน',
        cols: [0,1,2,3,4,5,6,7,8,9,10,11,12] // A..M
      },
      {  // 2) ประวัติการเรียน (N–U)
        title: '2. ประวัติการเรียน',
        cols: [13,14,15,16,17,18,19,20] // N..U
      },
      {  // 3) ข้อมูลสุขภาพ (V–Z)
        title: '3. ข้อมูลสุขภาพ',
        cols: [21,22,23,24,25] // V..Z
      },
      {  // 4.1) ที่อยู่ (ตามทะเบียนบ้าน) (AA–AG)
        title: '4.1 ที่อยู่ (ตามทะเบียนบ้าน)',
        cols: [26,27,28,29,30,31,32] // AA..AG
      },
      {  // 4.2) ที่อยู่ (ปัจจุบัน) (AH–AN)
        title: '4.2 ที่อยู่ (ปัจจุบัน)',
        cols: [33,34,35,36,37,38,39] // AH..AN
      },
      {  // 5) ประเภทความด้อยโอกาส (AO)
        title: '5. ประเภทความด้อยโอกาส',
        cols: [40] // AO
      },
      {  // 6) ประเภทความพิการ (AP)
        title: '6. ประเภทความพิการ',
        cols: [41] // AP
      },
      {  // 7) ข้อมูลบิดา-มารดา (AQ–BC, BR)
        title: '7. ข้อมูลบิดา-มารดา',
        cols: [42,43,44,45,46,47,48,49,50,51,52,53,54,69] // AQ..BC + BR
      },
      {  // 8) ข้อมูลผู้ปกครอง (BD–BQ)
        title: '8. ข้อมูลผู้ปกครอง',
        cols: [55,56,57,58,59,60,61,62,63,64,65,66,67,68] // BD..BQ
      },
      {  // 9) ข้อมูลพี่น้อง (จำนวนคน) (BS–BZ)
        title: '9. ข้อมูลพี่น้อง (จำนวนคน)',
        cols: [70,71,72,73,74,75,76,77] // BS..BZ
      },
      {  // 10) คนที่สนิทที่สุด (CA)
        title: '10. ในครอบครัวนักเรียนสนิทสนมกับใครมากที่สุด',
        cols: [78] // CA
      },
      {  // 11) เมื่อมีปัญหาปรึกษาใคร (CB)
        title: '11. เมื่อเวลาทุกข์ใจ/มีปัญหา ส่วนใหญ่นักเรียนปรึกษา',
        cols: [79] // CB
      },
      {  // 12) ภาพประกอบการเยี่ยมบ้าน (CC–CD) + รูปถ่ายนักเรียน (CZ)
        title: '12. ภาพประกอบการเยี่ยมบ้านนักเรียน',
        cols: [80,81,103] // CC, CD, CZ
      },
      {  // 13) สถานะที่อยู่อาศัย (CE)
        title: '13. สถานะที่อยู่อาศัย',
        cols: [82] // CE
      },
      {  // 14) ลักษณะกายภาพของบ้าน (CF)
        title: '14. ลักษณะกายภาพของบ้าน',
        cols: [83] // CF
      },
      {  // 15) ครัวเรือนมีภาระพึ่งพิง (CG)
        title: '15. ครัวเรือนมีภาระพึ่งพิง',
        cols: [84] // CG
      },
      {  // 16) ความปลอดภัยของที่อยู่อาศัย (CH)   *ในสเปกระบุข้อหัวเป็น "6." อีกครั้ง — จัดเป็นข้อ 16 ให้ต่อเนื่อง
        title: '16. ความปลอดภัยของที่อยู่อาศัยและสภาพแวดล้อมบริเวณบ้าน',
        cols: [85] // CH
      },
      {  // 17) นักเรียนพักอาศัยอยู่กับใคร (CI)
        title: '17. นักเรียนพักอาศัยอยู่กับ',
        cols: [86] // CI
      },
      {  // 18) การเดินทางมาโรงเรียน (CJ–CK)
        title: '18. การเดินทางมาโรงเรียนของนักเรียน',
        cols: [87,88] // CJ..CK
      },
      {  // 19) ระยะทางบ้าน–โรงเรียน (CL)
        title: '19. ระยะทางจากบ้านถึงโรงเรียน',
        cols: [89] // CL
      },
      {  // 20) ระยะเวลาเดินทาง (CM)
        title: '20. ระยะเวลาในการเดินทางจากบ้านถึงโรงเรียน',
        cols: [90] // CM
      },
      {  // 21) สภาพระหว่างเดินทาง (CN)
        title: '21. สภาพแวดล้อมระหว่างการเดินทางจากที่พักมาโรงเรียน',
        cols: [91] // CN
      },
      {  // 22) แหล่งไฟฟ้าหลัก (CO)
        title: '22. แหล่งไฟฟ้าหลัก',
        cols: [92] // CO
      },
      {  // 23) แหล่งน้ำดื่ม (CP)
        title: '23. แหล่งน้ำดื่ม',
        cols: [93] // CP
      },
      {  // 24) ความเสี่ยงภัยพิบัติ (CQ)
        title: '24. สภาพที่พักอาศัยและความปลอดภัยด้านภัยพิบัติ',
        cols: [94] // CQ
      },
      {  // 25) เพื่อนสนิทของนักเรียน (CR–CY)
        title: '25. เพื่อนสนิทของนักเรียน',
        cols: [95,96,97,98,99,100,101,102] // CR..CY
      },

      {  // 25. คัดกรอง ข้อมูลการศึกษา (DE–DM)
        title: '26. คัดกรอง ข้อมูลการศึกษา',
        cols: [108,109,110,111,112,113,114,115,116] // DE..DM
      },
      {  // 26. คัดกรอง การเรียน (DN–DV)
        title: '27. คัดกรอง การเรียน',
        cols: [117,118,119,120,121,122,123,124,125] // DN..DV
      },
      {  // 27. คัดกรอง สุขภาพกาย (DW–EB)
        title: '28. คัดกรอง สุขภาพกาย',
        cols: [126,127,128,129,130,131] // DW..EB
      },
      {  // 28. คัดกรอง เศรษฐกิจ (EC–EI)
        title: '29. คัดกรอง เศรษฐกิจ',
        cols: [132,133,134,135,136,137,138] // EC..EI
      },
      {  // 29. คัดกรอง สวัสดิภาพ (EJ–EQ)
        title: '30. คัดกรอง สวัสดิภาพ',
        cols: [139,140,141,142,143,144,145,146] // EJ..EQ
      },
      {  // 30. พฤติกรรม (ER–EX)
        title: '31. คัดกรอง พฤติกรรม',
        cols: [147,148,149,150,151,152,153] // ER..EX
      },
      {  // 31. สุขภาพจิต (EY–FA)
        title: '32. คัดกรอง สุขภาพจิต',
        cols: [154,155,156] // EY..FA
      },


      {  // Timestamp ล่าสุด (DD) — แสดงท้ายสุดเสมอ
        title: 'บันทึก/แก้ไขล่าสุด',
        cols: [107] // DD
      }
    ];

    // ---------- เรนเดอร์จริง ----------
    var html = '';
    groups.forEach(function(group){
      // สร้างบล็อคคีย์-ค่าเฉพาะฟิลด์ที่มีหัวคอลัมน์จริง
      var block = '';
      group.cols.forEach(function(i){
        // หาก headers ไม่ถึง index นี้ ให้ข้าม
        if (!APP.headers || typeof APP.headers[i] === 'undefined') return;

        var label = headerAt(i);      // ใช้ชื่อหัวคอลัมน์จริงจากชีท
        var value = displayAt(i);     // ค่า (อาจเป็นข้อความ, วันที่ไทย, หรือรูป)

        // ซ่อนแถวที่ว่าง "ทั้งหมด" (เช่น '-', '' และไม่ใช่รูป)
        if (!(value && typeof value === 'object' && value.img) && (value === '-' || value === '' || value === null || value === undefined)) {
          return;
        }
        block += rowKV(label, value);
      });

      // แสดงเฉพาะหมวดที่มีข้อมูลอย่างน้อย 1 แถว
      if (block) {
        html += '<h4 class="section-title">'+ escapeHtml(group.title) +'</h4>';
        html += '<div class="detail-grid">' + block + '</div>';
      }
    });

    return html || '<div class="muted">ไม่มีรายละเอียดเพิ่มเติม</div>';
  }

  /** escape HTML สำหรับ key/ข้อความ */
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function(m){
      return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[m]);
    });
  }


  



    /** escape HTML สำหรับ key (ชื่อหัวคอลัมน์) */
    function escapeHtml(s) {
      return String(s).replace(/[&<>"']/g, function(m){
        return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#039;'}[m]);
      });
    }

    // =====================[ EVENT BINDINGS ]=====================

    document.getElementById('btnLogin').addEventListener('click', doLogin);
    document.getElementById('btnLogout').addEventListener('click', doLogout);
    document.getElementById('btnApply').addEventListener('click', applyFilters);
    document.getElementById('btnClear').addEventListener('click', function(){
      clearFilters();
      applyFilters();
    });

    // ค้นหาแบบพิมพ์แล้วหน่วง 350ms
    document.getElementById('search').addEventListener('input', onSearchInput);

    // Enter เพื่อเข้าสู่ระบบไว ๆ
    document.getElementById('idCard').addEventListener('keydown', function(e){ if (e.key === 'Enter') doLogin(); });
    document.getElementById('phone').addEventListener('keydown', function(e){ if (e.key === 'Enter') doLogin(); });

    // ปรับ iOS Safari: ปิด zoom-in ตอนแตะ input (โดยใช้ CSS/font-size ที่เหมาะสมแล้ว)




/** ===== Lazy load images (IntersectionObserver) ===== */
function setupLazyImages(){
  var imgs = document.querySelectorAll('img.lazy-img[data-src]');
  if (!('IntersectionObserver' in window)) {
    // fallback: โหลดทันที
    imgs.forEach(function(im){ if(!im.src) im.src = im.dataset.src; });
    return;
  }
  var io = new IntersectionObserver(function(entries, observer){
    entries.forEach(function(entry){
      if (entry.isIntersecting) {
        var im = entry.target;
        if (!im.src) im.src = im.dataset.src;
        observer.unobserve(im);
      }
    });
  }, { root: null, rootMargin: '150px', threshold: 0.01 });
  imgs.forEach(function(im){ if(!im.src) io.observe(im); });
}

/** ===== Lightbox: open / close / download ===== */
(function initImageLightbox(){
  var modal = document.getElementById('imgModal');
  var imgEl = document.getElementById('imgModalImg');
  var btnClose = document.getElementById('imgClose');
  var btnDownload = document.getElementById('imgDownload');

  function openImageModal(url){
    if (!url) return;
    imgEl.src = url;
    modal.classList.add('show');
    document.body.style.overflow = 'hidden';
    // log
    logClient('open_image', { src: url });
  }
  function closeImageModal(){
    modal.classList.remove('show');
    imgEl.src = '';
    document.body.style.overflow = '';
  }
  function downloadImage(){
    var url = imgEl.src;
    if (!url) return;
    // พยายามดาวน์โหลดไฟล์ (บางโดเมนอาจไม่อนุญาต download attribute)
    var a = document.createElement('a');
    a.href = url;
    a.download = 'image';
    a.target = '_blank'; // fallback เปิดแท็บใหม่ถ้าดาวน์โหลดตรง ๆ ไม่ได้
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    // log
    logClient('download_image', { src: url });
  }

  // ปุ่ม/วิธีปิด
  btnClose.addEventListener('click', closeImageModal);
  modal.addEventListener('click', function(e){
    if (e.target === modal) closeImageModal();
  });
  document.addEventListener('keydown', function(e){
    if (e.key === 'Escape' && modal.classList.contains('show')) closeImageModal();
  });
  btnDownload.addEventListener('click', downloadImage);

  // delegation: รูปที่มี class zoomable
  document.addEventListener('click', function(e){
    var t = e.target;
    if (t && t.classList && t.classList.contains('zoomable')) {
      var full = t.getAttribute('data-full') || t.getAttribute('data-src') || t.src;
      openImageModal(full);
    }
  });

  // เปิดใช้งาน lazy loader รอบแรก
  setupLazyImages();

  // เผยแพร่ฟังก์ชัน (ถ้าต้องเรียกใช้ภายนอก)
  window.openImageModal = openImageModal;
  window.closeImageModal = closeImageModal;
})();

/** ===== Client logger helper ===== */
async function logClient(action, payload){
  try {
    var client = {
      ua: navigator.userAgent,
      platform: navigator.platform,
      lang: navigator.language,
      screen: { w: window.innerWidth, h: window.innerHeight },
    };
    await apiPost('log', {
      token: APP.token || null,
      action: action,
      payload: payload || {},
      client: client
    });
  } catch (e) {}
}