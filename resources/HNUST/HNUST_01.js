// 湖南科技大学(kdjw.hnust.edu.cn) 拾光课程表适配脚本
// 强智教务，直接请求同源接口，不依赖当前页面；夏冬季作息按 5 月 6 日、10 月 8 日自动切换。

"use strict";

const URL_COURSE = "/jsxsd/xskb/xskb_list.do";
const URL_CALENDAR = "/jsxsd/jxzl/jxzl_query";
const LOGIN_EXPIRED = "LOGIN_EXPIRED";
const REQUEST_TIMEOUT = 20000;

const TIME_SLOTS_WINTER = [
    { number: 1, startTime: "08:00", endTime: "08:45" },
    { number: 2, startTime: "08:55", endTime: "09:40" },
    { number: 3, startTime: "10:00", endTime: "10:45" },
    { number: 4, startTime: "10:55", endTime: "11:40" },
    { number: 5, startTime: "14:00", endTime: "14:45" },
    { number: 6, startTime: "14:55", endTime: "15:40" },
    { number: 7, startTime: "16:00", endTime: "16:45" },
    { number: 8, startTime: "16:55", endTime: "17:40" },
    { number: 9, startTime: "19:00", endTime: "19:45" },
    { number: 10, startTime: "19:55", endTime: "20:40" },
];

const TIME_SLOTS_SUMMER = [
    { number: 1, startTime: "08:00", endTime: "08:45" },
    { number: 2, startTime: "08:55", endTime: "09:40" },
    { number: 3, startTime: "10:00", endTime: "10:45" },
    { number: 4, startTime: "10:55", endTime: "11:40" },
    { number: 5, startTime: "14:30", endTime: "15:15" },
    { number: 6, startTime: "15:25", endTime: "16:10" },
    { number: 7, startTime: "16:30", endTime: "17:15" },
    { number: 8, startTime: "17:25", endTime: "18:10" },
    { number: 9, startTime: "19:30", endTime: "20:15" },
    { number: 10, startTime: "20:25", endTime: "21:10" },
];

function pad2(value) {
    return String(value).padStart(2, "0");
}

function cleanText(value) {
    return String(value || "").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim();
}

function parseHtml(html) {
    return new DOMParser().parseFromString(html, "text/html");
}

function loginExpiredError(message = "登录状态已失效，请重新登录教务系统后重试") {
    return Object.assign(new Error(message), { code: LOGIN_EXPIRED });
}

async function request(url, options) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);
    try {
        const response = await fetch(url, {
            credentials: "include",
            ...(options || {}),
            signal: controller.signal,
        });
        if (response.status === 401 || response.status === 403) throw loginExpiredError();
        if (!response.ok) throw new Error(`请求失败（HTTP ${response.status}）`);

        const finalUrl = new URL(response.url || url, window.location.href);
        if (finalUrl.origin !== window.location.origin || /\/(login|sso|auth)/i.test(finalUrl.pathname)) {
            throw loginExpiredError();
        }
        return await response.text();
    } catch (error) {
        if (error && error.name === "AbortError") throw new Error("请求超时，请检查网络后重试");
        if (error instanceof TypeError) throw new Error("网络请求失败，请检查网络或登录状态后重试");
        throw error;
    } finally {
        clearTimeout(timer);
    }
}

function postForm(url, params) {
    return request(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params.toString(),
    });
}

async function fetchSemesters() {
    const html = await request(URL_COURSE);
    const doc = parseHtml(html);
    const select = doc.getElementById("xnxq01id");
    if (!select) throw loginExpiredError("未获取到学期列表，登录状态可能已失效，请重新登录教务系统后重试");

    const semesters = [];
    let defaultIndex = -1;
    for (const option of Array.from(select.querySelectorAll("option"))) {
        const value = (option.getAttribute("value") || "").trim();
        const label = cleanText(option.textContent);
        if (!value || !label) continue;
        if (defaultIndex < 0 && (option.hasAttribute("selected") || option.selected)) {
            defaultIndex = semesters.length;
        }
        semesters.push({ value, label });
    }
    if (semesters.length === 0) throw new Error("教务系统未返回可选学期");
    return { doc, semesters, defaultIndex: Math.max(defaultIndex, 0) };
}

function buildCourseParams(doc, semesterId) {
    const form = doc.getElementById("Form1");
    if (!form) throw new Error("教务课表页面缺少查询表单，请稍后重试");

    const params = new URLSearchParams();
    for (const element of Array.from(form.querySelectorAll("input[name], select[name], textarea[name]"))) {
        const name = element.getAttribute("name");
        if (!name || element.disabled) continue;

        if (element.tagName === "INPUT") {
            const type = (element.getAttribute("type") || "text").toLowerCase();
            if (["button", "submit", "reset", "file", "image"].includes(type)) continue;
            if ((type === "checkbox" || type === "radio") && !element.hasAttribute("checked")) continue;
            params.append(name, element.getAttribute("value") || "");
        } else if (element.tagName === "SELECT") {
            const option = element.querySelector("option[selected]") || element.querySelector("option");
            params.append(name, option ? option.getAttribute("value") || "" : "");
        } else {
            params.append(name, element.textContent || "");
        }
    }
    params.set("xnxq01id", semesterId);
    return params;
}

function parseWeeks(text) {
    const weeks = new Set();
    for (const segment of text.split(",")) {
        if (!segment) throw new Error(`周次格式异常：${text}`);
        if (segment.includes("-")) {
            const [start, end] = segment.split("-").map(Number);
            if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) {
                throw new Error(`周次格式异常：${text}`);
            }
            for (let week = start; week <= end; week++) weeks.add(week);
        } else {
            const week = Number(segment);
            if (!Number.isInteger(week) || week < 1) throw new Error(`周次格式异常：${text}`);
            weeks.add(week);
        }
    }
    return Array.from(weeks).sort((a, b) => a - b);
}

function parseCourseBlock(html, day) {
    const container = parseHtml(`<div>${html}</div>`).body.firstElementChild;
    if (!container) throw new Error("课表课程块为空");

    let name = "";
    for (const node of Array.from(container.childNodes)) {
        if (node.nodeName === "BR") break;
        name += node.textContent || "";
    }
    name = cleanText(name);
    if (!name) throw new Error("课表课程块缺少课程名");

    const timeEl = container.querySelector('font[title="周次(节次)"]');
    if (!timeEl) throw new Error(`课程「${name}」缺少周次(节次)信息`);
    const timeText = cleanText(timeEl.textContent);
    const match = /^([\d,-]+)\(周\)\[(\d+(?:-\d+)*)节\]$/.exec(timeText);
    if (!match) throw new Error(`无法解析课程「${name}」的周次(节次)：${timeText}`);

    const weeks = parseWeeks(match[1]);
    const sections = match[2].split("-").map(Number);
    const validSections = sections.length > 0 && sections.every(
        (value, index) => Number.isInteger(value) && value >= 1 && (index === 0 || value === sections[index - 1] + 1)
    );
    if (!validSections) throw new Error(`无法解析课程「${name}」的节次：${timeText}`);

    const teacherEl = container.querySelector('font[title="教师"]');
    const positionEl = container.querySelector('font[title="教室"]');
    return {
        name,
        teacher: teacherEl ? cleanText(teacherEl.textContent) : "",
        position: positionEl ? cleanText(positionEl.textContent) : "",
        day,
        startSection: sections[0],
        endSection: sections[sections.length - 1],
        weeks,
    };
}

function mergeAndDistinctCourses(courses) {
    if (courses.length === 0) return [];

    const groups = new Map();
    for (const course of courses) {
        const key = JSON.stringify([course.name, course.teacher, course.position, course.day]);
        let group = groups.get(key);
        if (!group) {
            group = {
                name: course.name,
                teacher: course.teacher,
                position: course.position,
                day: course.day,
                weeksMap: new Map(),
            };
            groups.set(key, group);
        }
        for (const week of course.weeks) {
            if (!group.weeksMap.has(week)) group.weeksMap.set(week, []);
            group.weeksMap.get(week).push({ start: course.startSection, end: course.endSection });
        }
    }

    const result = [];
    for (const group of groups.values()) {
        const sectionsMap = new Map();
        for (const week of Array.from(group.weeksMap.keys()).sort((a, b) => a - b)) {
            const parts = group.weeksMap.get(week).sort((a, b) => a.start - b.start || a.end - b.end);
            const mergedParts = [];
            let current = { ...parts[0] };
            for (let i = 1; i < parts.length; i++) {
                const next = parts[i];
                if (current.end + 1 >= next.start) {
                    current.end = Math.max(current.end, next.end);
                } else {
                    mergedParts.push(current);
                    current = { ...next };
                }
            }
            mergedParts.push(current);

            const signature = mergedParts.map((part) => `${part.start}-${part.end}`).join("|");
            if (!sectionsMap.has(signature)) sectionsMap.set(signature, { sections: mergedParts, weeks: [] });
            sectionsMap.get(signature).weeks.push(week);
        }

        for (const entry of sectionsMap.values()) {
            for (const section of entry.sections) {
                result.push({
                    name: group.name,
                    teacher: group.teacher,
                    position: group.position,
                    day: group.day,
                    startSection: section.start,
                    endSection: section.end,
                    weeks: entry.weeks,
                });
            }
        }
    }

    return result.sort((a, b) =>
        a.day - b.day ||
        a.startSection - b.startSection ||
        a.endSection - b.endSection ||
        a.name.localeCompare(b.name) ||
        a.teacher.localeCompare(b.teacher) ||
        a.position.localeCompare(b.position) ||
        a.weeks[0] - b.weeks[0]
    );
}

function parseCourses(doc) {
    const table = doc.getElementById("timetable");
    if (!table) throw loginExpiredError("未找到课表表格，登录状态可能已失效，请重新登录教务系统后重试");

    const rawCourses = [];
    for (const row of Array.from(table.querySelectorAll("tr"))) {
        const cells = Array.from(row.querySelectorAll("td"));
        if (cells.length !== 7) continue;

        cells.forEach((cell, dayIndex) => {
            for (const div of Array.from(cell.querySelectorAll("div.kbcontent"))) {
                const html = div.innerHTML.trim();
                if (!html) continue;
                for (const block of html.split(/-{10,}\s*<br\s*\/?>/gi)) {
                    if (!block.replace(/&nbsp;|<br\s*\/?>/gi, "").trim()) continue;
                    rawCourses.push(parseCourseBlock(block, dayIndex + 1));
                }
            }
        });
    }
    return mergeAndDistinctCourses(rawCourses);
}

async function fetchSemesterInfo(semesterId) {
    const params = new URLSearchParams({ xnxq01id: semesterId });
    const html = await postForm(URL_CALENDAR, params);
    const doc = parseHtml(html);
    const table = doc.getElementById("kbtable");
    if (!table) throw new Error("未找到教学周历表格，请稍后重试");

    const weekRows = [];
    for (const row of Array.from(table.querySelectorAll("tr"))) {
        const cells = Array.from(row.querySelectorAll("td"));
        if (cells.length < 2) continue;
        const weekNumber = Number(cells[0].textContent.trim());
        if (!Number.isInteger(weekNumber) || weekNumber < 1) continue;
        weekRows.push({ weekNumber, row });
    }
    if (weekRows.length === 0) throw new Error("教学周历中没有周次数据");

    const firstWeek = weekRows.find((item) => item.weekNumber === 1);
    if (!firstWeek) throw new Error("教学周历中未找到第 1 周");

    const dateCell = firstWeek.row.querySelector("td[title]");
    const dateTitle = (dateCell ? dateCell.getAttribute("title") || "" : "").trim();
    const match = /^(\d{4})年(\d{1,2})月(\d{1,2})/.exec(dateTitle);
    let startDate = null;
    if (match) {
        const year = Number(match[1]);
        const month = Number(match[2]);
        const day = Number(match[3]);
        const start = new Date(year, month - 1, day);
        if (start.getFullYear() === year && start.getMonth() === month - 1 && start.getDate() === day) {
            startDate = `${year}-${pad2(month)}-${pad2(day)}`;
        }
    }

    return {
        startDate,
        totalWeeks: Math.max(...weekRows.map((item) => item.weekNumber)),
    };
}

async function loadSemesterInfo(semesterId) {
    try {
        return await fetchSemesterInfo(semesterId);
    } catch (error) {
        if (error && error.code === LOGIN_EXPIRED) throw error;
        console.error("获取教学周历失败:", error);
        window.shiguangBridge.showToast("教学周历获取失败，将不设置开学日期");
        return null;
    }
}

function buildCourseConfig(calendar, courses) {
    const maxCourseWeek = Math.max(0, ...courses.flatMap((course) => course.weeks));
    return {
        ...(calendar && calendar.startDate ? { semesterStartDate: calendar.startDate } : {}),
        semesterTotalWeeks: Math.max(20, calendar ? calendar.totalWeeks : 0, maxCourseWeek),
        defaultClassDuration: 45,
        defaultBreakDuration: 10,
        firstDayOfWeek: 7,
    };
}

function resolveAnchorDate(calendar, semesterId) {
    if (calendar && calendar.startDate) {
        const [year, month, day] = calendar.startDate.split("-").map(Number);
        return { year, month, day };
    }
    const match = /^(\d{4})-(\d{4})-([12])$/.exec(semesterId);
    if (match) {
        return match[3] === "1"
            ? { year: Number(match[1]), month: 9, day: 1 }
            : { year: Number(match[2]), month: 3, day: 1 };
    }
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
}

function buildComboSchedule(calendar, semesterId) {
    const { year, month, day } = resolveAnchorDate(calendar, semesterId);
    const format = (y, m, d) => `${y}-${pad2(m)}-${pad2(d)}`;

    const summer = (y) => ({
        name: "夏季作息",
        startDate: format(y, 5, 6),
        endDate: format(y, 10, 7),
        defaultClassDuration: 45,
        defaultBreakDuration: 10,
        timeSlots: TIME_SLOTS_SUMMER,
    });
    const winter = (y) => ({
        name: "秋（冬）季作息",
        startDate: format(y, 10, 8),
        endDate: format(y + 1, 5, 5),
        defaultClassDuration: 45,
        defaultBreakDuration: 10,
        timeSlots: TIME_SLOTS_WINTER,
    });

    const isSummer = (month === 5 && day >= 6) || (month > 5 && month < 10) || (month === 10 && day <= 7);
    let publicSchedules;
    if (isSummer) {
        publicSchedules = [summer(year), winter(year)];
    } else if (month >= 10) {
        publicSchedules = [winter(year), summer(year + 1)];
    } else {
        publicSchedules = [winter(year - 1), summer(year)];
    }
    return { name: "湖南科技大学作息（夏季/秋冬季）", publicSchedules };
}

async function runImportFlow() {
    try {
        window.shiguangBridge.showToast("正在获取学期列表...");
        const { doc, semesters, defaultIndex } = await fetchSemesters();

        const selectedIndex = await window.shiguangBridgePromise.showSingleSelection(
            "选择要导入的学期",
            JSON.stringify(semesters.map((semester) => semester.label)),
            defaultIndex
        );
        if (selectedIndex === null) {
            window.shiguangBridge.showToast("已取消导入");
            return;
        }
        if (!Number.isInteger(selectedIndex) || selectedIndex < 0 || selectedIndex >= semesters.length) {
            throw new Error("学期选择结果无效");
        }
        const semester = semesters[selectedIndex];

        window.shiguangBridge.showToast(`正在获取「${semester.label}」课表...`);
        const params = buildCourseParams(doc, semester.value);
        const courseHtml = await postForm(URL_COURSE, params);
        const courses = parseCourses(parseHtml(courseHtml));
        if (courses.length === 0) {
            const unpublished = courseHtml.includes("课表暂未公布");
            await window.shiguangBridgePromise.showAlert(
                "暂无课程",
                unpublished
                    ? `「${semester.label}」课表暂未公布，请选择其他学期。`
                    : `「${semester.label}」没有已排入课表的课程（备注与无课表课程不会导入）。`,
                "确定"
            );
            return;
        }

        window.shiguangBridge.showToast("正在获取教学周历...");
        const calendar = await loadSemesterInfo(semester.value);
        const config = buildCourseConfig(calendar, courses);

        await window.shiguangBridgePromise.saveCourseConfig(JSON.stringify(config));

        let timeSlotsSaved = false;
        try {
            await window.shiguangBridgePromise.savePresetTimeSlots(JSON.stringify(TIME_SLOTS_WINTER));
            timeSlotsSaved = true;
        } catch (error) {
            console.error("保存基础作息失败:", error);
            window.shiguangBridge.showToast("基础作息保存失败，已跳过冬夏令组合作息");
        }

        if (timeSlotsSaved) {
            try {
                await window.shiguangBridgePromise.saveComboSchedule(
                    JSON.stringify(buildComboSchedule(calendar, semester.value))
                );
            } catch (error) {
                console.error("保存组合作息失败:", error);
                window.shiguangBridge.showToast("冬夏令组合作息保存失败，继续导入课程");
            }
        }

        await window.shiguangBridgePromise.saveImportedCourses(JSON.stringify(courses));

        window.shiguangBridge.showToast(`成功导入 ${courses.length} 条课程`);
        window.shiguangBridge.notifyTaskCompletion();
    } catch (error) {
        const message = error && error.message ? error.message : String(error);
        const title = error && error.code === LOGIN_EXPIRED ? "登录已失效" : "导入失败";
        await window.shiguangBridgePromise.showAlert(title, message, "确定");
    }
}

runImportFlow();
