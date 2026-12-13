// 江西水利电力大学(juwp.edu.cn) 拾光课程表适配脚本
// 基于强智教务系统（table.qz-weeklyTable + .qz-tooltip）

const BASE_URL = /jiaowu\.juwp\.edu\.cn/i.test(window.location.hostname)
    ? window.location.origin
    : "http://jiaowu.juwp.edu.cn:8080";
const URL_SEMESTER = `${BASE_URL}/jsxsd/jxzl/jxzl_query`;   // 教学周历（学期列表 + 开学日期 + 最大周次）
const URL_COURSE   = `${BASE_URL}/jsxsd/xskb/xskb_list.do`; // 课表查询

// 工具函数

/**
 * 解析周次字符串，按逗号/顿号分段支持区间与单双周标记
 * 例：1-12周 / 1-16周(单) / 1-8(单),9-16(双) / 1-4,5-12(单)
 * @param {string} weekStr
 * @returns {number[]}
 */
function parseWeeks(weekStr) {
    if (!weekStr) return [];

    const cleaned = String(weekStr)
        .replace(/第/g, '')
        .replace(/周/g, '');
    const segments = cleaned.split(/[,，、;；]/);
    const weeks = [];
    const segRegex = /(\d+)(?:\s*[-~]\s*(\d+))?\s*(?:[（(]?\s*([单双])\s*[)）]?)?/g;

    for (const seg of segments) {
        const s = seg.trim();
        if (!s) continue;

        segRegex.lastIndex = 0;
        let m;
        while ((m = segRegex.exec(s)) !== null) {
            if (m[0] === '') {
                segRegex.lastIndex++;
                continue;
            }
            const a = parseInt(m[1], 10);
            const b = m[2] ? parseInt(m[2], 10) : a;
            const flag = m[3] || '';
            const start = Math.min(a, b);
            const end = Math.max(a, b);

            for (let w = start; w <= end; w++) {
                if (w <= 0) continue;
                if (flag === '单' && w % 2 === 0) continue;
                if (flag === '双' && w % 2 !== 0) continue;
                weeks.push(w);
            }
        }
    }

    return [...new Set(weeks)].sort((a, b) => a - b);
}

/**
 * 节次与周次合并去重函数
 * @param {Array<Object>} courses 原始解析课程数组
 * @returns {Array<Object>} 合并去重后的课程数组
 */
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

// 核心解析逻辑

/**
 * 解析表头星期列顺序（周一为 1，周日为 7）
 * @param {Element} table
 * @returns {number[]}
 */
function parseHeaderDays(table) {
    const headerCells = Array.from(
        table.querySelectorAll('thead tr th, thead tr td')
    );
    const headerDayMap = {
        '星期一': 1,
        '星期二': 2,
        '星期三': 3,
        '星期四': 4,
        '星期五': 5,
        '星期六': 6,
        '星期日': 7,
        '星期天': 7
    };
    const columnDays = [];
    headerCells.forEach(cell => {
        const text = (cell.textContent || '').trim();
        for (const key of Object.keys(headerDayMap)) {
            if (text.includes(key)) {
                columnDays.push(headerDayMap[key]);
                return;
            }
        }
    });
    if (columnDays.length === 0) {
        columnDays.push(1, 2, 3, 4, 5, 6, 7);
    }
    return columnDays;
}

/**
 * 解析单元格中的课程详情（优先读取 .qz-tooltip li.qz-toolitiplists）
 * @param {Element} cell
 * @param {number[]} daysForCell
 * @returns {Array<Object>}
 */
function parseCellAtomic(cell, daysForCell) {
    const results = [];
    const tooltipItems = Array.from(cell.querySelectorAll('.qz-tooltip li.qz-toolitiplists'));

    tooltipItems.forEach((tip) => {
        const name = tip.querySelector('.qz-tooltipContent-title')?.textContent.trim() || '';
        if (!name) return;

        const detailItems = Array.from(tip.querySelectorAll('.qz-tooltipContent-detailitem'));
        const findDetail = (prefix) =>
            detailItems.find(d => d.textContent.trim().startsWith(prefix));

        let teacher = '未知教师';
        const teacherDiv = findDetail('老师：') || findDetail('老师:');
        if (teacherDiv) {
            const t = teacherDiv.textContent.replace(/老师[:：]/, '').trim();
            if (t) teacher = t;
        }

        let position = '未知地点';
        const posDiv = findDetail('地点：') || findDetail('地点:');
        if (posDiv) {
            const p = posDiv.textContent.replace(/地点[:：]/, '').trim();
            if (p && p !== '()' && p !== '（）') position = p;
        }

        let weeks = [];
        let startSection = 0;
        let endSection = 0;
        const timeDiv = findDetail('时间：') || findDetail('时间:');
        if (timeDiv) {
            const t = timeDiv.textContent.replace(/\s+/g, ' ').trim();
            const wm = t.match(/时间[:：]\s*([^\[]+)/);
            if (wm) weeks = parseWeeks(wm[1]);
            const sm = t.match(/\[([\d\-,\s]+?)节\]/);
            if (sm && sm[1]) {
                const nums = sm[1].split(/[^\d]+/).map(Number).filter(n => !isNaN(n) && n > 0);
                if (nums.length > 0) {
                    startSection = Math.min(...nums);
                    endSection = Math.max(...nums);
                }
            }
        }

        if (!name || startSection <= 0 || weeks.length === 0) return;

        daysForCell.forEach(day => {
            results.push({
                name,
                teacher,
                weeks,
                position,
                day,
                startSection,
                endSection
            });
        });
    });

    return results;
}

/**
 * 解析课表 DOM 为课程模型数组
 * @param {Document} doc
 * @returns {Array<Object>}
 */
function parseTimetableToModel(doc) {
    const table = doc.querySelector('table.qz-weeklyTable');
    if (!table) return [];

    const results = [];
    const columnDays = parseHeaderDays(table);

    const bodyRows = Array.from(table.querySelectorAll('tbody tr'));
    const occupied = new Array(columnDays.length + 1).fill(0);

    bodyRows.forEach(row => {
        const allTds = Array.from(row.querySelectorAll('td'));
        if (allTds.length === 0) return;

        let colCursor = 0;

        allTds.forEach(td => {
            while (colCursor < occupied.length && occupied[colCursor] > 0) {
                occupied[colCursor]--;
                colCursor++;
            }
            if (colCursor >= occupied.length) return;

            const isTimeLabel =
                td.getAttribute('name') === 'timeTd' ||
                td.classList.contains('qz-weeklyTable-label');

            const colspan = parseInt(td.getAttribute('colspan') || '1', 10);
            const rowspan = parseInt(td.getAttribute('rowspan') || '1', 10);

            if (isTimeLabel) {
                if (rowspan > 1) {
                    for (let c = colCursor; c < colCursor + colspan && c < occupied.length; c++) {
                        occupied[c] = rowspan - 1;
                    }
                }
                colCursor += colspan;
                return;
            }

            const dayStart = colCursor - 1;
            const daysForCell = [];
            for (let c = dayStart; c < dayStart + colspan && c < columnDays.length; c++) {
                if (c >= 0) daysForCell.push(columnDays[c]);
            }

            const cellResults = parseCellAtomic(td, daysForCell);
            results.push(...cellResults);

            if (rowspan > 1) {
                for (let c = colCursor; c < colCursor + colspan && c < occupied.length; c++) {
                    occupied[c] = rowspan - 1;
                }
            }

            colCursor += colspan;
        });
    });

    return mergeAndDistinctCourses(results);
}

// 网络请求封装

/**
 * GET 教学周历页面（备用学期列表来源）
 */
async function requestSemesterPage() {
    const response = await fetch(URL_SEMESTER, {
        method: "GET",
        credentials: "include"
    });
    if (!response.ok) throw new Error(`周历页面请求失败（HTTP ${response.status}）`);
    return await response.text();
}

/**
 * POST 教学周历页面（用于获取指定学期的开学日期与最大周次）
 * @param {string} semesterId 形如 "2026-2027-1"
 */
async function requestSemesterDetailPage(semesterId) {
    const response = await fetch(URL_SEMESTER, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `xnxq01id=${encodeURIComponent(semesterId)}`,
        credentials: "include"
    });
    if (!response.ok) throw new Error(`周历详情请求失败（HTTP ${response.status}）`);
    return await response.text();
}

/**
 * GET 个人学期理论课表页面
 * @param {string} [semesterId] 形如 "2026-2027-1"
 */
async function requestCoursePage(semesterId) {
    const params = new URLSearchParams({ viweType: "0" });
    if (semesterId) {
        params.set("xnxq01id", semesterId);
    }

    const response = await fetch(`${URL_COURSE}?${params.toString()}`, {
        method: "GET",
        referrer: `${URL_COURSE}?viweType=0`,
        credentials: "include"
    });
    if (!response.ok) throw new Error(`课表页面请求失败（HTTP ${response.status}）`);
    return await response.text();
}

// 业务逻辑

/**
 * 解析 #xnxq01id 下拉选项，以 selected 为原点上下各取 3 个
 * @param {Document} doc
 * @returns {{list: Array<{value:string,label:string}>, defaultIndex:number}}
 */
function extractSemesterOptions(doc) {
    const select = doc.getElementById("xnxq01id");
    if (!select) return { list: [], defaultIndex: -1 };

    const allOptions = Array.from(select.querySelectorAll("option"))
        .map(opt => ({
            value: (opt.value || opt.textContent || "").trim(),
            label: opt.textContent.trim(),
            selected: opt.hasAttribute("selected")
        }))
        .filter(opt => opt.value);

    if (allOptions.length === 0) return { list: [], defaultIndex: -1 };

    let selectedIndex = allOptions.findIndex(o => o.selected);
    if (selectedIndex === -1) selectedIndex = 0;

    const start = Math.max(0, selectedIndex - 3);
    const end = Math.min(allOptions.length, selectedIndex + 4);

    const list = allOptions.slice(start, end);
    const defaultIndex = selectedIndex - start;

    return { list, defaultIndex };
}

/**
 * 获取学期列表：优先从课表页获取完整学期（含周历未录入的学期如 2025-2026-2），失败时回退周历页
 * @returns {Promise<{list: Array<{value:string,label:string}>, defaultIndex:number}>}
 */
async function fetchSemesterList() {
    try {
        const courseHtml = await requestCoursePage();
        const courseDoc = new DOMParser().parseFromString(courseHtml, "text/html");
        const fromCourse = extractSemesterOptions(courseDoc);
        if (fromCourse.list.length > 0) return fromCourse;
    } catch (_) {
        // 回退到周历页
    }

    const html = await requestSemesterPage();
    const doc = new DOMParser().parseFromString(html, "text/html");
    return extractSemesterOptions(doc);
}

/**
 * 获取指定学期的开学日期（第1周周一）+ 最大周次
 * 优先兼容强智通解 td[title]="YYYY年MM月DD"，若页面为 #dataTable 无 title 则按月日单元格反推第1周周一
 * @param {string} semesterId 形如 "2026-2027-1"
 * @returns {Promise<{startDate: string|null, totalWeeks: number|null}>}
 */
async function fetchSemesterInfo(semesterId) {
    const html = await requestSemesterDetailPage(semesterId);
    const doc = new DOMParser().parseFromString(html, "text/html");
    const timetable = doc.getElementById("dataTable") || doc.getElementById("kbtable");
    if (!timetable) return { startDate: null, totalWeeks: null };

    const rows = Array.from(timetable.querySelectorAll("tbody tr, tr"))
        .filter(r => r.querySelector("td"));
    if (rows.length === 0) return { startDate: null, totalWeeks: null };

    let week1Row = null;
    for (const row of rows) {
        const label = row.querySelector("td.qz-weeklyTable-label, td")?.textContent.trim() || "";
        if (label === "第1周" || label === "1") {
            week1Row = row;
            break;
        }
    }
    if (!week1Row) week1Row = rows[0];

    let startDate = null;

    // 1. 优先尝试强智通解：第一个带 title="YYYY年MM月DD(日)" 的单元格
    const firstDateCell = week1Row.querySelector("td[title]");
    const title = firstDateCell?.getAttribute("title")?.trim() || "";
    const titleMatch = title.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日?$/);
    if (titleMatch) {
        const m = titleMatch[2].padStart(2, "0");
        const d = titleMatch[3].padStart(2, "0");
        startDate = `${titleMatch[1]}-${m}-${d}`;
    }

    // 2. 回退方案：JUWP #dataTable 单元格无 title，且第1周周一仅显示日号，需从含 "MM月DD日" 的格反推周一
    if (!startDate) {
        const semMatch = semesterId.match(/^(\d{4})-(\d{4})-(\d)$/);
        const firstYear = semMatch ? parseInt(semMatch[1], 10) : new Date().getFullYear();
        const secondYear = semMatch ? parseInt(semMatch[2], 10) : firstYear + 1;
        const term = semMatch ? parseInt(semMatch[3], 10) : 1;

        const dayCells = Array.from(week1Row.querySelectorAll("td.qz-weeklyTable-normalDay"));
        for (let idx = 0; idx < Math.min(dayCells.length, 7); idx++) {
            const cellText = dayCells[idx].textContent || "";
            const dm = cellText.match(/(\d{1,2})月(\d{1,2})日/);
            if (dm) {
                const month = parseInt(dm[1], 10);
                const day = parseInt(dm[2], 10);
                const year = term === 2 ? secondYear : (month >= 8 ? firstYear : secondYear);

                const d = new Date(year, month - 1, day);
                d.setDate(d.getDate() - idx);
                const y = d.getFullYear();
                const m = String(d.getMonth() + 1).padStart(2, "0");
                const dd = String(d.getDate()).padStart(2, "0");
                startDate = `${y}-${m}-${dd}`;
                break;
            }
        }
    }

    let totalWeeks = null;
    for (const row of rows) {
        const label = row.querySelector("td.qz-weeklyTable-label, td")?.textContent.trim() || "";
        const wm = label.match(/^(?:第)?(\d+)(?:周)?$/);
        if (wm) {
            const n = parseInt(wm[1], 10);
            if (!isNaN(n) && n > 0) {
                if (totalWeeks === null || n > totalWeeks) totalWeeks = n;
            }
        }
    }

    return { startDate, totalWeeks };
}

/**
 * 获取并解析指定学期的课程
 * @param {string} semesterId 形如 "2026-2027-1"
 * @returns {Promise<Array<Object>>}
 */
async function fetchCourses(semesterId) {
    const html = await requestCoursePage(semesterId);
    return parseTimetableToModel(new DOMParser().parseFromString(html, "text/html"));
}

// 配置保存

/**
 * @param {string|null} semesterStartDate
 * @param {number|null} totalWeeks
 */
async function saveAppConfig(semesterStartDate, totalWeeks) {
    /** @type {{semesterTotalWeeks: number, defaultClassDuration: number, defaultBreakDuration: number, firstDayOfWeek: number, semesterStartDate?: string}} */
    const config = {
        "semesterTotalWeeks": totalWeeks || 20,
        "defaultClassDuration": 40,
        "defaultBreakDuration": 5,
        "firstDayOfWeek": 1
    };
    if (semesterStartDate) {
        config.semesterStartDate = semesterStartDate;
    }
    return await window.shiguangBridgePromise.saveCourseConfig(JSON.stringify(config));
}

/**
 * 江西水利电力大学作息时间表（11 节，40分钟/节，小课间5分钟）
 * 对应大节：08:30~09:55 / 10:15~11:40 / 14:00~15:25 / 15:45~17:10 / 19:00~21:10
 */
async function saveAppTimeSlots() {
    const timeSlots = [
        { "number": 1,  "startTime": "08:30", "endTime": "09:10" },
        { "number": 2,  "startTime": "09:15", "endTime": "09:55" },
        { "number": 3,  "startTime": "10:15", "endTime": "10:55" },
        { "number": 4,  "startTime": "11:00", "endTime": "11:40" },
        { "number": 5,  "startTime": "14:00", "endTime": "14:40" },
        { "number": 6,  "startTime": "14:45", "endTime": "15:25" },
        { "number": 7,  "startTime": "15:45", "endTime": "16:25" },
        { "number": 8,  "startTime": "16:30", "endTime": "17:10" },
        { "number": 9,  "startTime": "19:00", "endTime": "19:40" },
        { "number": 10, "startTime": "19:45", "endTime": "20:25" },
        { "number": 11, "startTime": "20:30", "endTime": "21:10" }
    ];

    return await window.shiguangBridgePromise.savePresetTimeSlots(JSON.stringify(timeSlots));
}

// 流程编排

async function runImportFlow() {
    try {
        if (!/jiaowu\.juwp\.edu\.cn/i.test(window.location.hostname)) {
            await window.shiguangBridgePromise.showAlert(
                "提示",
                "当前尚未进入教务系统页面，请先完成登录并进入教务系统（jiaowu.juwp.edu.cn）后再点击执行导入。",
                "知道了"
            );
            return;
        }

        const confirmed = await window.shiguangBridgePromise.showAlert(
            "提示", "请确保已成功登录教务系统。是否开始导入？", "开始"
        );
        if (!confirmed) return;

        window.shiguangBridge.showToast("正在获取学期列表...");
        const { list: semesters, defaultIndex } = await fetchSemesterList();
        if (!semesters || semesters.length === 0) {
            window.shiguangBridge.showToast("未获取到学期列表，请检查登录状态。");
            return;
        }

        const labels = semesters.map(s => s.label);
        const selectedIndex = await window.shiguangBridgePromise.showSingleSelection(
            "选择学期", JSON.stringify(labels), defaultIndex
        );
        if (selectedIndex === null) return;
        const semesterId = semesters[selectedIndex].value;

        window.shiguangBridge.showToast("正在获取学期信息...");
        const { startDate: semesterStartDate, totalWeeks } = await fetchSemesterInfo(semesterId);

        window.shiguangBridge.showToast("正在请求课程数据...");
        const finalCourses = await fetchCourses(semesterId);
        if (finalCourses.length === 0) {
            window.shiguangBridge.showToast("未发现课程，请检查学期选择或登录状态。");
            return;
        }

        const resolvedTotalWeeks = totalWeeks || Math.max(20, ...finalCourses.flatMap(c => c.weeks));
        await saveAppConfig(semesterStartDate, resolvedTotalWeeks);
        await saveAppTimeSlots();
        await window.shiguangBridgePromise.saveImportedCourses(JSON.stringify(finalCourses));

        window.shiguangBridge.showToast(`成功导入 ${finalCourses.length} 门课程`);
        window.shiguangBridge.notifyTaskCompletion();
    } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        window.shiguangBridge.showToast("异常: " + msg);
    }
}

// 启动导入流程
runImportFlow();
