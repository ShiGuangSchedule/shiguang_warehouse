// resources/YZPC/yzpc.js
// 扬州职业技术大学（yzpc.edu.cn）教学综合管理系统 拾光课程表适配脚本
//
// 系统识别：金智/树维（beangle）EAMS 内核，入口 /eams/homeExt.action。
// 参照本仓库中上海电力大学（SHIEP）、郑州航空工业管理学院（ZUA）、
// 湖南师范大学（HUNNU）等同类 EAMS 适配脚本改写。
//
// 前置条件：**只需登录**，不需要手动打开「我的课表」页面。
// 脚本自己通过接口探测 ids / tagId，拉取学期列表与课表数据。
//
// 与其它 EAMS 学校的差异：
//   1. 学校有瘦西湖、高邮湖两个校区，作息不同（2026-10-08 起：瘦西湖 11 节、
//      高邮湖 10 节），课表返回的教室名带「(高邮湖校区)/(瘦西湖校区)」后缀，
//      脚本据此自动判断校区，并让用户确认；
//   2. 瘦西湖校区崇思楼第 3 节为 10:00-10:45，第 4、5 节依次顺延 10 分钟，
//      对地点含「崇思」且节次落在 3-5 的课程用自定义时间还原真实上下课时间；
//   3. 课表里含「停课」记录（教室名就是「停课」），属于当周取消，导入时跳过；
//   4. 学期日历接口返回英文日期（Aug 31, 2026~Jan 15, 2027），单独解析。

"use strict";

// 脚本在 App 的 WebView 里运行，location.origin 就是教务系统域名，
// 这样 http/https 或更换域名时都不需要改代码。
const ORIGIN =
    window.location && window.location.origin && window.location.origin !== "null"
        ? window.location.origin
        : "https://jw.yzpc.edu.cn";
const EAMS_BASE = `${ORIGIN}/eams`;

// 登录入口是「平台登录」→ 统一身份认证（cas.yzpc.edu.cn），与教务系统不同源，
// 脚本在认证页面上取不到数据，先提示用户把登录走完。
function isOnAuthPage() {
    const host = (window.location && window.location.hostname || "").toLowerCase();
    return host.startsWith("cas.") || host.startsWith("auth.") || host.startsWith("sso.");
}

const MAX_ATTEMPTS = 4;
const RETRY_DELAY_MS = 1000;
const MAX_SUPPORTED_WEEK = 60;

/**
 * 校区与作息。
 * 数据来源：扬州职业技术大学办公室/教务处《作息时间安排》通知，2026-10-08 起执行。
 *   瘦西湖：上午 4 节（07:50 起）、下午 4 节（14:00 起）、晚上 3 节，共 11 节
 *   高邮湖：上午 4 节（08:30 起）、下午 4 节（14:00 起）、晚上 2 节，共 10 节
 * 如学校后续调整，直接改这里即可。
 */
const CAMPUSES = [
    {
        key: "SXH",
        name: "瘦西湖校区",
        slots: [
            { number: 1, startTime: "07:50", endTime: "08:35" },
            { number: 2, startTime: "08:45", endTime: "09:30" },
            { number: 3, startTime: "09:50", endTime: "10:35" },
            { number: 4, startTime: "10:45", endTime: "11:30" },
            { number: 5, startTime: "14:00", endTime: "14:45" },
            { number: 6, startTime: "14:55", endTime: "15:40" },
            { number: 7, startTime: "15:55", endTime: "16:40" },
            { number: 8, startTime: "16:50", endTime: "17:35" },
            { number: 9, startTime: "18:30", endTime: "19:15" },
            { number: 10, startTime: "19:25", endTime: "20:10" },
            { number: 11, startTime: "20:20", endTime: "21:05" }
        ]
    },
    {
        key: "GYH",
        name: "高邮湖校区",
        slots: [
            { number: 1, startTime: "08:30", endTime: "09:15" },
            { number: 2, startTime: "09:25", endTime: "10:10" },
            { number: 3, startTime: "10:25", endTime: "11:10" },
            { number: 4, startTime: "11:20", endTime: "12:05" },
            { number: 5, startTime: "14:00", endTime: "14:45" },
            { number: 6, startTime: "14:55", endTime: "15:40" },
            { number: 7, startTime: "15:55", endTime: "16:40" },
            { number: 8, startTime: "16:50", endTime: "17:35" },
            { number: 9, startTime: "19:00", endTime: "19:45" },
            { number: 10, startTime: "19:55", endTime: "20:40" }
        ]
    }
];

// 崇思楼特殊节次（仅瘦西湖校区）：第 3 节 10:00-10:45，第 4、5 节依次顺延 10 分钟
const CHONGSI_OVERRIDE = {
    3: { startTime: "10:00", endTime: "10:45" },
    4: { startTime: "10:55", endTime: "11:40" },
    5: { startTime: "11:50", endTime: "12:35" }
};

// ===== 工具函数 =====

function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

/** 按逗号切分 JS 参数串，忽略引号与括号内的逗号（如 actTeacherId.join(',')） */
function powerSplit(paramsRaw) {
    const args = [];
    let current = "";
    let depth = 0;
    let inQuote = false;
    let quoteChar = "";

    for (let i = 0; i < paramsRaw.length; i++) {
        const char = paramsRaw[i];
        if ((char === '"' || char === "'") && (i === 0 || paramsRaw[i - 1] !== "\\")) {
            if (!inQuote) {
                inQuote = true;
                quoteChar = char;
            } else if (char === quoteChar) {
                inQuote = false;
            }
        }
        if (!inQuote) {
            if (char === "(" || char === "[" || char === "{") depth++;
            if (char === ")" || char === "]" || char === "}") depth--;
        }
        if (char === "," && depth === 0 && !inQuote) {
            args.push(cleanArg(current));
            current = "";
        } else {
            current += char;
        }
    }
    args.push(cleanArg(current));
    return args;
}

function cleanArg(value) {
    const trimmed = String(value).trim();
    if (trimmed === "null" || trimmed === "undefined") return null;
    return trimmed.replace(/^["']|["']$/g, "");
}

/**
 * 去掉课程名末尾的课程序号，例如「中华优秀传统文化1(00A10030.36)」→「中华优秀传统文化1」。
 * 只删形如 (09B10010.03) 的课号，课程名自带的括号（体育1(篮球)、大学英语（1））必须保留。
 */
function stripCourseNo(courseName) {
    const name = String(courseName || "").trim();
    const stripped = name.replace(/\s*[(（][0-9A-Za-z]{3,}\.[0-9A-Za-z]{1,4}[)）]\s*$/, "").trim();
    return stripped || name;
}

/** 周次位图 → 周次数组。第 0 位是占位符，第 i 位为 "1" 表示第 i 周有课 */
function parseWeeksBitmap(bitmap) {
    const weeks = [];
    const value = String(bitmap || "");
    for (let week = 1; week < value.length && week <= MAX_SUPPORTED_WEEK; week++) {
        if (value[week] === "1") weeks.push(week);
    }
    return weeks;
}

/** 清理教室名：(高)6教学楼A102(大)(高邮湖校区) → 6教学楼A102(大) */
function cleanPosition(position) {
    return String(position || "未知地点")
        .replace(/\s*[(（]\s*(?:高邮湖|瘦西湖)校区\s*[)）]\s*$/, "")
        .replace(/^[(（]\s*高\s*[)）]\s*/, "")
        .replace(/\s+/g, " ")
        .trim() || "未知地点";
}

/**
 * 课程合并：按 (课程名|教师|地点|星期) 分组，把每周占用的节次建成矩阵，
 * 再把形状相同的连续节次块聚合成一条课程。这样能正确处理
 * 「第 1-9 周上 1-2 节、第 10 周只上第 2 节」这类不规则安排。
 */
function mergeContinuousLessons(lessons) {
    if (!lessons || lessons.length === 0) return [];

    const groups = {};
    lessons.forEach(lesson => {
        const key = `${lesson.name}|${lesson.teacher}|${lesson.position}|${lesson.day}`;
        if (!groups[key]) {
            groups[key] = {
                name: lesson.name,
                teacher: lesson.teacher,
                position: lesson.position,
                day: lesson.day,
                weeksMatrix: Array.from({ length: MAX_SUPPORTED_WEEK + 1 }, () => new Set())
            };
        }
        if (Array.isArray(lesson.weeks)) {
            lesson.weeks.forEach(week => {
                if (Number.isInteger(week) && week > 0 && week <= MAX_SUPPORTED_WEEK) {
                    for (let s = lesson.startSection; s <= lesson.endSection; s++) {
                        groups[key].weeksMatrix[week].add(s);
                    }
                }
            });
        }
    });

    const merged = [];
    for (const key in groups) {
        const group = groups[key];
        const blockMap = {};

        for (let week = 1; week < group.weeksMatrix.length; week++) {
            const sections = Array.from(group.weeksMatrix[week]).sort((a, b) => a - b);
            if (sections.length === 0) continue;

            let start = sections[0];
            let prev = sections[0];
            for (let i = 1; i < sections.length; i++) {
                const curr = sections[i];
                if (curr === prev + 1) {
                    prev = curr;
                } else {
                    const blockKey = `${start}-${prev}`;
                    if (!blockMap[blockKey]) blockMap[blockKey] = [];
                    blockMap[blockKey].push(week);
                    start = curr;
                    prev = curr;
                }
            }
            const blockKey = `${start}-${prev}`;
            if (!blockMap[blockKey]) blockMap[blockKey] = [];
            blockMap[blockKey].push(week);
        }

        for (const blockKey in blockMap) {
            const [startSection, endSection] = blockKey.split("-").map(Number);
            merged.push({
                name: group.name,
                teacher: group.teacher,
                position: group.position,
                day: group.day,
                startSection,
                endSection,
                weeks: blockMap[blockKey].sort((a, b) => a - b)
            });
        }
    }

    merged.sort((a, b) => {
        if (a.day !== b.day) return a.day - b.day;
        if (a.startSection !== b.startSection) return a.startSection - b.startSection;
        return a.name.localeCompare(b.name);
    });
    return merged;
}

/**
 * 解析课表 HTML 中的 TaskActivity。
 *
 * 本系统（beangle EAMS 标准页）的写法：
 *   var teachers = [{id:1689,name:"徐兴国",lab:false}];
 *   var actTeachers = [...];
 *   activity = new TaskActivity(actTeacherId.join(','), actTeacherName.join(','),
 *              "11867(00A10030.36)", "中华优秀传统文化1(00A10030.36)", "1418",
 *              "(高)6教学楼A102(大)(高邮湖校区)", "00001000...", null, null, assistantName, "", "");
 *   index = 2*unitCount+4;
 *   table0.activities[index][...] = activity;
 *
 * 注意教师姓名在参数里是 join 表达式（运行时才拼出来），所以姓名要从该 activity
 * 之前最近的 actTeachers 里取。
 *
 * TaskActivity 参数顺序：teacherIds, teacherNames, courseId, courseName, roomId, roomName, validWeeks
 */
function parseTaskActivities(html) {
    const rawCourses = [];
    if (!html) return { courses: [], unitCount: 0 };

    const unitCountMatch = html.match(/unitCount\s*=\s*(\d+)/);
    const unitCount = unitCountMatch ? parseInt(unitCountMatch[1], 10) : 12;

    // 教师块：记录位置与姓名，供每个 activity 就近取用
    const teacherBlocks = [];
    const teacherRe = /actTeachers\s*=\s*(\[[\s\S]*?\])\s*;/g;
    let tm;
    while ((tm = teacherRe.exec(html)) !== null) {
        const names = [];
        const nameRe = /\bname\s*:\s*"([^"]*)"/g;
        let nm;
        while ((nm = nameRe.exec(tm[1])) !== null) {
            if (nm[1] && names.indexOf(nm[1]) === -1) names.push(nm[1]);
        }
        teacherBlocks.push({ pos: tm.index, names });
    }

    // 先定位所有 activity，再按「本 activity 到下一个 activity 之间」取 index 赋值
    const actRe = /activity\s*=\s*new\s+TaskActivity\s*\(([\s\S]*?)\)\s*;/g;
    const acts = [];
    let am;
    while ((am = actRe.exec(html)) !== null) {
        acts.push({ argsRaw: am[1], start: am.index, end: actRe.lastIndex });
    }

    // index = 星期*unitCount+节次；个别站点写成具体节次数，这里两种都兼容
    const indexRe = new RegExp(
        `index\\s*=\\s*(\\d+)\\s*\\*\\s*(?:unitCount|${unitCount})\\s*\\+\\s*(\\d+)\\s*;`,
        "g"
    );

    for (let i = 0; i < acts.length; i++) {
        const act = acts[i];
        const args = powerSplit(act.argsRaw);
        if (args.length < 7) continue;

        const name = stripCourseNo(args[3]) || "未知课程";
        const weeks = parseWeeksBitmap(args[6]);
        if (weeks.length === 0) continue;

        const rawPosition = String(args[5] || "").trim();

        let teacher = "";
        for (let k = teacherBlocks.length - 1; k >= 0; k--) {
            if (teacherBlocks[k].pos < act.start) {
                teacher = teacherBlocks[k].names.join(",");
                break;
            }
        }
        if (!teacher) {
            // 极少数版本把姓名直接写进参数
            const inline = String(args[1] || "").trim();
            teacher = inline && !inline.includes(".join") && !/^\d+$/.test(inline) ? inline : "未知教师";
        }

        const scope = html.slice(act.end, i + 1 < acts.length ? acts[i + 1].start : html.length);
        indexRe.lastIndex = 0;
        let im;
        while ((im = indexRe.exec(scope)) !== null) {
            const rawDay = parseInt(im[1], 10);
            const rawSection = parseInt(im[2], 10);
            if (rawDay < 0 || rawDay > 6 || rawSection < 0 || rawSection >= unitCount) continue;
            rawCourses.push({
                name,
                teacher,
                position: rawPosition,
                day: rawDay + 1,
                startSection: rawSection + 1,
                endSection: rawSection + 1,
                weeks: [...weeks]
            });
        }
    }

    return { courses: mergeContinuousLessons(rawCourses), unitCount };
}

// ===== 网络 =====

async function request(url, options = {}) {
    const res = await fetch(url, { credentials: "include", ...options });
    if (!res.ok) throw new Error(`网络请求失败: ${res.status}`);
    return await res.text();
}

function looksLikeLoginPage(html) {
    return /authserver|统一身份认证|name="password"/.test(html);
}

/** 带退避重试的请求：EAMS 在短时间内被连发请求时会返回「精简版」页面，需要重试 */
async function requestValidated(url, options, validate, label) {
    let lastError = null;
    let incomplete = -1;

    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        try {
            const text = await request(url, options);
            if (looksLikeLoginPage(text)) {
                throw new Error("未登录或登录已过期，请重新登录教务系统后再试");
            }
            if (validate(text)) return text;
            incomplete = text.length;
            lastError = null;
        } catch (error) {
            lastError = error;
            if (/未登录|登录已过期/.test(error.message)) throw error;
        }
        if (attempt < MAX_ATTEMPTS) await sleep(RETRY_DELAY_MS);
    }

    if (lastError) throw lastError;
    throw new Error(`${label}连续 ${MAX_ATTEMPTS} 次响应不完整（最后一次 ${incomplete} 字节），请稍后重试`);
}

/** 探测 ids（学生内部编号）、学期组件 tagId 与当前学期 */
async function detectParameters() {
    const validate = html =>
        /bg\.form\.addInput\(\s*form\s*,\s*["']ids["']\s*,\s*["']\d+["']\s*\)/.test(html) &&
        /id=["']semesterBar\d+Semester["']/.test(html);

    const html = await requestValidated(`${EAMS_BASE}/courseTableForStd.action`, {}, validate, "探测课表参数");

    const idsMatch = html.match(/bg\.form\.addInput\(\s*form\s*,\s*["']ids["']\s*,\s*["'](\d+)["']\s*\)/);
    const tagIdMatch = html.match(/id=["'](semesterBar\d+Semester)["']/);
    const currentMatch = html.match(/semesterCalendar\(\{[^}]*value\s*:\s*["']?(\d+)["']?/);
    if (!idsMatch || !tagIdMatch) throw new Error("未能识别教务参数，请确认已登录教务系统");

    return {
        ids: idsMatch[1],
        tagId: tagIdMatch[1],
        currentSemesterId: currentMatch ? currentMatch[1] : ""
    };
}

/** 解析学期列表响应（JS 对象字面量，键无引号，不 eval） */
function parseSemesterList(text) {
    const list = [];
    const pattern = /id:(\d+)\s*,\s*schoolYear:"([^"]*)"\s*,\s*name:"([^"]*)"/g;
    let m;
    while ((m = pattern.exec(text)) !== null) {
        const term = m[3].trim();
        const label = /^第.*学期$/.test(term) ? term : `第${term}学期`;
        list.push({ id: m[1], name: `${m[2]} ${label}`.trim() });
    }
    return list;
}

async function getSelectedSemester(tagId, currentSemesterId) {
    const raw = await requestValidated(
        `${EAMS_BASE}/dataQuery.action`,
        {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: `tagId=${encodeURIComponent(tagId)}&dataType=semesterCalendar`
                + `&value=${encodeURIComponent(currentSemesterId || "")}&empty=false`
        },
        text => parseSemesterList(text).length > 0,
        "获取学期列表"
    );

    const list = parseSemesterList(raw);
    if (list.length === 0) throw new Error("未解析到学期列表");

    let defaultIndex = 0;
    for (let i = 0; i < list.length; i++) {
        if (list[i].id === currentSemesterId) defaultIndex = i;
    }

    const idx = await window.shiguangBridgePromise.showSingleSelection(
        "选择学期", JSON.stringify(list.map(s => s.name)), defaultIndex
    );
    if (idx === null || idx === undefined) return null;
    return list[idx] || null;
}

async function fetchAndParseCourses(semesterId, ids) {
    const html = await requestValidated(
        `${EAMS_BASE}/courseTableForStd!courseTable.action`,
        {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: `ignoreHead=1&setting.kind=std&semester.id=${encodeURIComponent(semesterId)}`
                + `&startWeek=&ids=${encodeURIComponent(ids)}`
        },
        text => /new CourseTable/.test(text),
        "获取课表数据"
    );

    if (!/new TaskActivity/.test(html)) {
        throw new Error("该学期没有课程数据（课表为空），请换一个学期再试");
    }
    return parseTaskActivities(html);
}

/** 学期开始日期与总周数 */
function parseCalendarInfo(html) {
    const text = String(html || "")
        .replace(/<[^>]*>/g, " ")
        .replace(/&nbsp;|&#160;/gi, " ")
        .replace(/\u00a0/g, " ");
    if (!/开始\s*\/\s*结束日期/.test(text)) return null;

    // 中文格式：开始/结束日期： 2026-08-31 ~ 2027-01-15 (20)
    const zh = text.match(
        /开始\s*\/\s*结束日期\s*[：:]?\s*(\d{4})\s*-\s*(\d{1,2})\s*-\s*(\d{1,2})\s*~\s*(\d{4})\s*-\s*(\d{1,2})\s*-\s*(\d{1,2})\s*\(\s*(\d+)\s*\)/
    );
    if (zh) {
        const pad = n => String(n).padStart(2, "0");
        return { semesterStartDate: `${zh[1]}-${pad(zh[2])}-${pad(zh[3])}`, semesterTotalWeeks: Number(zh[7]) };
    }

    // 英文格式（本系统实际返回）：开始/结束日期： Aug 31, 2026~Jan 15, 2027 (20)
    const months = { Jan: 1, Feb: 2, Mar: 3, Apr: 4, May: 5, Jun: 6, Jul: 7, Aug: 8, Sep: 9, Oct: 10, Nov: 11, Dec: 12 };
    const en = text.match(
        /([A-Z][a-z]{2})\s+(\d{1,2}),\s*(\d{4})\s*~\s*([A-Z][a-z]{2})\s+(\d{1,2}),\s*(\d{4})\s*\(\s*(\d+)\s*\)/
    );
    if (en && months[en[1]] && months[en[4]]) {
        const pad = n => String(n).padStart(2, "0");
        return {
            semesterStartDate: `${en[3]}-${pad(months[en[1]])}-${pad(en[2])}`,
            semesterTotalWeeks: Number(en[7])
        };
    }
    return null;
}

async function fetchCalendarInfo(semesterId) {
    const html = await request(`${EAMS_BASE}/base/calendar-info.action`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `version=1&semesterId=${encodeURIComponent(semesterId)}`
    });
    const info = parseCalendarInfo(html);
    if (!info || !Number.isInteger(info.semesterTotalWeeks) || info.semesterTotalWeeks < 1) return null;
    return info;
}

// ===== 校区与作息 =====

/** 按教室名里的「(高邮湖校区)/(瘦西湖校区)」后缀判断校区，判断不出返回 -1 */
function detectCampus(courses) {
    let gyh = 0;
    let sxh = 0;
    courses.forEach(c => {
        if (/高邮湖校区/.test(c.position)) gyh++;
        if (/瘦西湖校区/.test(c.position)) sxh++;
    });
    if (gyh === 0 && sxh === 0) return -1;
    return gyh >= sxh ? 1 : 0;
}

async function chooseCampus(detected) {
    const labels = CAMPUSES.map((c, i) => i === detected
        ? `${c.name}作息（检测结果，共 ${c.slots.length} 节）`
        : `${c.name}作息（共 ${c.slots.length} 节）`);
    const idx = await window.shiguangBridgePromise.showSingleSelection(
        "确认校区作息", JSON.stringify(labels), detected >= 0 ? detected : 0
    );
    if (idx === null || idx === undefined) return null;
    return CAMPUSES[idx] || CAMPUSES[0];
}

/**
 * 按实际用到的节次生成作息：至少覆盖校区作息的节数；
 * 若课表里出现更大节次（系统 unitCount 是两校区共用的最大值），
 * 再按最后一节的时长与 10 分钟课间向后补齐，避免「有课但没有对应时间」。
 */
function buildTimeSlots(campus, maxSectionUsed) {
    const base = campus.slots.map(s => ({ ...s }));
    const count = Math.max(base.length, maxSectionUsed || 0);

    while (base.length < count) {
        const last = base[base.length - 1];
        const [lsH, lsM] = last.startTime.split(":").map(Number);
        const [leH, leM] = last.endTime.split(":").map(Number);
        const duration = leH * 60 + leM - (lsH * 60 + lsM);
        const nextStart = leH * 60 + leM + 10;
        base.push({ number: last.number + 1, startTime: toHHmm(nextStart), endTime: toHHmm(nextStart + duration) });
    }
    return base.slice(0, count);
}

function toHHmm(minutes) {
    const m = ((minutes % 1440) + 1440) % 1440;
    return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/**
 * 崇思楼第 3-5 节时间整体后移 10 分钟，
 * 对地点含「崇思」且节次落在 3-5 的课程改用自定义时间，其余照常按节次。
 */
function applyChongsiOffset(courses, campus, slots) {
    if (campus.key !== "SXH") return courses;

    const slotOf = number => slots.find(s => s.number === number);
    return courses.map(course => {
        if (!/崇思/.test(course.position || "")) return course;
        if (!(course.startSection >= 3 && course.startSection <= 5) &&
            !(course.endSection >= 3 && course.endSection <= 5)) return course;

        const startSlot = slotOf(course.startSection);
        const endSlot = slotOf(course.endSection);
        if (!startSlot || !endSlot) return course;

        const overrideStart = CHONGSI_OVERRIDE[course.startSection];
        const overrideEnd = CHONGSI_OVERRIDE[course.endSection];
        const startTime = overrideStart ? overrideStart.startTime : startSlot.startTime;
        const endTime = overrideEnd ? overrideEnd.endTime : endSlot.endTime;
        if (startTime === startSlot.startTime && endTime === endSlot.endTime) return course;

        return { ...course, isCustomTime: true, customStartTime: startTime, customEndTime: endTime };
    });
}

// ===== 主流程 =====

async function runImportFlow() {
    try {
        if (isOnAuthPage()) {
            await window.shiguangBridgePromise.showAlert(
                "还未登录教务系统",
                "当前停留在统一身份认证页面。\n"
                + "请先输入学号密码完成登录，等页面自动跳回教务系统后，再点「执行导入」。",
                "知道了"
            );
            return;
        }

        const confirmed = await window.shiguangBridgePromise.showAlert(
            "扬州职业技术大学课表导入",
            "导入前请确认已登录教务系统。\n"
            + "脚本会自动读取学期列表和课表，无需手动打开「我的课表」。",
            "开始导入"
        );
        if (!confirmed) {
            window.shiguangBridge.showToast("已取消导入");
            return;
        }

        window.shiguangBridge.showToast("正在连接教务系统...");
        const params = await detectParameters();

        const semester = await getSelectedSemester(params.tagId, params.currentSemesterId);
        if (!semester) {
            window.shiguangBridge.showToast("已取消导入");
            return;
        }

        window.shiguangBridge.showToast("正在同步课表...");
        const parsed = await fetchAndParseCourses(semester.id, params.ids);

        // 「停课」记录（教室名就是停课）表示当周取消，不导入
        const kept = parsed.courses.filter(c => !/停课/.test(c.position || ""));
        const skipped = parsed.courses.length - kept.length;
        if (kept.length === 0) throw new Error("未解析到课程数据");

        const campus = await chooseCampus(detectCampus(kept));
        if (!campus) {
            window.shiguangBridge.showToast("已取消导入");
            return;
        }

        const maxSection = kept.reduce((max, c) => Math.max(max, c.endSection), 0);
        const slots = buildTimeSlots(campus, maxSection);
        const courses = applyChongsiOffset(
            kept.map(c => ({ ...c, position: cleanPosition(c.position) })),
            campus,
            slots
        );

        await window.shiguangBridgePromise.savePresetTimeSlots(JSON.stringify(slots));
        await window.shiguangBridgePromise.saveImportedCourses(JSON.stringify(courses));

        // 学期开始日期/总周数属于锦上添花，失败不影响课表本身
        let configSaved = false;
        try {
            const calendar = await fetchCalendarInfo(semester.id);
            if (calendar) {
                configSaved = await window.shiguangBridgePromise.saveCourseConfig(JSON.stringify({
                    semesterStartDate: calendar.semesterStartDate,
                    semesterTotalWeeks: calendar.semesterTotalWeeks,
                    firstDayOfWeek: 1
                }));
            }
        } catch (e) {
            console.warn(`[YZPC] 学期日期获取失败：${e.message}`);
        }

        window.shiguangBridge.showToast(
            `导入完成：${courses.length} 条课程安排${skipped > 0 ? `（跳过 ${skipped} 条停课记录）` : ""}`
            + (configSaved ? "，已同步开学日期" : "")
        );
        window.shiguangBridge.notifyTaskCompletion();
    } catch (error) {
        console.error(`[YZPC 课表导入异常] ${error.message}`);
        window.shiguangBridge.showToast(`导入失败：${error.message}`);
    }
}

runImportFlow();
