// 成都理工大学(jw.cdut.edu.cn) 拾光课程表适配脚本
// 维护者：nan-zhia
// 教务有瑞数防护，直接 fetch 会返回 400，改用隐藏 iframe 加载页面后解析表格

const BASE_URL = "https://jw.cdut.edu.cn";
const URL_SEMESTER = `${BASE_URL}/jsxsd/jxzl/jxzl_query`;
const URL_COURSE   = `${BASE_URL}/jsxsd/xskb/xskb_list.do`;

// 成都理工大学作息（教务处公布，11 节）
const TIME_SLOTS = [
    { number: 1,  startTime: "08:10", endTime: "08:55" },
    { number: 2,  startTime: "09:00", endTime: "09:45" },
    { number: 3,  startTime: "10:15", endTime: "11:00" },
    { number: 4,  startTime: "11:05", endTime: "11:50" },
    { number: 5,  startTime: "14:30", endTime: "15:15" },
    { number: 6,  startTime: "15:20", endTime: "16:05" },
    { number: 7,  startTime: "16:25", endTime: "17:10" },
    { number: 8,  startTime: "17:15", endTime: "18:00" },
    { number: 9,  startTime: "19:10", endTime: "19:55" },
    { number: 10, startTime: "20:00", endTime: "20:45" },
    { number: 11, startTime: "20:50", endTime: "21:35" }
];

// 工具函数

function parseWeeks(weekStr) {
    const weeks = [];
    if (!weekStr) return weeks;
    const pureWeekData = weekStr.split("(")[0];
    pureWeekData.split(",").forEach(seg => {
        if (seg.includes("-")) {
            const [s, e] = seg.split("-").map(Number);
            if (!isNaN(s) && !isNaN(e)) {
                for (let i = s; i <= e; i++) weeks.push(i);
            }
        } else {
            const w = parseInt(seg, 10);
            if (!isNaN(w)) weeks.push(w);
        }
    });
    return [...new Set(weeks)].sort((a, b) => a - b);
}

// 从课程内部 "[01-02节]" 提取节次，不连续时拆分为多段
function parseSections(weekStr) {
    const match = weekStr.match(/\[([\d-]+)节\]/);
    if (!match) return [];

    const sections = match[1].split("-").map(Number).sort((a, b) => a - b);
    const ranges = [];
    sections.forEach(section => {
        const last = ranges[ranges.length - 1];
        if (last && section === last.endSection + 1) last.endSection = section;
        else ranges.push({ startSection: section, endSection: section });
    });
    return ranges;
}

// 节次与周次合并去重
function mergeAndDistinctCourses(courses) {
    if (courses.length <= 1) return courses;

    const grouped = {};
    courses.forEach(c => {
        const key = `${c.day}|${c.name}|${c.teacher}|${c.position}`;

        if (!grouped[key]) {
            grouped[key] = {
                name: c.name,
                teacher: c.teacher,
                position: c.position,
                day: c.day,
                weeksMap: {}
            };
        }

        c.weeks.forEach(w => {
            if (!grouped[key].weeksMap[w]) grouped[key].weeksMap[w] = [];
            grouped[key].weeksMap[w].push({ start: c.startSection, end: c.endSection });
        });
    });

    const finalResult = [];

    Object.values(grouped).forEach(group => {
        const sortedWeeks = Object.keys(group.weeksMap).map(Number).sort((a, b) => a - b);
        const sectionsMap = {};

        sortedWeeks.forEach(w => {
            const parts = group.weeksMap[w];
            parts.sort((a, b) => a.start - b.start || a.end - b.end);

            const mergedParts = [];
            let cur = parts[0];
            for (let i = 1; i < parts.length; i++) {
                if (cur.end + 1 >= parts[i].start) {
                    cur.end = Math.max(cur.end, parts[i].end);
                } else {
                    mergedParts.push(cur);
                    cur = parts[i];
                }
            }
            mergedParts.push(cur);

            const sig = mergedParts.map(p => `${p.start}-${p.end}`).join('|');
            if (!sectionsMap[sig]) {
                sectionsMap[sig] = { sections: mergedParts, weeks: [] };
            }
            sectionsMap[sig].weeks.push(w);
        });

        Object.values(sectionsMap).forEach(secGroup => {
            secGroup.sections.forEach(sec => {
                finalResult.push({
                    name: group.name,
                    teacher: group.teacher,
                    position: group.position,
                    day: group.day,
                    startSection: sec.start,
                    endSection: sec.end,
                    weeks: secGroup.weeks
                });
            });
        });
    });

    finalResult.sort((a, b) =>
        a.day - b.day ||
        a.startSection - b.startSection ||
        a.name.localeCompare(b.name) ||
        a.weeks[0] - b.weeks[0]
    );

    return finalResult;
}

// 核心解析逻辑

// 无 title/name 的 font 为课名，其后带 title 的节点归属该门课
function parseCourseDiv(div, day, results) {
    let course = null;

    const finishCourse = () => {
        if (!course) return;
        const weeks = parseWeeks(course.weekText);
        if (course.name && weeks.length > 0) {
            parseSections(course.weekText).forEach(range => {
                results.push({
                    name: course.name,
                    teacher: course.teacher,
                    position: course.position,
                    weeks: weeks,
                    day: day,
                    startSection: range.startSection,
                    endSection: range.endSection
                });
            });
        }
        course = null;
    };

    div.querySelectorAll("font").forEach(font => {
        const title = font.getAttribute("title");
        const nameAttr = font.getAttribute("name");
        const text = font.textContent.trim();
        if (!title && !nameAttr) {
            finishCourse();
            course = { name: text, teacher: "", position: "", weekText: "" };
        } else if (course) {
            if (title === "教师") course.teacher = text;
            else if (title === "教室") course.position = text;
            else if (title === "周次(节次)") course.weekText = text;
        }
    });
    finishCourse();
}

function parseTimetableToModel(doc) {
    const timetable = doc.getElementById("timetable");
    if (!timetable) return [];

    const results = [];
    const rows = Array.from(timetable.querySelectorAll("tr")).slice(1);

    rows.forEach(row => {
        // 中午行仅含占位节次，不在 11 节作息内
        if (row.cells[0].textContent.includes("中午")) return;

        const cells = row.querySelectorAll("td");
        if (cells.length < 7) return;
        cells.forEach((cell, dayIndex) => {
            const day = dayIndex + 1;
            cell.querySelectorAll("div.kbcontent").forEach(div => {
                parseCourseDiv(div, day, results);
            });
        });
    });

    return mergeAndDistinctCourses(results);
}

// 页面加载封装

function waitForFrameLoad(iframe) {
    return new Promise(resolve => {
        iframe.addEventListener("load", resolve, { once: true });
    });
}

function getFrameDocument(iframe) {
    try {
        return iframe.contentWindow.document;
    } catch (error) {
        // 读不到说明登录过期，跳到统一身份认证了
        throw new Error("登录已过期，请重新登录教务系统");
    }
}

async function withPage(url, task) {
    const iframe = document.createElement("iframe");
    // 防护页在 0 尺寸 iframe 里不运行，留尺寸移到屏幕外
    iframe.style.cssText =
        "position:fixed;left:-10000px;top:0;width:1200px;height:800px;" +
        "opacity:0.01;pointer-events:none;border:0;";
    const loaded = waitForFrameLoad(iframe);
    iframe.src = url;
    document.body.appendChild(iframe);
    try {
        await loaded;
        return await task(iframe, getFrameDocument(iframe));
    } finally {
        iframe.remove();
    }
}

async function selectSemester(iframe, doc, semesterId) {
    const select = doc.getElementById("xnxq01id");
    if (!select) throw new Error("未找到学期选择框，请重新登录教务系统");
    if (select.value === semesterId) return doc;

    const loaded = waitForFrameLoad(iframe);
    select.value = semesterId;
    select.form.submit();
    await loaded;
    return getFrameDocument(iframe);
}

async function requestSemesterPage() {
    return withPage(URL_SEMESTER, (iframe, doc) => doc);
}

async function requestSemesterDetailPage(semesterId) {
    return withPage(URL_SEMESTER, (iframe, doc) => selectSemester(iframe, doc, semesterId));
}

async function requestCoursePage(semesterId) {
    return withPage(URL_COURSE, (iframe, doc) => selectSemester(iframe, doc, semesterId));
}

// 业务逻辑

async function fetchSemesterList() {
    const doc = await requestSemesterPage();
    const select = doc.getElementById("xnxq01id");
    if (!select) return { list: [], defaultIndex: -1 };

    const allOptions = Array.from(select.options).map(opt => ({
        value: opt.value,
        label: opt.textContent.trim(),
        selected: opt.selected
    }));
    const selectedIndex = Math.max(0, allOptions.findIndex(o => o.selected));
    const start = Math.max(0, selectedIndex - 3);
    const end = Math.min(allOptions.length, selectedIndex + 4);
    return { list: allOptions.slice(start, end), defaultIndex: selectedIndex - start };
}

async function fetchSemesterInfo(semesterId) {
    const doc = await requestSemesterDetailPage(semesterId);
    const table = doc.getElementById("kbtable");
    const rows = Array.from(table?.querySelectorAll("tr") || []).filter(row => row.querySelector("td"));
    if (rows.length === 0) return { startDate: null, totalWeeks: null };

    const title = rows[0].querySelector("td[title]")?.getAttribute("title") || "";
    const match = title.match(/^(\d{4})年(\d{2})月(\d{2})$/);
    const startDate = match ? `${match[1]}-${match[2]}-${match[3]}` : null;
    const totalWeeks = Math.max(0, ...rows.map(row => parseInt(row.cells[0].textContent.trim(), 10)).filter(Boolean));
    return { startDate, totalWeeks };
}

async function fetchCourses(semesterId) {
    const doc = await requestCoursePage(semesterId);
    return parseTimetableToModel(doc);
}

// 配置保存

async function saveAppConfig(semesterStartDate, totalWeeks) {
    const config = {
        semesterTotalWeeks: totalWeeks || 20,
        firstDayOfWeek: 1
    };
    if (semesterStartDate) config.semesterStartDate = semesterStartDate;
    return await window.shiguangBridgePromise.saveCourseConfig(JSON.stringify(config));
}

async function saveAppTimeSlots() {
    return await window.shiguangBridgePromise.savePresetTimeSlots(JSON.stringify(TIME_SLOTS));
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
        if (selectedIndex === null || !Number.isInteger(selectedIndex) || selectedIndex < 0 || selectedIndex >= semesters.length) return;
        const semesterId = semesters[selectedIndex].value;

        // 4. 获取开学日期和最大周次
        window.shiguangBridge.showToast("正在获取学期信息...");
        const { startDate: semesterStartDate, totalWeeks } = await fetchSemesterInfo(semesterId);

        // 5. 获取课程
        window.shiguangBridge.showToast("正在请求课程数据...");
        const finalCourses = await fetchCourses(semesterId);
        if (finalCourses.length === 0) {
            window.shiguangBridge.showToast("未发现课程，请检查学期选择或登录状态。");
            return;
        }

        // 6. 保存配置、作息和课程
        const maxCourseWeek = Math.max(...finalCourses.map(c => c.weeks[c.weeks.length - 1]));
        await saveAppConfig(semesterStartDate, Math.max(totalWeeks || 20, maxCourseWeek));
        await saveAppTimeSlots();
        await window.shiguangBridgePromise.saveImportedCourses(JSON.stringify(finalCourses));

        // 7. 完成
        window.shiguangBridge.showToast(`成功导入 ${finalCourses.length} 门课程`);
        window.shiguangBridge.notifyTaskCompletion();
    } catch (error) {
        window.shiguangBridge.showToast("异常: " + error.message);
    }
}

runImportFlow();
