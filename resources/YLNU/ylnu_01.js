// 伊犁师范大学(jwgl.ylnu.edu.cn) 综合教务管理系统(强智科技) 拾光课程表适配脚本
// 结构参考 XJIE / FSPT（强智2020后，课表位于 id='timetable'）
// 登录教务系统后直接点击导入即可，无需先进入课表页面
// 作息时间为硬编码，学校调整作息后请提交 PR 更新 saveAppTimeSlots 中的数据

const BASE_URL = "https://jwgl.ylnu.edu.cn";
const URL_SEMESTER = `${BASE_URL}/jsxsd/jxzl/jxzl_query`;   // 教学周历（学期列表 + 开学日期 + 最大周次）
const URL_COURSE   = `${BASE_URL}/jsxsd/xskb/xskb_list.do`; // 课表查询

// 工具函数

/**
 * 解析周次，如 "1-18(周)"、"1-17(周)(单)"、"第1-16周"
 * @param {string} weekStr 原始周次文本
 * @returns {number[]} 升序去重后的周次数组
 */
function parseWeeks(weekStr) {
    const weeks = [];
    if (!weekStr) return weeks;

    let text = String(weekStr);
    const isOdd = /单/.test(text);
    const isEven = /双/.test(text);

    // 剥离节次片段与所有非数字字符，兼容 1-18(周) / 1-16周 / (1-2节) 等写法
    text = text
        .replace(/\[[^\]]*节[^\]]*\]/g, "")
        .replace(/[（(][^)）]*节[^)）]*[)）]/g, "")
        .replace(/[^0-9\-~,，、]/g, "");

    text.split(/[,，、]/).forEach(seg => {
        const m = seg.match(/^(\d+)(?:[-~](\d+))?$/);
        if (!m) return;
        const s = parseInt(m[1], 10);
        const e = m[2] ? parseInt(m[2], 10) : s;
        for (let i = s; i <= e; i++) {
            if (isOdd && i % 2 === 0) continue;
            if (isEven && i % 2 !== 0) continue;
            if (i > 0) weeks.push(i);
        }
    });

    return [...new Set(weeks)].sort((a, b) => a - b);
}

/**
 * 节次与周次合并去重函数（基于仓库参考案例）
 * @param {Array<Object>} courses 原始解析课程数组
 * @returns {Array<Object>} 合并去重后的课程数组
 */
function mergeAndDistinctCourses(courses) {
    if (!Array.isArray(courses) || courses.length <= 1) return courses;

    // 强智同一格的两个内容块可能一块带教师、一块不带（其余字段一致）。
    // 官方合并逻辑的分组键包含 teacher，会把它们当成两门课，因此先按
    // 「课程名+星期+节次+周次+教室」归并，教师取非空值。
    const preMerged = new Map();
    courses.forEach(c => {
        const key = [
            c.day || 0, c.name || "",
            `${c.startSection}-${c.endSection}`,
            (c.weeks || []).join(","),
            c.position || ""
        ].join("|");

        const hit = preMerged.get(key);
        if (!hit) {
            preMerged.set(key, { ...c });
            return;
        }
        if (!hit.teacher && c.teacher) hit.teacher = c.teacher;
    });
    courses = [...preMerged.values()];

    const list = courses.map(c => ({
        ...c,
        name: c.name || "",
        teacher: c.teacher || "",
        position: c.position || "",
        weeks: Array.isArray(c.weeks) ? [...c.weeks].sort((a, b) => a - b) : []
    }));

    // 阶段 1：合并连续节次与完全重复记录
    list.sort((a, b) => {
        return a.name.localeCompare(b.name) ||
            a.teacher.localeCompare(b.teacher) ||
            a.position.localeCompare(b.position) ||
            (a.day || 0) - (b.day || 0) ||
            a.weeks.join(",").localeCompare(b.weeks.join(",")) ||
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
            current.weeks.join(",") === next.weeks.join(",");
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

    // 阶段 2：合并同节次的周次（如单周 + 双周）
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

/**
 * 从课表格子中提取课程信息。
 *
 * 伊犁师大课表格子内同时存在 .kbcontent 与 .kbcontent1：
 * 后者是隐藏的缩略副本（display:none），必须精确取 .kbcontent，否则课程翻倍。
 * 课程名位于不带 title 的 <font>，其余字段各自带 title，剥离后剩余文本即课程名。
 *
 * @param {Element} cell 课表格子
 * @returns {Array<{name:string, teacher:string, position:string, weeksText:string}>}
 */
function parseCell(cell) {
    const result = [];
    const block = cell.querySelector("div.kbcontent");
    if (!block) return result;

    const parts = block.innerHTML.split(/[-—–_=]{5,}/);

    parts.forEach(part => {
        if (!part.trim()) return;

        const div = document.createElement("div");
        div.innerHTML = part;
        if (!div.textContent.replace(/[\u00a0\s]/g, "").trim()) return;

        // 剥离二维码浮层与全部带 title 的元信息节点
        const clone = div.cloneNode(true);
        clone.querySelectorAll(".item-box, img, [title]").forEach(n => n.remove());

        let name = clone.textContent
            .replace(/[\u00a0\s]+/g, " ")
            .trim();

        // 去除教务拼接的学时备注后缀，如 (讲课:36,实验:36) / ((讲课:52,实验:14),讲课:48)
        name = stripSuffixGroups(name);

        if (!name) return;

        const teacher = (div.querySelector('[title="教师"]')?.textContent || "")
            .replace(/任课教师[:：]?/, "")
            .replace(/[（(][^)）]*[)）]/g, "")
            .trim();

        const position = (div.querySelector('[title="教室"]')?.textContent || "").trim();
        const weeksText = (div.querySelector('[title="周次(节次)"]')?.textContent || "").trim();

        result.push({ name, teacher, position, weeksText });
    });

    return result;
}

/**
 * 从字符串末尾剥离「含学时关键词的括号组」，支持嵌套。
 * 例：马克思主义基本原理((讲课:52,实验:14),讲课:48) -> 马克思主义基本原理
 * @param {string} text 原始文本
 * @returns {string} 剥离后的文本
 */
function stripSuffixGroups(text) {
    let result = String(text || "").trim();

    for (let guard = 0; guard < 10; guard++) {
        const trimmed = result.replace(/[\s\u00a0]+$/, "");
        const last = trimmed[trimmed.length - 1];
        if (last !== ")" && last !== "）") break;

        // 反向扫描找配对的左括号
        let depth = 0;
        let openIndex = -1;
        for (let i = trimmed.length - 1; i >= 0; i--) {
            const ch = trimmed[i];
            if (ch === ")" || ch === "）") depth++;
            else if (ch === "(" || ch === "（") {
                depth--;
                if (depth === 0) { openIndex = i; break; }
            }
        }
        if (openIndex < 0) break;

        // 括号组内不含学时关键词 → 属于课程名，停止剥离
        if (!/讲课|实验|上机|实践|理论/.test(trimmed.slice(openIndex))) break;

        result = trimmed.slice(0, openIndex).trim();
    }

    return result;
}

/**
 * 解析课表页面为课程数组
 * @param {Document} doc 课表页文档
 * @returns {Array<Object>}
 */
function parseTimetableToModel(doc) {
    const table = doc.getElementById("timetable") || doc.getElementById("kbtable");
    if (!table) return [];

    const rows = Array.from(table.querySelectorAll("tr"));

    // 通过表头确定星期列序
    let columnDays = null;
    for (const row of rows) {
        const days = [];
        Array.from(row.querySelectorAll("th, td")).forEach(cell => {
            const text = (cell.textContent || "").replace(/\s/g, "");
            const names = ["星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"];
            const idx = names.findIndex(n => text === n || text.includes(n));
            if (idx >= 0) days.push(idx + 1);
        });
        if (days.length >= 5) { columnDays = days; break; }
    }

    const raw = [];
    let rowIndex = 0;

    rows.forEach(row => {
        const cells = Array.from(row.querySelectorAll("td"));
        if (cells.length === 0) return;

        // 跳过表头行
        const label = (row.querySelector("th")?.textContent || cells[0].textContent || "").replace(/\s/g, "");
        const names = ["星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"];
        if (names.some(n => label.includes(n))) return;
        if (label.includes("节次") && row.querySelectorAll("div").length === 0) return;

        // 行首节次范围
        const pair = label.match(/第?(\d{1,2})[，,~\-](\d{1,2})节/);
        let section;
        if (pair) {
            section = [Math.min(+pair[1], +pair[2]), Math.max(+pair[1], +pair[2])];
        } else {
            const single = label.match(/^第?(\d{1,2})节/) || label.match(/^(\d{1,2})(?!\d)/);
            section = single ? [+single[1], +single[1]] : [rowIndex * 2 + 1, rowIndex * 2 + 2];
        }
        rowIndex++;

        const dayCount = columnDays ? columnDays.length : 7;
        const offset = columnDays ? Math.max(0, cells.length - dayCount) : (cells.length >= 8 ? 1 : 0);

        for (let i = 0; i < dayCount; i++) {
            const cell = cells[i + offset];
            if (!cell) continue;
            const day = columnDays ? columnDays[i] : i + 1;

            parseCell(cell).forEach(item => {
                const weeks = parseWeeks(item.weeksText);
                if (weeks.length === 0) return;
                raw.push({
                    name: item.name,
                    teacher: item.teacher,
                    position: item.position,
                    day: day,
                    startSection: section[0],
                    endSection: section[1],
                    weeks: weeks
                });
            });
        }
    });

    return mergeAndDistinctCourses(raw);
}

// 网络请求

async function request(url, options) {
    const response = await fetch(url, { credentials: "include", ...options });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.text();
}

const formOptions = body => ({
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body
});

/** 教学周历页（含学期列表） */
async function requestSemesterPage() {
    return await request(URL_SEMESTER, { method: "GET" });
}

/** 指定学期的教学周历 */
async function requestSemesterDetailPage(semesterId) {
    return await request(URL_SEMESTER, formOptions(`xnxq01id=${encodeURIComponent(semesterId)}`));
}

/** 指定学期的理论课表 */
async function requestCoursePage(semesterId) {
    return await request(
        URL_COURSE,
        formOptions(`jx0404id=&cj0701id=&zc=&demo=&xnxq01id=${encodeURIComponent(semesterId)}`)
    );
}

// 业务逻辑

/**
 * 获取学期列表，以当前选中项为原点上下各取 3 个
 */
async function fetchSemesterList() {
    const html = await requestSemesterPage();
    const doc = new DOMParser().parseFromString(html, "text/html");
    const select = doc.getElementById("xnxq01id");
    if (!select) return { list: [], defaultIndex: -1 };

    const allOptions = Array.from(select.querySelectorAll("option")).map(opt => ({
        value: opt.value,
        label: opt.textContent.trim(),
        selected: opt.hasAttribute("selected")
    }));

    let selectedIndex = allOptions.findIndex(o => o.selected);
    if (selectedIndex === -1) selectedIndex = 0;

    const start = Math.max(0, selectedIndex - 3);
    const end = Math.min(allOptions.length, selectedIndex + 4);

    return {
        list: allOptions.slice(start, end),
        defaultIndex: selectedIndex - start
    };
}

/**
 * 获取指定学期的开学日期 + 最大周次
 *
 * 注意：周历页可能残留其它学期的日期（实测同时存在 2020年09月05 与 2026年08月31），
 * 因此按学期号筛选：第 1 学期取起始年 7~11 月，第 2 学期取次年 1~4 月。
 * 学期号与页面日期完全对不上时不写入，保留 App 原有配置。
 *
 * @param {string} semesterId 形如 "2026-2027-1"
 * @returns {Promise<{startDate:string|null, totalWeeks:number|null}>}
 */
async function fetchSemesterInfo(semesterId) {
    const html = await requestSemesterDetailPage(semesterId);
    const doc = new DOMParser().parseFromString(html, "text/html");

    const table = doc.getElementById("kbtable") || doc.getElementById("timetable");
    const scope = table || doc;

    const semMatch = String(semesterId || "").match(/^(\d{4})-(\d{4})-(\d)$/);
    const startYear = semMatch ? Number(semMatch[1]) : null;
    const term = semMatch ? Number(semMatch[3]) : null;

    const dates = [];
    Array.from(scope.querySelectorAll("[title]")).forEach(cell => {
        const m = (cell.getAttribute("title") || "").trim().match(/^(\d{4})年(\d{1,2})月(\d{1,2})日?$/);
        if (!m) return;
        const year = Number(m[1]);
        const month = Number(m[2]);
        const day = Number(m[3]);
        if (month < 1 || month > 12 || day < 1 || day > 31) return;
        dates.push({ year, month, iso: `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}` });
    });

    let startDate = null;
    if (dates.length > 0 && startYear && term) {
        const filtered = dates.filter(d => term === 1
            ? d.year === startYear && d.month >= 7 && d.month <= 11
            : d.year === startYear + 1 && d.month >= 1 && d.month <= 4);
        if (filtered.length > 0) {
            filtered.sort((a, b) => a.iso.localeCompare(b.iso));
            startDate = filtered[0].iso;
        }
    }

    let totalWeeks = null;
    const rows = table ? Array.from(table.querySelectorAll("tr")) : [];
    rows.forEach(row => {
        const firstTd = row.querySelector("td, th");
        if (!firstTd) return;
        const n = parseInt((firstTd.textContent || "").trim(), 10);
        if (!isNaN(n) && n > 0 && (totalWeeks === null || n > totalWeeks)) totalWeeks = n;
    });
    if (totalWeeks !== null && (totalWeeks < 8 || totalWeeks > 40)) totalWeeks = null;

    return { startDate, totalWeeks };
}

/**
 * 获取并解析指定学期的课程
 */
async function fetchCourses(semesterId) {
    const html = await requestCoursePage(semesterId);
    return parseTimetableToModel(new DOMParser().parseFromString(html, "text/html"));
}

// 配置保存

async function saveAppConfig(semesterStartDate, totalWeeks) {
    const config = { firstDayOfWeek: 1 };
    if (Number.isInteger(totalWeeks) && totalWeeks > 0) config.semesterTotalWeeks = totalWeeks;
    if (semesterStartDate) config.semesterStartDate = semesterStartDate;
    return await window.shiguangBridgePromise.saveCourseConfig(JSON.stringify(config));
}

/**
 * 作息时间（硬编码，第 1~10 节）
 * 学校调整作息后请提交 PR 更新此数据
 */
async function saveAppTimeSlots() {
    const timeSlots = [
        { number: 1, startTime: "10:00", endTime: "10:45" },
        { number: 2, startTime: "10:55", endTime: "11:40" },
        { number: 3, startTime: "12:20", endTime: "13:05" },
        { number: 4, startTime: "13:15", endTime: "14:00" },
        { number: 5, startTime: "16:00", endTime: "16:45" },
        { number: 6, startTime: "16:55", endTime: "17:40" },
        { number: 7, startTime: "18:10", endTime: "18:55" },
        { number: 8, startTime: "19:05", endTime: "19:50" },
        { number: 9, startTime: "21:00", endTime: "21:45" },
        { number: 10, startTime: "21:55", endTime: "22:40" }
    ];
    return await window.shiguangBridgePromise.savePresetTimeSlots(JSON.stringify(timeSlots));
}

// 流程编排

async function runImportFlow() {
    try {
        // 1. 用户确认
        const confirmed = await window.shiguangBridgePromise.showAlert(
            "提示", "请确保已成功登录教务系统。是否开始导入？", "开始"
        );
        if (!confirmed) return;

        // 2. 获取学期列表
        window.shiguangBridge.showToast("正在获取学期列表...");
        const { list: semesters, defaultIndex } = await fetchSemesterList();
        if (!semesters || semesters.length === 0) {
            window.shiguangBridge.showToast("未获取到学期列表，请检查登录状态。");
            return;
        }

        // 3. 用户选择学期
        const labels = semesters.map(s => s.label);
        const selectedIndex = await window.shiguangBridgePromise.showSingleSelection(
            "选择学期", JSON.stringify(labels), defaultIndex
        );
        if (selectedIndex === null) return;
        const semesterId = semesters[selectedIndex].value;

        // 4. 获取开学日期 + 最大周次
        window.shiguangBridge.showToast("正在获取学期信息...");
        const { startDate: semesterStartDate, totalWeeks } = await fetchSemesterInfo(semesterId);

        // 5. 获取课程
        window.shiguangBridge.showToast("正在请求课程数据...");
        const finalCourses = await fetchCourses(semesterId);
        if (finalCourses.length === 0) {
            window.shiguangBridge.showToast("未发现课程，请检查学期选择或登录状态。");
            return;
        }

        // 6. 保存配置 / 作息 / 课程
        await saveAppConfig(semesterStartDate, totalWeeks);
        await saveAppTimeSlots();
        await window.shiguangBridgePromise.saveImportedCourses(JSON.stringify(finalCourses));

        // 7. 完成
        window.shiguangBridge.showToast(`成功导入 ${finalCourses.length} 条课程`);
        window.shiguangBridge.notifyTaskCompletion();
    } catch (error) {
        window.shiguangBridge.showToast("异常: " + (error && error.message ? error.message : error));
    }
}

// 启动
if (typeof window !== "undefined" && window.shiguangBridgePromise && window.shiguangBridge) {
    runImportFlow();
}
