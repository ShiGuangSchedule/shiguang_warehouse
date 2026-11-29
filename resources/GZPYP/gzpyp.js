// 广州职业技术大学 (jiaowu.gzpyp.edu.cn) 拾光课程表教务导入适配脚本
// 教务系统：湖南强智科技（Qiangzhi），上下文路径 /jsxsd/
// 课表接口：POST /jsxsd/xskb/xskb_list.do  (xnxq01id=学年-学年-学期)
// 课表结构：#timetable 表格，div.kbcontent 单元格，font[title=教师/周次(节次)/教室]
//
// 用法：
//   1) 拾光课程表 App 内：教务系统导入 -> 选择本适配 -> 登录 -> 执行导入。
//   2) 浏览器控制台自测：登录 https://jiaowu.gzpyp.edu.cn/jsxsd/ 后，
//      打开 DevTools 控制台粘贴本脚本运行（无 App 桥接时自动降级为 console 输出）。
//
// 参考：拾光官方适配文档、shiguang_warehouse(STCNCHU/UPC)、UAAS-API(12046 强智)。
// 非官方适配，若教务改版导致解析失败，请反馈课表页面 HTML 以便修正。

(function () {
  "use strict";

  // ===================== 桥接兼容 =====================
  // 新版 App 使用 shiguangBridge / shiguangBridgePromise；
  // 旧版文档使用 AndroidBridge / AndroidBridgePromise。两者互相补齐。
  window.shiguangBridgePromise = window.shiguangBridgePromise || window.AndroidBridgePromise;
  window.shiguangBridge = window.shiguangBridge || window.AndroidBridge;
  window.AndroidBridgePromise = window.AndroidBridgePromise || window.shiguangBridgePromise;
  window.AndroidBridge = window.AndroidBridge || window.shiguangBridge;

  // 无桥接（普通浏览器控制台）时的降级实现，便于自测：结果打印到 console。
  if (!window.shiguangBridgePromise) {
    // 控制台自测模式：不弹原生 confirm/prompt（从 DevTools 触发常被拦截或误取消，
    // 会导致流程在第一步就静默返回）。改为自动采用默认选项一路跑完，
    // 把结果打印到 console，便于一次性粘贴验证。
    const log = (...a) => console.log("[拾光]", ...a);
    window.shiguangBridgePromise = {
      showAlert: async (title, content) => { log("提示:", title, content || ""); return true; },
      showPrompt: async (title, tip, defaultText) => { log("输入:", title, "→ 采用默认值:", defaultText); return defaultText || ""; },
      showSingleSelection: async (title, itemsJson, defaultIndex) => {
        const items = JSON.parse(itemsJson);
        const idx = (defaultIndex >= 0 && defaultIndex < items.length) ? defaultIndex : 0;
        log("选择:", title, "→", items[idx]);
        return idx;
      },
      saveImportedCourses: async (json) => {
        const c = JSON.parse(json);
        log("课程 courses（" + c.length + " 门）=");
        if (console.table) console.table(c);
        log("courses JSON（可复制反馈）:", json);
      },
      savePresetTimeSlots: async (json) => { log("作息 timeSlots =", JSON.parse(json)); },
      saveCourseConfig: async (json) => { log("配置 config =", JSON.parse(json)); }
    };
    window.shiguangBridge = {
      showToast: (msg) => log("toast:", msg),
      notifyTaskCompletion: () => log("导入完成 notifyTaskCompletion")
    };
    window.AndroidBridgePromise = window.shiguangBridgePromise;
    window.AndroidBridge = window.shiguangBridge;
    log("未检测到 App 桥接，已启用控制台自测模式（自动采用默认选项，结果打印到 console）。");
  }

  const BP = window.shiguangBridgePromise;
  const BS = window.shiguangBridge;

  // ===================== 全局校验函数 =====================
  // 约定：返回 false 表示通过；返回字符串表示错误提示。
  window.validateDateInput = function (input) {
    return /^\d{4}-\d{2}-\d{2}$/.test((input || "").trim()) ? false : "请输入 YYYY-MM-DD 格式的日期！";
  };
  window.validateYearInput = function (input) {
    return /^\d{4}$/.test((input || "").trim()) ? false : "请输入四位数字的学年（如 2025）！";
  };
  window.validateWeeksInput = function (input) {
    const n = parseInt(input, 10);
    return (!isNaN(n) && n >= 1 && n <= 40) ? false : "请输入 1-40 之间的整数周数！";
  };

  // ===================== 解析工具 =====================

  // 解析周次字符串，支持 单周/双周。
  // 例："1-18(周)[01-02节]"、"1-17(单周)[03-04节]"、"1-6,8-9,11-17,19-20(双周)[05-06节]"
  function parseWeeks(weekStr) {
    if (!weekStr) return [];
    const beforeBracket = String(weekStr).split("[")[0];
    const parenMatch = beforeBracket.match(/\(([^)]*)\)/);
    const modifier = parenMatch ? parenMatch[1] : beforeBracket;
    // 取 '[' 与 '(' 之前的纯周次部分，去掉“周”字
    const pureWeek = beforeBracket.split("(")[0].replace(/周/g, "").trim();
    let weeks = [];
    pureWeek.split(",").forEach((seg) => {
      seg = seg.trim();
      if (!seg) return;
      if (seg.indexOf("-") >= 0) {
        const parts = seg.split("-").map((x) => parseInt(x, 10));
        const s = parts[0], e = parts[1];
        if (!isNaN(s) && !isNaN(e)) {
          for (let i = s; i <= e; i++) weeks.push(i);
        }
      } else {
        const w = parseInt(seg, 10);
        if (!isNaN(w)) weeks.push(w);
      }
    });
    if (modifier.indexOf("单") >= 0) weeks = weeks.filter((w) => w % 2 === 1);
    else if (modifier.indexOf("双") >= 0) weeks = weeks.filter((w) => w % 2 === 0);
    return Array.from(new Set(weeks)).sort((a, b) => a - b);
  }

  // 从 "[01-02节]" / "[11节]" / "[5-8节]" 解析起止节次
  function parseSections(weekStr) {
    let startSection = 0, endSection = 0;
    if (weekStr) {
      const m = String(weekStr).match(/\[([0-9]+(?:-[0-9]+)*)\s*节?\]/);
      if (m && m[1]) {
        const nums = m[1].split("-").map((x) => parseInt(x, 10)).filter((n) => !isNaN(n));
        if (nums.length) {
          startSection = nums[0];
          endSection = nums[nums.length - 1];
        }
      }
    }
    return { startSection, endSection };
  }

  // 提取课程名：优先首个裸文本节点（STCNCHU 结构），
  // 否则取首个“非字段”font（强智 gzpyp 结构，课程名为第一个 font）。
  function extractName(div) {
    for (const node of div.childNodes) {
      if (node.nodeType === 3 && node.textContent && node.textContent.trim()) {
        return node.textContent.trim();
      }
    }
    const known = ["教师", "老师", "任课教师", "周次(节次)", "周次", "节次", "教室", "上课地点", "校区", "学分", "学时", "课程属性", "考核方式"];
    const fonts = div.querySelectorAll("font");
    for (const f of fonts) {
      const t = (f.getAttribute("title") || "").trim();
      if (known.indexOf(t) < 0) {
        const txt = (f.textContent || "").trim();
        if (txt) return txt;
      }
    }
    return "";
  }

  // 节次合并与去重（同一课程连续节次合并）
  function mergeAndDistinctCourses(courses) {
    if (courses.length <= 1) return courses;
    courses.sort((a, b) =>
      a.name.localeCompare(b.name) ||
      a.day - b.day ||
      a.startSection - b.startSection ||
      a.weeks.join(",").localeCompare(b.weeks.join(","))
    );
    const merged = [];
    let current = courses[0];
    for (let i = 1; i < courses.length; i++) {
      const next = courses[i];
      const same = current.name === next.name &&
        current.teacher === next.teacher &&
        current.position === next.position &&
        current.day === next.day &&
        current.weeks.join(",") === next.weeks.join(",");
      const continuous = current.endSection + 1 === next.startSection;
      if (same && continuous) {
        current.endSection = next.endSection;
      } else if (same && current.startSection === next.startSection && current.endSection === next.endSection) {
        continue;
      } else {
        merged.push(current);
        current = next;
      }
    }
    merged.push(current);
    return merged;
  }

  // 核心：把课表 HTML 文档解析为课程数组
  function parseTimetableToModel(doc) {
    const table = doc.getElementById("timetable") || doc.getElementById("kbtable") || doc.querySelector("table");
    if (!table) return [];
    const rawCourses = [];
    const rows = Array.from(table.querySelectorAll("tr")).filter((r) => r.querySelector("td"));

    rows.forEach((row, rowIndex) => {
      const cells = Array.from(row.querySelectorAll("td"));
      // 若首列是“节次标签”行头（无课程且文本形如 第1-2节 / 1-2 / 周一），跳过它
      let offset = 0;
      if (cells.length) {
        const c0 = cells[0];
        const t0 = (c0.textContent || "").trim();
        const hasCourse0 = c0.querySelector(".kbcontent") || c0.querySelector("font[title]");
        const looksLikeHeader = /第.*节|^\d+\s*[-–]\s*\d+\s*节?$|^[一二三四五六日天]$|^周[一二三四五六日天]$/.test(t0);
        if (!hasCourse0 && t0 && t0.length <= 12 && looksLikeHeader) offset = 1;
      }

      cells.forEach((cell, i) => {
        const dayIndex = i - offset;
        if (dayIndex < 0 || dayIndex > 6) return;
        const day = dayIndex + 1; // 周一=1 … 周日=7

        let divs = Array.from(cell.querySelectorAll("div.kbcontent"));
        if (!divs.length) {
          if (cell.querySelector("font")) divs = [cell];
          else return;
        }

        divs.forEach((div) => {
          const rawHtml = (div.innerHTML || "").trim();
          if (!rawHtml || (div.textContent || "").trim().length < 2) return;
          // 同一单元格多课程用长横线分隔
          const blocks = rawHtml.split(/-{5,}/);
          blocks.forEach((block) => {
            if (!block.trim()) return;
            const tempDiv = doc.createElement("div");
            tempDiv.innerHTML = block;

            const name = extractName(tempDiv);
            const teacherEl = tempDiv.querySelector('font[title="老师"], font[title="教师"], font[title="任课教师"]');
            const teacher = ((teacherEl && teacherEl.textContent) || "").replace(/任课教师[:：]/, "").trim();
            const posEl = tempDiv.querySelector('font[title="教室"], font[title="上课地点"]');
            const position = ((posEl && posEl.textContent) || "").trim() || "未知地点";
            const weekEl = tempDiv.querySelector('font[title="周次(节次)"], font[title="周次"], font[title="节次"]');
            const weekStr = ((weekEl && weekEl.textContent) || "").trim();

            let sec = parseSections(weekStr);
            let startSection = sec.startSection, endSection = sec.endSection;
            if (!startSection) { // 兜底：按行号推断（每行两大节）
              startSection = rowIndex * 2 + 1;
              endSection = startSection + 1;
            }
            const weeks = parseWeeks(weekStr);

            if (name && startSection > 0) {
              rawCourses.push({
                name: name,
                teacher: teacher || "未知教师",
                weeks: weeks,
                position: position,
                day: day,
                startSection: startSection,
                endSection: endSection
              });
            }
          });
        });
      });
    });

    return mergeAndDistinctCourses(rawCourses);
  }

  // ===================== 作息与学期 =====================

  // 广州职业技术大学（原广州番禺职业技术学院）上课时间表（官方 2024 公布，13 节；每大节 90 分钟，大节间休息 25 分钟）
  const TIME_SLOTS = [
    { number: 1,  startTime: "08:30", endTime: "09:15" },
    { number: 2,  startTime: "09:15", endTime: "10:00" },
    { number: 3,  startTime: "10:25", endTime: "11:10" },
    { number: 4,  startTime: "11:10", endTime: "11:55" },
    { number: 5,  startTime: "12:40", endTime: "13:25" },
    { number: 6,  startTime: "13:25", endTime: "14:10" },
    { number: 7,  startTime: "14:30", endTime: "15:15" },
    { number: 8,  startTime: "15:15", endTime: "16:00" },
    { number: 9,  startTime: "16:25", endTime: "17:10" },
    { number: 10, startTime: "17:10", endTime: "17:55" },
    { number: 11, startTime: "19:00", endTime: "19:45" },
    { number: 12, startTime: "19:45", endTime: "20:30" },
    { number: 13, startTime: "20:35", endTime: "21:20" }
  ];

  // 已知学期第一周周一（校历）。其余学期按规律估算并允许用户修改。
  const SEMESTER_START = {
    "2025-2026-1": "2025-09-15",
    "2025-2026-2": "2026-03-09",
    "2026-2027-1": "2026-09-07"
  };

  // 已知学期总周数（校历）。未收录学期回退为 max(20, 课表最大周)。
  const SEMESTER_WEEKS = {
    "2025-2026-1": 18,
    "2025-2026-2": 17,
    "2026-2027-1": 20
  };

  function pad2(n) { return n < 10 ? "0" + n : "" + n; }
  function fmtDate(d) { return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()); }
  function guessStartDate(semesterId) {
    if (SEMESTER_START[semesterId]) return SEMESTER_START[semesterId];
    const m = String(semesterId).match(/^(\d{4})-(\d{4})-(\d)$/);
    if (!m) return "";
    const y1 = parseInt(m[1], 10), y2 = parseInt(m[2], 10), sem = parseInt(m[3], 10);
    // 第一学期约 9 月中旬，第二学期约 3 月上旬；对齐到周一
    const d = sem === 1 ? new Date(y1, 8, 15) : new Date(y2, 2, 9);
    const dow = d.getDay(); // 0=周日
    d.setDate(d.getDate() + (dow === 0 ? -6 : 1 - dow));
    return fmtDate(d);
  }

  // ===================== 流程编排 =====================

  async function runImportFlow() {
    try {
      const confirmed = await BP.showAlert("提示", "请确保已成功登录广州职业技术大学教务系统（强智 /jsxsd/）。是否开始导入？", "开始");
      if (!confirmed) return;

      const base = location.origin + "/jsxsd/";
      const apiUrl = base + "xskb/xskb_list.do";

      // 1. 读取课表查询表单，获取真实学期选项
      BS.showToast("正在获取学期信息...");
      let formHtml = "";
      try {
        const r = await fetch(apiUrl, { credentials: "include" });
        formHtml = await r.text();
      } catch (e) {
        BS.showToast("无法访问教务系统，请检查网络或登录状态。");
        return;
      }
      const formDoc = new DOMParser().parseFromString(formHtml, "text/html");

      // 登录态检测
      const semSelect = formDoc.getElementById("xnxq01id");
      const looksLoggedIn = semSelect || formDoc.getElementById("timetable") || formDoc.getElementById("kbtable");
      if (!looksLoggedIn) {
        await BP.showAlert("未登录", "检测到尚未登录教务系统。请先在页面完成登录后再执行导入。", "知道了");
        return;
      }

      // 2. 选择学年学期
      let semesterId = "", semesterText = "";
      if (semSelect && semSelect.options && semSelect.options.length) {
        const opts = Array.from(semSelect.options).map((o) => ({
          value: o.value, text: (o.textContent || "").trim(), selected: o.selected
        }));
        let defIdx = opts.findIndex((o) => o.selected);
        if (defIdx < 0) defIdx = 0;
        const idx = await BP.showSingleSelection("选择学年学期", JSON.stringify(opts.map((o) => o.text)), defIdx);
        if (idx === null || idx < 0 || idx >= opts.length) return;
        semesterId = opts[idx].value;
        semesterText = opts[idx].text;
      } else {
        // 兜底：手动输入学年 + 选择学期
        const year = await BP.showPrompt("选择学年", "请输入起始学年（例如 2025-2026 输入 2025）:", "", "validateYearInput");
        if (!year) return;
        const semIdx = await BP.showSingleSelection("选择学期", JSON.stringify(["第一学期", "第二学期"]), -1);
        if (semIdx === null) return;
        semesterId = year.trim() + "-" + (parseInt(year.trim(), 10) + 1) + "-" + (semIdx + 1);
        semesterText = semesterId;
      }

      // 课表节次模式（若表单提供）
      const kbjcSelect = formDoc.getElementById("kbjcmsid");
      const kbjcmsid = kbjcSelect ? (kbjcSelect.value || "") : "";

      // 3. 请求课表数据
      BS.showToast("正在请求课表数据...");
      const body = "cj0701id=&zc=&demo=&sfFD=1&wkbkc=1" +
        "&xnxq01id=" + encodeURIComponent(semesterId) +
        "&kbjcmsid=" + encodeURIComponent(kbjcmsid);
      const resp = await fetch(apiUrl, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body,
        credentials: "include"
      });
      const html = await resp.text();
      const doc = new DOMParser().parseFromString(html, "text/html");
      const courses = parseTimetableToModel(doc);

      if (!courses.length) {
        await BP.showAlert("无课程", "未解析到课程。可能原因：学期选择有误、该学期无课、或课表页面结构已更新。请确认登录与学期后重试。", "知道了");
        return;
      }

      // 4. 开学日期（第一周周一）
      const defaultStart = guessStartDate(semesterId);
      const startDate = await BP.showPrompt(
        "设置开学日期",
        "请输入【" + (semesterText || semesterId) + "】第一周周一的日期（YYYY-MM-DD）。\n参考：2025-2026-1=2025-09-15，2025-2026-2=2026-03-09，2026-2027-1=2026-09-07。",
        defaultStart,
        "validateDateInput"
      );
      if (!startDate) return;

      // 5. 总周数（默认 20，可按校历调整）
      const maxWeek = courses.reduce((mx, c) => Math.max(mx, ...(c.weeks.length ? c.weeks : [0])), 0);
      const defaultWeeks = Math.max(SEMESTER_WEEKS[semesterId] || 20, maxWeek);
      const totalWeeksStr = await BP.showPrompt("设置总周数", "请输入本学期总周数（默认 20）:", String(defaultWeeks), "validateWeeksInput");
      const totalWeeks = totalWeeksStr ? parseInt(totalWeeksStr, 10) : defaultWeeks;

      // 6. 保存配置 / 作息 / 课程
      const config = {
        semesterStartDate: startDate.trim(),
        semesterTotalWeeks: totalWeeks,
        defaultCourseDuration: 45,
        defaultBreakDuration: 10,
        firstDayOfWeek: 1
      };
      await BP.saveCourseConfig(JSON.stringify(config));
      await BP.savePresetTimeSlots(JSON.stringify(TIME_SLOTS));
      await BP.saveImportedCourses(JSON.stringify(courses));

      BS.showToast("成功导入 " + courses.length + " 门课程");
      BS.notifyTaskCompletion();
    } catch (error) {
      BS.showToast("异常: " + (error && error.message ? error.message : error));
      try { console.error("[拾光] 导入异常", error); } catch (e) {}
    }
  }

  // 暴露以便测试 / 复用
  window.__gzpyp = { parseWeeks, parseSections, extractName, mergeAndDistinctCourses, parseTimetableToModel, TIME_SLOTS, guessStartDate, SEMESTER_START, SEMESTER_WEEKS };

  // 启动：仅在真实浏览器环境（有 DOM 与 DOMParser）自动运行；
  // Node 本地测试无 DOMParser/document，自动运行被跳过，不触发任何网络请求。
  if (typeof DOMParser !== "undefined" && typeof document !== "undefined") {
    runImportFlow();
  }
})();