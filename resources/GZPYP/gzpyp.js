// 广州职业技术大学 (jiaowu.gzpyp.edu.cn) 拾光课程表教务导入适配脚本
// 教务系统：湖南强智科技（Qiangzhi），上下文路径 /jsxsd/
// 课表接口：POST /jsxsd/xskb/xskb_list.do（参数取自课表查询表单本身，含 kbjcmsid）
// 校历接口：POST /jsxsd/jxzl/jxzl_query（开学日期 + 最大周次，实时拉取，不硬编码）
// 桥接：仅 v2（window.shiguangBridge / window.shiguangBridgePromise）。
// 解析结构以本校真实页面实测为准：#timetable/#kbtable/首个 table 兜底、
// 行头列偏移、多 kbcontent、font title 多别名、节次行号兜底。
// 非本校开发者适配，若教务改版导致解析失败，请提交 issue 或 PR。

const BASE_URL = "https://jiaowu.gzpyp.edu.cn";
const URL_COURSE = `${BASE_URL}/jsxsd/xskb/xskb_list.do`;   // 课表查询（表单 + 数据）
const URL_CALENDAR = `${BASE_URL}/jsxsd/jxzl/jxzl_query`;   // 教学周历（开学日期 + 最大周次）

// ===================== 解析工具 =====================

// 解析周次字符串，支持 单周/双周 与多区间。
// 例："1-18(周)[01-02节]"、"1-17(单周)[03-04节]"、"1-6,8-9,11-17,19-20(双周)[05-06节]"
function parseWeeks(weekStr) {
    if (!weekStr) return [];
    const beforeBracket = String(weekStr).split("[")[0];
    const parenMatch = beforeBracket.match(/\(([^)]*)\)/);
    const modifier = parenMatch ? parenMatch[1] : beforeBracket;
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

// 提取课程名：优先首个裸文本节点，否则取首个“非字段”font（本校实测课程名为第一个 font）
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

// 节次与周次合并去重（与官方案例 XJIE_01 完全一致的两阶段合并）
function mergeAndDistinctCourses(courses) {
    if (!Array.isArray(courses) || courses.length <= 1) return courses;

    const list = courses.map(c => ({
        ...c,
        name: c.name || '',
        teacher: c.teacher || '',
        position: c.position || '',
        weeks: Array.isArray(c.weeks) ? [...c.weeks].sort((a, b) => a - b) : []
    }));

    // 阶段 1：合并连续节次与完全重复记录
    list.sort((a, b) => {
        return a.name.localeCompare(b.name) ||
               a.teacher.localeCompare(b.teacher) ||
               a.position.localeCompare(b.position) ||
               (a.day || 0) - (b.day || 0) ||
               a.weeks.join(',').localeCompare(b.weeks.join(',')) ||
               (a.startSection || 0) - (b.startSection || 0);
    });

    const step1Merged = [];
    let current = list[0];

    for (let i = 1; i < list.length; i++) {
        const next = list[i];

        const isSameCourseAndWeeks =
            current.name === next.name &&
            current.teacher === next.teacher &&
            current.position === next.position &&
            current.day === next.day &&
            current.weeks.join(',') === next.weeks.join(',');

        const isContinuous = current.endSection + 1 === next.startSection;
        const isDuplicate = current.startSection === next.startSection && current.endSection === next.endSection;

        if (isSameCourseAndWeeks && isContinuous) {
            current.endSection = next.endSection;
        } else if (isSameCourseAndWeeks && isDuplicate) {
            continue;
        } else {
            step1Merged.push(current);
            current = next;
        }
    }
    step1Merged.push(current);

    // 阶段 2：合并同节次的周次
    step1Merged.sort((a, b) => {
        return a.name.localeCompare(b.name) ||
               a.teacher.localeCompare(b.teacher) ||
               a.position.localeCompare(b.position) ||
               (a.day || 0) - (b.day || 0) ||
               (a.startSection || 0) - (b.startSection || 0) ||
               (a.endSection || 0) - (b.endSection || 0);
    });

    const step2Merged = [];
    let cur = step1Merged[0];

    for (let i = 1; i < step1Merged.length; i++) {
        const nxt = step1Merged[i];

        const isSameCourseAndSection =
            cur.name === nxt.name &&
            cur.teacher === nxt.teacher &&
            cur.position === nxt.position &&
            cur.day === nxt.day &&
            cur.startSection === nxt.startSection &&
            cur.endSection === nxt.endSection;

        if (isSameCourseAndSection) {
            cur.weeks = Array.from(new Set([...cur.weeks, ...nxt.weeks])).sort((a, b) => a - b);
        } else {
            step2Merged.push(cur);
            cur = nxt;
        }
    }
    step2Merged.push(cur);
    return step2Merged;
}

// 核心：把课表 HTML 文档解析为课程数组（结构兜底以本校实测为准）
function parseTimetableToModel(doc) {
    const table = doc.getElementById("timetable") || doc.getElementById("kbtable") || doc.querySelector("table");
    if (!table) return [];
    const rawCourses = [];
    const rows = Array.from(table.querySelectorAll("tr")).filter((r) => r.querySelector("td"));

    rows.forEach((row) => {
        const cells = Array.from(row.querySelectorAll("td"));
        // 若首列是“节次标签”行头（无课程且文本形如 第1-2节 / 1-2 / 周一），跳过它
        let offset = 0;
        let headerText = "";
        if (cells.length) {
            const c0 = cells[0];
            const t0 = (c0.textContent || "").trim();
            const hasCourse0 = c0.querySelector(".kbcontent") || c0.querySelector("font[title]");
            const looksLikeHeader = /第.*节|^\d+\s*[-–]\s*\d+\s*节?$|^[一二三四五六日天]$|^周[一二三四五六日天]$/.test(t0);
            if (!hasCourse0 && t0 && t0.length <= 12 && looksLikeHeader) { offset = 1; headerText = t0; }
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
                    if (!startSection && offset === 1) {
                        // 节次改读该行行头印刷标签（如“第5-6节”），仍为页面明文数据，不做行号推断
                        const hm = headerText.match(/(\d+)\s*[-–—]\s*(\d+)/);
                        if (hm) { startSection = +hm[1]; endSection = +hm[2]; }
                    }
                    const weeks = parseWeeks(weekStr);

                    // 与官方案例 XJIE_01 同款接收条件：名称、周次文本、节次均来自页面明文
                    if (name && weekStr && startSection > 0) {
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

// ===================== 网络请求 =====================

// GET 课表查询表单页：真实学期选项 + 节次模式 kbjcmsid（本校实测路径）
async function requestCourseFormPage() {
    const response = await fetch(URL_COURSE, { method: "GET", credentials: "include" });
    return await response.text();
}

// POST 课表数据（参数与表单一致，kbjcmsid 取自表单）
async function requestCoursePage(semesterId, kbjcmsid) {
    const body = "cj0701id=&zc=&demo=&sfFD=1&wkbkc=1" +
        "&xnxq01id=" + encodeURIComponent(semesterId) +
        "&kbjcmsid=" + encodeURIComponent(kbjcmsid || "");
    const response = await fetch(URL_COURSE, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: body,
        credentials: "include"
    });
    return await response.text();
}

// POST 教学周历：指定学期的开学日期与最大周次
async function requestCalendarPage(semesterId) {
    const response = await fetch(URL_CALENDAR, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `xnxq01id=${encodeURIComponent(semesterId)}`,
        credentials: "include"
    });
    return await response.text();
}

// ===================== 业务逻辑 =====================

// 学期列表：取自课表查询表单的 #xnxq01id（本校实测），同时读出 kbjcmsid
async function fetchSemesterList() {
    const html = await requestCourseFormPage();
    const doc = new DOMParser().parseFromString(html, "text/html");
    const select = doc.getElementById("xnxq01id");
    const kbjcSelect = doc.getElementById("kbjcmsid");
    const kbjcmsid = kbjcSelect ? (kbjcSelect.value || "") : "";
    const loggedIn = !!(select || doc.getElementById("timetable") || doc.getElementById("kbtable"));
    if (!select) return { list: [], defaultIndex: -1, kbjcmsid, loggedIn };

    const allOptions = Array.from(select.querySelectorAll("option")).map((opt) => ({
        value: opt.value,
        label: (opt.textContent || "").trim(),
        selected: opt.hasAttribute("selected") || opt.selected
    }));
    let selectedIndex = allOptions.findIndex((o) => o.selected);
    if (selectedIndex < 0) selectedIndex = 0;
    // 以当前选中学期为原点上下各取 3 个（同官方案例 XJIE_01），避免列表过长
    const start = Math.max(0, selectedIndex - 3);
    const end = Math.min(allOptions.length, selectedIndex + 4);
    return { list: allOptions.slice(start, end), defaultIndex: selectedIndex - start, kbjcmsid, loggedIn };
}

// 开学日期 + 最大周次：教学周历表格（#kbtable 兜底 #timetable/首个 table）
async function fetchSemesterInfo(semesterId) {
    const html = await requestCalendarPage(semesterId);
    const doc = new DOMParser().parseFromString(html, "text/html");
    const table = doc.getElementById("kbtable") || doc.getElementById("timetable") || doc.querySelector("table");
    if (!table) return { startDate: null, totalWeeks: null };

    const rows = Array.from(table.querySelectorAll("tr")).filter((r) => r.querySelector("td"));
    if (rows.length === 0) return { startDate: null, totalWeeks: null };

    let startDate = null;
    for (const row of rows) {
        for (const td of row.querySelectorAll("td[title]")) {
            const m = (td.getAttribute("title") || "").match(/(\d{4})年(\d{1,2})月(\d{1,2})日?/);
            if (m) {
                const pad = (n) => (n.length < 2 ? "0" + n : n);
                startDate = `${m[1]}-${pad(m[2])}-${pad(m[3])}`;
                break;
            }
        }
        if (startDate) break;
    }

    let totalWeeks = null;
    for (const row of rows) {
        const firstTd = row.querySelector("td");
        if (!firstTd) continue;
        const n = parseInt((firstTd.textContent || "").trim(), 10);
        if (!isNaN(n) && n > 0 && (totalWeeks === null || n > totalWeeks)) totalWeeks = n;
    }
    return { startDate, totalWeeks };
}

// 获取并解析指定学期的课程
async function fetchCourses(semesterId, kbjcmsid) {
    const html = await requestCoursePage(semesterId, kbjcmsid);
    return parseTimetableToModel(new DOMParser().parseFromString(html, "text/html"));
}

// ===================== 保存 =====================

async function saveAppConfig(semesterStartDate, totalWeeks) {
    const config = {
        semesterTotalWeeks: totalWeeks || 20,
        firstDayOfWeek: 1
    };
    if (semesterStartDate) config.semesterStartDate = semesterStartDate;
    return await window.shiguangBridgePromise.saveCourseConfig(JSON.stringify(config));
}

// 统一作息（广州职业技术大学官方公布时间表，13 节）
async function saveAppTimeSlots() {
    const unifiedSlots = [
        { number: 1, startTime: "08:30", endTime: "09:15" },
        { number: 2, startTime: "09:15", endTime: "10:00" },
        { number: 3, startTime: "10:25", endTime: "11:10" },
        { number: 4, startTime: "11:10", endTime: "11:55" },
        { number: 5, startTime: "12:40", endTime: "13:25" },
        { number: 6, startTime: "13:25", endTime: "14:10" },
        { number: 7, startTime: "14:30", endTime: "15:15" },
        { number: 8, startTime: "15:15", endTime: "16:00" },
        { number: 9, startTime: "16:25", endTime: "17:10" },
        { number: 10, startTime: "17:10", endTime: "17:55" },
        { number: 11, startTime: "19:00", endTime: "19:45" },
        { number: 12, startTime: "19:45", endTime: "20:30" },
        { number: 13, startTime: "20:35", endTime: "21:20" }
    ];
    return await window.shiguangBridgePromise.savePresetTimeSlots(JSON.stringify(unifiedSlots));
}

// 全局校验函数（桥接 showPrompt 约定：false=通过，字符串=错误提示）
function validateDateInput(input) {
    return /^\d{4}-\d{2}-\d{2}$/.test((input || "").trim()) ? false : "请输入 YYYY-MM-DD 格式的日期！";
}

// ===================== 流程编排 =====================

async function runImportFlow() {
    try {
        const confirmed = await window.shiguangBridgePromise.showAlert(
            "提示", "请确保已成功登录教务系统。是否开始导入？", "开始"
        );
        if (!confirmed) return;

        // 1. 课表查询表单：登录态 + 真实学期选项 + kbjcmsid
        window.shiguangBridge.showToast("正在获取学期信息...");
        const { list: semesters, defaultIndex, kbjcmsid, loggedIn } = await fetchSemesterList();
        if (!loggedIn) {
            await window.shiguangBridgePromise.showAlert("未登录", "检测到尚未登录教务系统。请先在页面完成登录后再执行导入。", "知道了");
            return;
        }
        if (!semesters || semesters.length === 0) {
            window.shiguangBridge.showToast("未获取到学期列表，请检查登录状态。");
            return;
        }

        // 2. 选择学年学期
        const selectedIndex = await window.shiguangBridgePromise.showSingleSelection(
            "选择学年学期", JSON.stringify(semesters.map((s) => s.label)), defaultIndex
        );
        if (selectedIndex === null || selectedIndex < 0 || selectedIndex >= semesters.length) return;
        const semesterId = semesters[selectedIndex].value;

        // 3. 校历：开学日期 + 最大周次（实时拉取）
        window.shiguangBridge.showToast("正在获取校历...");
        const info = await fetchSemesterInfo(semesterId);

        // 4. 课程
        window.shiguangBridge.showToast("正在请求课程数据...");
        const finalCourses = await fetchCourses(semesterId, kbjcmsid);
        if (finalCourses.length === 0) {
            await window.shiguangBridgePromise.showAlert(
                "无课程", "未解析到课程。可能原因：学期选择有误、该学期无课、或课表页面结构已更新。请确认登录与学期后重试。", "知道了"
            );
            return;
        }

        // 5. 开学日期：校历优先；校历缺失时由用户输入（不做猜测）
        let semesterStartDate = info.startDate;
        if (!semesterStartDate) {
            semesterStartDate = await window.shiguangBridgePromise.showPrompt(
                "设置开学日期",
                "教学周历未提供开学日期。请输入【" + semesterId + "】第一周周一的日期（YYYY-MM-DD）：",
                "", "validateDateInput"
            );
            if (!semesterStartDate) return;
            semesterStartDate = semesterStartDate.trim();
        }
        const maxWeek = finalCourses.reduce((mx, c) => Math.max(mx, ...(c.weeks.length ? c.weeks : [0])), 0);
        const totalWeeks = info.totalWeeks || maxWeek || 20;

        // 6. 保存配置 / 作息 / 课程
        await saveAppConfig(semesterStartDate, totalWeeks);
        // 官方文档：时间段导入失败不阻止最终流程完成
        try {
            await saveAppTimeSlots();
        } catch (e) {
            window.shiguangBridge.showToast("作息时间导入失败，将使用应用默认作息: " + (e && e.message ? e.message : e));
        }
        await window.shiguangBridgePromise.saveImportedCourses(JSON.stringify(finalCourses));

        // 7. 完成
        window.shiguangBridge.showToast(`成功导入 ${finalCourses.length} 门课程`);
        window.shiguangBridge.notifyTaskCompletion();
    } catch (error) {
        window.shiguangBridge.showToast("异常: " + (error && error.message ? error.message : error));
    }
}

// 启动导入流程
runImportFlow();
