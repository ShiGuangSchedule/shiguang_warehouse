/**
 * 广东海洋大学阳江校区教务适配
 * @date 2026-7-30
 * @author Mccurtain (原始 GDOU 适配)
 * @adapted-by Yihe-ng (阳江校区作息与适配)
 * @version 1.4
 *
 * @note 教务系统已关闭外网直连，现行入口为学校提供的零信任地址
 *       （https://wfw.gdou.edu.cn/https://jw.gdou.edu.cn/），校内外均可访问。
 *       接口地址改为运行时推导，
 */

(function () {

/**
 * 逐周合并节次与周次，保留学分及阳江特殊作息边界。
 * @param {Array<Object>} courses 原始解析课程数组
 * @returns {Array<Object>} 合并去重后的课程数组
 */
function mergeAndDistinctCourses(courses) {
    if (!Array.isArray(courses)) return courses;
    const groups = new Map();
    for (const course of courses) {
        // 学分不同的记录分别保留，避免去重时任意选择其中一个值。
        // 原本跨越特殊时间块的长课保留原有时间表达，避免新增自定义时间。
        const crossesSpecialBlock = Boolean(course.position) && !course.position.includes('慎思楼') &&
            course.startSection <= 3 && course.endSection >= 4 &&
            (course.startSection < 3 || course.endSection > 4);
        const key = JSON.stringify([course.name || '', course.teacher || '',
            course.position || '', course.day, course.credit ?? null, crossesSpecialBlock]);
        if (!groups.has(key)) groups.set(key, { course, weeks: new Map(), crossesSpecialBlock });
        const group = groups.get(key);
        for (const week of new Set(course.weeks)) {
            if (!group.weeks.has(week)) group.weeks.set(week, new Set());
            for (let section = course.startSection; section <= course.endSection; section++) {
                group.weeks.get(week).add(section);
            }
        }
    }
    const result = [];
    for (const { course, weeks, crossesSpecialBlock } of groups.values()) {
        const patterns = new Map();
        for (const [week, sectionSet] of weeks) {
            const sections = [...sectionSet].sort((a, b) => a - b);
            // 完整的非慎思楼 3-4 节单独保留，供特殊作息处理使用。
            const preserveSpecialBlock = !crossesSpecialBlock && Boolean(course.position) &&
                !course.position.includes('慎思楼') && sectionSet.has(3) && sectionSet.has(4);
            let start = sections[0];
            for (let i = 0; i < sections.length; i++) {
                const end = sections[i];
                const boundary = preserveSpecialBlock && (end === 2 || end === 4);
                if (i === sections.length - 1 || sections[i + 1] !== end + 1 || boundary) {
                    const signature = JSON.stringify([start, end]);
                    if (!patterns.has(signature)) {
                        patterns.set(signature, { ...course, startSection: start,
                            endSection: end, weeks: [] });
                    }
                    patterns.get(signature).weeks.push(week);
                    start = sections[i + 1];
                }
            }
        }
        for (const item of patterns.values()) {
            item.weeks.sort((a, b) => a - b);
            result.push(item);
        }
    }
    return result;
}

/**
 * 解析周次字符串，处理单双周和周次范围。
 * 兼容格式："1-16周"、"6周"、"第6周"、"1-8周(单)"、"1-10周(双)"、"1-5周,9周"
 */
function parseWeeks(weekStr) {
    if (weekStr == null) return [];
    const normalized = String(weekStr).trim().replace(/^周数\s*[:：]\s*/, '')
        .replace(/（/g, '(').replace(/）/g, ')');
    const weeks = new Set();
    for (const part of normalized.split(/[,，、;；]/)) {
        if (!part.trim()) continue;
        const match = part.trim().match(/^(?:第\s*)?(\d+)(?:\s*[-~～至—–]\s*(?:第\s*)?(\d+))?\s*周?\s*(?:\(\s*([单双])(?:周)?\s*\))?$/);
        // 任一片段无法识别时，不返回看似完整的部分周次。
        if (!match) return [];
        const start = Number(match[1]);
        const end = Number(match[2] || match[1]);
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start) return [];
        for (let week = start; week <= end; week++) {
            if (match[3] === '单' && week % 2 === 0) continue;
            if (match[3] === '双' && week % 2 !== 0) continue;
            weeks.add(week);
        }
    }
    return [...weeks].sort((a, b) => a - b);
}

/**
 * 解析节次字符串，例如 "1-2"、"1-2节" 或单节 "3"。
 * 返回 null 表示接口返回了无法识别的节次格式。
 */
function parseSectionRange(sectionStr) {
    const sectionText = sectionStr == null ? '' : String(sectionStr);
    const sectionMatch = sectionText.match(/^\s*(?:第)?(\d+)\s*(?:-\s*(\d+))?\s*节?\s*$/);

    if (!sectionMatch) {
        return null;
    }

    const startSection = Number(sectionMatch[1]);
    const endSection = Number(sectionMatch[2] || sectionMatch[1]);

    if (!Number.isInteger(startSection) || !Number.isInteger(endSection) ||
        startSection < 1 || endSection < startSection) {
        return null;
    }

    return { startSection, endSection };
}

/**
 * 阳江校区其他场地（非慎思楼）的作息。
 * 只有第 3、4 节在校区作息表中是不同的连续时间块，使用自定义时间表示。
 */
const OTHER_VENUE_SECTION_3_4_TIME = { startTime: "10:10", endTime: "11:40" };

function getOtherVenueCustomTime(position, startSection, endSection) {
    const positionText = position == null ? '' : String(position);
    if (!positionText || positionText.includes("慎思楼")) {
        return null;
    }

    if (startSection !== 3 || endSection !== 4) {
        return null;
    }

    return OTHER_VENUE_SECTION_3_4_TIME;
}

function applyOtherVenueCustomTime(courses) {
    return courses.map(course => {
        const customTime = getOtherVenueCustomTime(
            course.position,
            course.startSection,
            course.endSection
        );
        if (!customTime) return course;

        return {
            ...course,
            isCustomTime: true,
            customStartTime: customTime.startTime,
            customEndTime: customTime.endTime
        };
    });
}

/**
 * 学分允许小数和零；缺失或非法值保持未知，不影响课程导入。
 */
function parseCredit(value) {
    if (typeof value !== "number" && typeof value !== "string") return null;
    if (typeof value === "string" && value.trim() === "") return null;
    const credit = Number(value);
    return Number.isFinite(credit) && credit >= 0 ? credit : null;
}

/**
 * 解析正方 v9 课表查询接口返回的 JSON 数据。
 */
function parseJsonData(jsonData, diagnostics = { unplaced: 0, invalid: 0 }) {
    console.log("JS: parseJsonData 正在解析 JSON 数据...");

    // 正方 v9 个人课表数据放在 kbList 字段中
    if (!jsonData || !Array.isArray(jsonData.kbList)) {
        console.warn("JS: JSON 数据结构错误或缺少 kbList 字段。");
        return [];
    }

    const rawCourseList = jsonData.kbList;
    const initialCourseList = [];

    for (const rawCourse of rawCourseList) {
        if (!rawCourse || typeof rawCourse !== 'object') {
            diagnostics.invalid++;
            continue;
        }
        if (!rawCourse.kcmc || !String(rawCourse.kcmc).trim()) {
            diagnostics.invalid++;
            continue;
        }

        // 无星期或节次的记录单独统计，教师或教室为空时仍保留课程。
        if (rawCourse.xqj == null || String(rawCourse.xqj).trim() === '' ||
            rawCourse.jcs == null || String(rawCourse.jcs).trim() === '') {
            diagnostics.unplaced++;
            continue;
        }
        if (rawCourse.zcd == null) {
            diagnostics.invalid++;
            continue;
        }

        const weeksArray = parseWeeks(rawCourse.zcd);

        // 周次有效性检查
        if (weeksArray.length === 0) {
            diagnostics.invalid++;
            continue;
        }

        const sectionRange = parseSectionRange(rawCourse.jcs);
        if (!sectionRange) {
            diagnostics.invalid++;
            console.warn(`JS: 跳过无法解析节次的课程：${rawCourse.kcmc}`);
            continue;
        }

        const day = Number(rawCourse.xqj); // xqj: 星期几 (周一为1, 周日为7)

        // 数字有效性检查
        if (!Number.isInteger(day) || day < 1 || day > 7) {
            diagnostics.invalid++;
            continue;
        }

        // 正方的 lh 为楼栋名。教室字段仅含房号或为空时补全楼栋。
        const building = String(rawCourse.lh ?? '').trim();
        const room = String(rawCourse.cdmc ?? '').trim();
        const position = building && !room.includes(building) ? (building + " " + room).trim() : room;
        initialCourseList.push({
            name: String(rawCourse.kcmc).trim(),
            teacher: rawCourse.xm == null ? '' : String(rawCourse.xm).trim(),
            position,
            day: day,
            startSection: sectionRange.startSection,
            endSection: sectionRange.endSection,
            weeks: weeksArray,
            credit: parseCredit(rawCourse.xf)
        });
    }

    const mergedCourses = mergeAndDistinctCourses(initialCourseList);
    const finalCourseList = applyOtherVenueCustomTime(mergedCourses);

    finalCourseList.sort((a, b) =>
        a.day - b.day ||
        a.startSection - b.startSection ||
        a.name.localeCompare(b.name)
    );

    console.log(`JS: JSON 数据解析与合并完成，共找到 ${finalCourseList.length} 门课程。`);
    return finalCourseList;
}

/**
 * 从 select 元素解析学年和学期选项。
 * 默认索引优先使用当前 select.value，确保跟随用户在页面上的实际选择。
 */
function parseSelectOptions(selectElement) {
    if (!selectElement || typeof selectElement.querySelectorAll !== "function") {
        return { options: [], defaultIndex: 0 };
    }

    const options = [];
    let defaultIndex = 0;
    Array.from(selectElement.querySelectorAll("option")).forEach(option => {
        const value = String(option.value || "").trim();
        if (!value) return;

        const text = String(option.textContent || "").trim() || value;
        if (option.selected) defaultIndex = options.length;
        options.push({ value, text });
    });

    const currentValue = String(selectElement.value || "").trim();
    const currentIndex = options.findIndex(option => option.value === currentValue);
    if (currentIndex !== -1) defaultIndex = currentIndex;

    return { options, defaultIndex };
}

function parseAcademicOptionsFromDocument(doc) {
    if (!doc || typeof doc.querySelector !== "function") return null;

    const yearData = parseSelectOptions(doc.querySelector("#xnm"));
    const semesterData = parseSelectOptions(doc.querySelector("#xqm"));
    if (yearData.options.length === 0 || semesterData.options.length === 0) return null;

    return {
        yearOptions: yearData.options,
        semesterOptions: semesterData.options,
        defaultYearIndex: yearData.defaultIndex,
        defaultSemesterIndex: semesterData.defaultIndex
    };
}

function isOnTimetablePage() {
    const pathname = typeof window !== "undefined" && window.location
        ? window.location.pathname
        : "";
    return typeof pathname === "string" && pathname.includes("xskbcx_cxXskbcxIndex.html");
}

function getCurrentPageAcademicOptions() {
    if (!isOnTimetablePage() || typeof document === "undefined" || !document.querySelector) {
        return null;
    }

    return parseAcademicOptionsFromDocument(document);
}

/**
 * 推导教务系统接口前缀：
 *   直接访问：pathname 形如 /kbcx/xskbcx_cxXsgrkb.html                    → 前缀为 ""
 *   反代·拼接态：pathname 形如 /https://jw.gdou.edu.cn/kbcx/xskbcx_...html → 前缀为 "/https://jw.gdou.edu.cn"
 *   反代·哈希态：pathname 形如 /http/<hash>/kbcx/xskbcx_...html            → 前缀为 "/http/<hash>"
 * 以 "/kbcx/" 为锚点即可同时覆盖以上三种情况。
 */
function getScheduleBase() {
    const path = (window.location && window.location.pathname) || "";

    const kbIndex = path.indexOf("/kbcx/");
    if (kbIndex >= 0) return path.slice(0, kbIndex);

    // 兜底：停留在教务系统非课表页（例如首页）时，直接识别反代前缀。
    const proxyPrefix = path.match(/^\/(?:https?:\/\/[^/]+|(?:http|https|https-443)\/[^/]+)/i);
    return proxyPrefix ? proxyPrefix[0] : "";
}

/**
 * 拼接教务系统接口地址，自动带上直连/反代前缀。
 * @param {string} modulePath 接口文件名，例如 "xskbcx_cxXsgrkb.html"
 * @param {string} query 可选查询串，例如 "gnmkdm=N2151"
 */
function buildScheduleUrl(modulePath, query) {
    const base = getScheduleBase();
    const queryString = query ? `?${query}` : "";
    return `${window.location.origin}${base}/kbcx/${modulePath}${queryString}`;
}

/**
 * 从正方课表页读取学年和学期选项。
 * 学期码直接使用教务系统返回的 value，例如第一学期为 3、第二学期为 12。
 */
async function fetchAcademicOptions() {
    const currentPageOptions = getCurrentPageAcademicOptions();
    if (currentPageOptions) {
        console.log("JS: 使用当前课表页的学年学期选项。");
        return currentPageOptions;
    }

    const url = buildScheduleUrl("xskbcx_cxXskbcxIndex.html", "gnmkdm=N2151&layout=default");

    try {
        const response = await fetch(url, {
            method: "GET",
            credentials: "include"
        });
        if (!response.ok) return null;

        const htmlText = await response.text();
        const doc = new DOMParser().parseFromString(htmlText, "text/html");
        const optionsData = parseAcademicOptionsFromDocument(doc);
        if (!optionsData) return null;

        const selectedYearIndex = optionsData.defaultYearIndex;
        const start = Math.max(0, selectedYearIndex - 2);
        const end = Math.min(optionsData.yearOptions.length, selectedYearIndex + 3);

        return {
            ...optionsData,
            yearOptions: optionsData.yearOptions.slice(start, end),
            defaultYearIndex: selectedYearIndex - start
        };
    } catch (error) {
        console.warn("JS: 读取学年学期选项失败:", error);
        return null;
    }
}

/**
 * 使用教务系统返回的选项让用户选择学年和学期。
 * 学年和学期码直接使用 option 的 value，避免本地手动映射。
 */
async function selectAcademicYearAndSemester() {
    const optionsData = await fetchAcademicOptions();
    if (!optionsData) {
        window.shiguangBridge.showToast("从教务系统读取学年学期失败，请确保登录状态。");
        return null;
    }

    const { yearOptions, semesterOptions, defaultYearIndex, defaultSemesterIndex } = optionsData;
    const yearTexts = yearOptions.map(option => option.text);
    const yearIndex = await window.shiguangBridgePromise.showSingleSelection(
        "选择学年",
        JSON.stringify(yearTexts),
        defaultYearIndex
    );
    if (yearIndex === null || yearIndex === -1 || !yearOptions[yearIndex]) return null;
    const selectedYearCode = yearOptions[yearIndex].value;

    const semesterTexts = semesterOptions.map(option => option.text);
    const semesterIndex = await window.shiguangBridgePromise.showSingleSelection(
        "选择学期",
        JSON.stringify(semesterTexts),
        defaultSemesterIndex
    );
    if (semesterIndex === null || semesterIndex === -1 || !semesterOptions[semesterIndex]) return null;
    const selectedSemesterCode = semesterOptions[semesterIndex].value;

    return {
        academicYear: selectedYearCode,
        semesterCode: selectedSemesterCode
    };
}

/**
 * 将正方返回的日期字段规范为 yyyy-MM-dd。
 */
function normalizeStartDate(value) {
    const match = String(value || "").match(/(\d{4})[-\/.年](\d{1,2})[-\/.月](\d{1,2})/);
    if (!match) return null;

    return `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
}

/**
 * 从正方校历响应中查找第一周日期。
 * 兼容顶层数组、data/list/rows 等包装对象，以及 zrq/zcrq/rq/ksrq 字段。
 */
function findSemesterStartDate(value) {
    if (value == null) return null;

    if (typeof value !== "object") {
        return normalizeStartDate(value);
    }

    if (Array.isArray(value)) {
        const firstWeek = value.find(item =>
            item && typeof item === "object" &&
            (String(item.zs) === "1" || String(item.zsmc) === "1")
        ) || value[0];
        const firstWeekDate = findSemesterStartDate(firstWeek);
        if (firstWeekDate) return firstWeekDate;

        for (const item of value) {
            const date = findSemesterStartDate(item);
            if (date) return date;
        }
        return null;
    }

    for (const field of ["zrq", "zcrq", "rq", "ksrq"]) {
        const date = normalizeStartDate(value[field]);
        if (date) return date;
    }

    for (const item of Object.values(value)) {
        const date = findSemesterStartDate(item);
        if (date) return date;
    }

    return null;
}

/**
 * 获取所选学期的第一周开学日期。
 * 日期接口失败时返回 null，不阻断课表导入。
 */
async function fetchSemesterStartDate(academicYear, semesterCode) {
    const url = buildScheduleUrl("xskbcxZccx_cxZcByXnxq.html", "gnmkdm=N2154");
    const requestBody = `xnm=${encodeURIComponent(academicYear)}&xqm=${encodeURIComponent(semesterCode)}`;

    try {
        const response = await fetch(url, {
            method: "POST",
            headers: {
                "accept": "application/json, text/javascript, */*; q=0.01",
                "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
                "x-requested-with": "XMLHttpRequest"
            },
            body: requestBody,
            credentials: "include"
        });

        if (!response.ok) {
            console.warn(`JS: 开学日期接口请求失败：HTTP ${response.status}`);
            return null;
        }

        const responseText = await response.text();
        let json;
        try {
            json = JSON.parse(responseText);
        } catch (error) {
            console.warn("JS: 开学日期接口未返回 JSON，可能登录已过期。", error);
            return null;
        }

        const startDate = findSemesterStartDate(json);
        if (!startDate) console.warn("JS: 校历响应中未找到第 1 周开学日期。");
        return startDate;
    } catch (error) {
        console.warn("JS: 获取学期开学日期失败:", error);
    }

    return null;
}

/**
 * 请求正方 v9 课表接口并解析课程数据。
 */
async function fetchAndParseCourses(academicYear, semesterCode) {
    const requestBody = `xnm=${encodeURIComponent(academicYear)}&xqm=${encodeURIComponent(semesterCode)}&kzlx=ck&xsdm=&kclbdm=`;

    // 广东海洋大学正方教务 v9 个人课表查询接口
    const targetUrl = buildScheduleUrl("xskbcx_cxXsgrkb.html", "gnmkdm=N2151");

    try {
        // 课表和校历互不依赖，并行请求以减少导入等待时间。
        const [courseResponse, semesterStartDate] = await Promise.all([
            fetch(targetUrl, {
                method: "POST",
                headers: {
                    "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8"
                },
                body: requestBody,
                credentials: "include"
            }),
            fetchSemesterStartDate(academicYear, semesterCode)
        ]);

        if (!courseResponse.ok) {
            window.shiguangBridge.showToast(`课表请求失败：HTTP ${courseResponse.status}`);
            console.error(`JS: 接口返回非 200 状态码：${courseResponse.status}`);
            return null;
        }

        const jsonText = await courseResponse.text();
        const jsonData = JSON.parse(jsonText);

        if (!jsonData || !Array.isArray(jsonData.kbList) || jsonData.kbList.length === 0) {
            window.shiguangBridge.showToast("未查询到课表数据，请检查学年/学期是否选择正确，或确认已登录教务系统。");
            return null;
        }

        const diagnostics = { unplaced: 0, invalid: 0 };
        const parsedCourses = parseJsonData(jsonData, diagnostics);
        if (diagnostics.unplaced || diagnostics.invalid) {
            const confirmed = await window.shiguangBridgePromise.showAlert(
                '课表解析提示',
                `未排星期或节次的记录：${diagnostics.unplaced} 条。\n无法识别的排课记录：${diagnostics.invalid} 条。\n请核对导入结果，必要时手动补录。`,
                '继续'
            );
            if (!confirmed) return null;
        }
        if (parsedCourses.length === 0) {
            window.shiguangBridge.showToast("课表数据为空或解析失败，请确认所选学年学期。");
            return null;
        }

        return {
            courses: parsedCourses,
            diagnostics,
            // CourseConfigJsonModel（wiki 1.3）：所有字段可选，未提供则用默认值。
            // GDOU 各节课间隔不统一，因此用 TimeSlot 节次表达时间。
            config: {
                semesterStartDate,
                semesterTotalWeeks: 20
            }
        };
    } catch (e) {
        console.error("JS: 获取课表失败:", e);
        window.shiguangBridge.showToast("获取课表失败：请确认已登录教务系统，或打开个人课表页后重试。");
        return null;
    }
}

async function saveCourses(parsedCourses) {
    window.shiguangBridge.showToast(`正在保存 ${parsedCourses.length} 条记录...`);
    console.log(`JS: 尝试保存 ${parsedCourses.length} 条记录...`);
    try {
        await window.shiguangBridgePromise.saveImportedCourses(JSON.stringify(parsedCourses, null, 2));
        console.log("JS: 课程保存成功！");
        return true;
    } catch (error) {
        window.shiguangBridge.showToast(`课程保存失败: ${error.message}`);
        console.error('JS: Save Courses Error:', error);
        return false;
    }
}

// 阳江校区慎思楼上课时间（根据用户提供的校区作息表）
const TimeSlots = [
    { number: 1, startTime: "08:10", endTime: "08:55" },
    { number: 2, startTime: "09:05", endTime: "09:50" },
    { number: 3, startTime: "10:20", endTime: "11:05" },
    { number: 4, startTime: "11:15", endTime: "12:00" },
    { number: 5, startTime: "14:30", endTime: "15:15" },
    { number: 6, startTime: "15:20", endTime: "16:05" },
    { number: 7, startTime: "16:20", endTime: "17:05" },
    { number: 8, startTime: "17:10", endTime: "17:55" },
    { number: 9, startTime: "19:30", endTime: "20:15" },
    { number: 10, startTime: "20:25", endTime: "21:10" }
];

async function importPresetTimeSlots(timeSlots) {
    console.log(`JS: 准备导入 ${timeSlots.length} 个预设时间段。`);
    if (timeSlots.length > 0) {
        window.shiguangBridge.showToast(`正在导入 ${timeSlots.length} 个预设时间段...`);
        try {
            await window.shiguangBridgePromise.savePresetTimeSlots(JSON.stringify(timeSlots));
            window.shiguangBridge.showToast("预设时间段导入成功！");
            return true;
        } catch (error) {
            window.shiguangBridge.showToast("课程已保存，作息导入失败，请手动设置：" + error.message);
            console.error('JS: Save Time Slots Error:', error);
        }
    } else {
        window.shiguangBridge.showToast("警告：时间段为空，未导入时间段信息。");
        console.warn("JS: 警告：传入时间段为空，未导入时间段信息。");
    }
}

// 考试导入沿用主校区 gdou.js（#994），使用阳江通道的代理路径。
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/**
 * 解析考试起止时间（如 "09:00-11:00"、"2027-01-12(09:00-11:00)"、"9:00:00~11:00:00"）
 * 成功返回 { startTime, endTime }（HH:mm），失败返回 null
 */
function parseExamTimeRange(...candidates) {
    for (const raw of candidates) {
        const text = String(raw || "").trim();
        if (!text) continue;
        const match = text.match(/(\d{1,2}):(\d{2})(?::\d{2})?\s*[-~～–—至]\s*(\d{1,2}):(\d{2})(?::\d{2})?/);
        if (!match) continue;

        const startTime = `${match[1].padStart(2, "0")}:${match[2]}`;
        const endTime = `${match[3].padStart(2, "0")}:${match[4]}`;
        if (!TIME_PATTERN.test(startTime) || !TIME_PATTERN.test(endTime)) continue;
        if (startTime >= endTime) continue;

        return { startTime, endTime };
    }
    return null;
}

/**
 * 基于开学日期计算考试所在周次和星期（使用 UTC 计算，避免时区偏差）
 * 若开学日期不是周一，以第 1 周所在周一为基准对齐周次与星期
 */
function resolveExamWeekAndDay(examDateStr, semesterStartDate) {
    const parseUtc = str => {
        const m = String(str || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) return null;
        const ms = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        return new Date(ms).toISOString().slice(0, 10) === str ? ms : null;
    };

    const examMs = parseUtc(examDateStr);
    const startMs = parseUtc(semesterStartDate);
    if (examMs === null || startMs === null) return null;

    const DAY_MS = 86400000;
    const startDow = new Date(startMs).getUTCDay() || 7; // 1=周一 ... 7=周日
    const week1MondayMs = startMs - (startDow - 1) * DAY_MS;
    const diffDays = Math.floor((examMs - week1MondayMs) / DAY_MS);
    if (diffDays < 0) return null;

    return {
        week: Math.floor(diffDays / 7) + 1,
        day: (diffDays % 7) + 1
    };
}

/**
 * 将正方考试查询接口返回的行转换为课表课程对象（名称格式：[考试]考试科目）
 */
function parseExamItemsToCourses(items, semesterStartDate) {
    if (!Array.isArray(items) || items.length === 0 || !semesterStartDate) return [];

    const seen = new Set();
    const exams = [];

    for (const raw of items) {
        if (!raw || typeof raw !== "object") continue;

        const rawSubject = raw.kcmc == null ? "" : String(raw.kcmc).trim();
        const fallbackTitle = raw.ksmc == null ? "" : String(raw.ksmc).trim();
        const subject = rawSubject || fallbackTitle;
        if (!subject) continue;

        const examDate = normalizeStartDate(raw.ksrq) || normalizeStartDate(raw.kssj) || normalizeStartDate(raw.ksqssj);
        const timeRange = parseExamTimeRange(raw.kssj, raw.ksqssj, raw.ksrq);
        if (!examDate || !timeRange) continue;

        const weekDay = resolveExamWeekAndDay(examDate, semesterStartDate);
        if (!weekDay) continue;

        const room = String(raw.cdmc || raw.cdxqmc || "").trim();
        const seat = String(raw.zwh || raw.zwxh || "").trim();
        const position = seat ? `${room} ${seat}号座`.trim() : room;
        const examLabel = String(raw.ksmc || raw.ksxz || "").trim();
        const teacher = examLabel && examLabel !== subject ? examLabel : "";

        const course = {
            name: `[考试]${subject}`,
            teacher,
            position,
            day: weekDay.day,
            weeks: [weekDay.week],
            isCustomTime: true,
            customStartTime: timeRange.startTime,
            customEndTime: timeRange.endTime
        };

        const dedupeKey = `${course.name}|${course.position}|${course.day}|${weekDay.week}|${course.customStartTime}|${course.customEndTime}`;
        if (seen.has(dedupeKey)) continue;
        seen.add(dedupeKey);

        exams.push(course);
    }

    return exams;
}

/**
 * 查询本学期考试安排
 * 失败返回 null（不阻断主课表导入）；无考试返回 []
 */
async function fetchExamsAsCourses(academicYear, semesterCode, semesterStartDate) {
    if (!semesterStartDate) return [];

    const url = `${window.location.origin}${getScheduleBase()}/kwgl/kscx_cxXsksxxIndex.html?doType=query&gnmkdm=N358105`;
    const pageSize = 100;
    const maxPages = 5;
    const allItems = [];
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);

    try {
        for (let page = 1; page <= maxPages; page++) {
            const body = [
                `xnm=${encodeURIComponent(academicYear)}`,
                `xqm=${encodeURIComponent(semesterCode)}`,
                "ksmcdmb_id=",
                "kch=",
                "kc=",
                "ksrq=",
                "kkbm_id=",
                `queryModel.showCount=${pageSize}`,
                `queryModel.currentPage=${page}`,
                "queryModel.sortName=",
                "queryModel.sortOrder=asc"
            ].join("&");

            const response = await fetch(url, {
                signal: controller.signal,
                method: "POST",
                headers: {
                    "accept": "application/json, text/javascript, */*; q=0.01",
                    "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
                    "x-requested-with": "XMLHttpRequest"
                },
                body,
                credentials: "include"
            });

            if (!response.ok) return null;

            const rawText = await response.text();
            let jsonData;
            try {
                jsonData = JSON.parse(rawText);
            } catch (parseError) {
                return null;
            }

            if (!jsonData || !Array.isArray(jsonData.items)) return null;

            allItems.push(...jsonData.items);

            const totalRaw = jsonData.totalCount != null ? jsonData.totalCount : jsonData.totalResult;
            const total = /^\d+$/.test(String(totalRaw == null ? "" : totalRaw).trim())
                ? Number(String(totalRaw).trim())
                : 0;

            if (total ? allItems.length >= total : jsonData.items.length < pageSize) break;
            if (!jsonData.items.length || page === maxPages) return null;
        }

        const exams = parseExamItemsToCourses(allItems, semesterStartDate);
        if (exams.length < allItems.length) {
            window.shiguangBridge.showToast("部分考试记录重复或信息不完整，请核对考试安排。");
        }
        return exams;
    } catch (e) {
        return null;
    } finally {
        clearTimeout(timeout);
    }
}

// ==================== 交互 ====================

/**
 * 询问是否将本学期考试安排一并导入为课程（名称：[考试]考试科目）
 */
async function promptIncludeExams() {
    return await window.shiguangBridgePromise.showAlert(
        "导入考试安排",
        "是否同时导入本学期的考试安排？\n考试将以“[考试]考试科目”的形式显示在对应日期。",
        "导入考试"
    );
}

async function runImportFlow() {
    if (!["wfw.gdou.edu.cn", "jw.gdou.edu.cn"].includes(window.location.hostname)) {
        window.shiguangBridge.showToast("请先完成登录，返回海大教务系统后再导入。");
        return;
    }
    const selection = await selectAcademicYearAndSemester();
    if (!selection) return;
    const { academicYear, semesterCode } = selection;
    console.log(`JS: 已确定学年学期：${academicYear}，学期码：${semesterCode}`);

    const result = await fetchAndParseCourses(academicYear, semesterCode);
    if (result === null) {
        console.log("JS: 课程获取或解析失败，流程终止。");
        return;
    }
    const { courses, config, diagnostics } = result;

    let exams = [];
    if (!config.semesterStartDate) {
        window.shiguangBridge.showToast("未获取到开学日期，已跳过考试导入。");
    } else if (await promptIncludeExams()) {
        const result = await fetchExamsAsCourses(academicYear, semesterCode, config.semesterStartDate);
        if (result === null) {
            window.shiguangBridge.showToast("考试查询失败，继续导入课表。");
        } else {
            exams = result;
            if (!exams.length) window.shiguangBridge.showToast("未读取到可导入的考试。");
        }
    }
    const records = courses.concat(exams);
    for (const record of records) {
        for (const week of record.weeks) config.semesterTotalWeeks = Math.max(config.semesterTotalWeeks, week);
    }
    const saveResult = await saveCourses(records);
    if (!saveResult) {
        console.log("JS: 课程保存失败，流程终止。");
        return;
    }

    try {
        await window.shiguangBridgePromise.saveCourseConfig(JSON.stringify(config));
        const configMessage = config.semesterStartDate
            ? `课表配置更新成功！总周数：${config.semesterTotalWeeks}周，开学日期：${config.semesterStartDate}。`
            : `课表配置更新成功！总周数：${config.semesterTotalWeeks}周，未获取到开学日期，已继续导入。`;
        window.shiguangBridge.showToast(configMessage);
    } catch (error) {
        window.shiguangBridge.showToast(`课表配置保存失败: ${error.message}`);
        console.error('JS: Save Config Error:', error);
        return;
    }

    if (!await importPresetTimeSlots(TimeSlots)) return;

    const skipped = diagnostics.unplaced + diagnostics.invalid;
    window.shiguangBridge.showToast(`课程导入完成，共 ${courses.length} 个课程时段。` +
        (exams.length ? `另导入 ${exams.length} 场考试。` : "") +
        (skipped ? `有 ${skipped} 条记录未导入，请核对。` : ''));
    console.log("JS: 整个导入流程执行完毕并成功。");
    window.shiguangBridge.notifyTaskCompletion();
}

// 脚本执行入口
runImportFlow();
})();

