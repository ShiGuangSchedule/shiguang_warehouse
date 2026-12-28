// 广东松山职业技术学院（强智教务系统 jsxsd）课表适配脚本
// 适配仓库：shiguang_warehouse (resources/GDSSPT/gdsspt.js)
// 维护者：mikabuka114514

const XSKB_URL = "https://jwc.gdsspt.edu.cn/jsxsd/xskb/xskb_list.do";
const JXZL_URL = "https://jwc.gdsspt.edu.cn/jsxsd/jxzl/jxzl_query"; // 教学周历（开学日期 + 最大周次）

// 依据 xskb_list.do 表头节次时间拆分（每两节 85 分钟 = 40 分钟 + 5 分钟课间 + 40 分钟）
const PRESET_TIME_SLOTS = [
    { number: 1, startTime: "08:30", endTime: "09:10" },
    { number: 2, startTime: "09:15", endTime: "09:55" },
    { number: 3, startTime: "10:15", endTime: "10:55" },
    { number: 4, startTime: "11:00", endTime: "11:40" },
    { number: 5, startTime: "14:00", endTime: "14:40" },
    { number: 6, startTime: "14:45", endTime: "15:25" },
    { number: 7, startTime: "15:45", endTime: "16:25" },
    { number: 8, startTime: "16:30", endTime: "17:10" },
    { number: 9, startTime: "18:00", endTime: "18:40" },
    { number: 10, startTime: "18:45", endTime: "19:25" },
    { number: 11, startTime: "19:45", endTime: "20:25" },
    { number: 12, startTime: "20:30", endTime: "21:10" }
];

function toast(msg) {
    if (window.shiguangBridge && typeof window.shiguangBridge.showToast === "function") {
        window.shiguangBridge.showToast(msg);
    } else {
        console.log("[Toast]", msg);
    }
}

async function alertMsg(title, content, confirmText = "好的") {
    if (window.shiguangBridgePromise && typeof window.shiguangBridgePromise.showAlert === "function") {
        return await window.shiguangBridgePromise.showAlert(title, content, confirmText);
    }
    console.log("[Alert]", title, content);
    return true;
}

/**
 * 解析周次文本，例如：
 * - "8-18(周)"
 * - "2-4,8-15(周)"
 * - "3(周)"
 * - "1-16(单周)"
 * - "2-16(双周)"
 */
function parseWeeks(weekStr) {
    if (!weekStr) return [];
    const cleaned = weekStr
        .replace(/\[[^\]]*\]/g, "")
        .replace(/\s+/g, "")
        .replace(/（/g, "(")
        .replace(/）/g, ")")
        .replace(/，/g, ",");

    const isOdd = cleaned.includes("单周") || cleaned.includes("(单)");
    const isEven = cleaned.includes("双周") || cleaned.includes("(双)");

    const body = cleaned
        .replace(/\(?(单周|双周|单|双|周)\)?/g, "")
        .replace(/周/g, "");

    const weekSet = new Set();
    const parts = body.split(",").filter(Boolean);

    for (const part of parts) {
        if (part.includes("-")) {
            const [sRaw, eRaw] = part.split("-");
            const start = parseInt(sRaw, 10);
            const end = parseInt(eRaw, 10);
            if (!isNaN(start) && !isNaN(end) && start <= end) {
                for (let w = start; w <= end; w++) {
                    if (isOdd && w % 2 === 0) continue;
                    if (isEven && w % 2 !== 0) continue;
                    weekSet.add(w);
                }
            }
        } else {
            const w = parseInt(part, 10);
            if (!isNaN(w)) {
                weekSet.add(w);
            }
        }
    }

    return Array.from(weekSet).sort((a, b) => a - b);
}

/**
 * 解析节次范围，例如 "[01-02节]" -> { startSection: 1, endSection: 2 }
 */
function parseSections(rawText, fallbackStart, fallbackEnd) {
    const match = (rawText || "").match(/\[(\d{1,2})(?:-(\d{1,2}))?节\]/);
    if (match) {
        const start = parseInt(match[1], 10);
        const end = match[2] ? parseInt(match[2], 10) : start;
        if (!isNaN(start) && !isNaN(end) && start <= end) {
            return { startSection: start, endSection: end };
        }
    }
    return { startSection: fallbackStart, endSection: fallbackEnd };
}

/**
 * 从 HTML 字符串中提取单个课程块的文本（移除二维码弹窗 .item-box）
 */
function parseCourseBlock(blockHtml, day, fallbackStart, fallbackEnd) {
    if (!blockHtml || !blockHtml.replace(/<[^>]+>|&nbsp;|\s/g, "")) {
        return null;
    }

    const parser = new DOMParser();
    const doc = parser.parseFromString(`<div>${blockHtml}</div>`, "text/html");
    const root = doc.body.firstElementChild;
    if (!root) return null;

    // 移除悬停二维码弹窗节点
    root.querySelectorAll(".item-box").forEach((el) => el.remove());

    const fonts = Array.from(root.querySelectorAll("font"));
    if (fonts.length === 0) return null;

    // 课程名称：第一个没有 title 且没有 name 的 <font>
    const nameEl = fonts.find(
        (el) => !el.getAttribute("title") && !el.getAttribute("name")
    );
    const teacherEl = root.querySelector('font[title="教师"]');
    const weekSectionEl = root.querySelector('font[title="周次(节次)"]');
    const roomEl = root.querySelector('font[title="教室"]');
    const buildingEl = root.querySelector('font[title="教学楼"]');

    const normalizeText = (el) => {
        if (!el) return "";
        return el.innerHTML
            .replace(/<br\s*\/?>/gi, "")
            .replace(/<[^>]+>/g, "")
            .replace(/&nbsp;/gi, " ")
            .replace(/\s+/g, " ")
            .trim();
    };

    const name = normalizeText(nameEl);
    if (!name) return null;

    const teacher = normalizeText(teacherEl);
    const weekSectionRaw = normalizeText(weekSectionEl);
    const weeks = parseWeeks(weekSectionRaw);
    if (weeks.length === 0) return null;

    const { startSection, endSection } = parseSections(
        weekSectionRaw,
        fallbackStart,
        fallbackEnd
    );

    const building = normalizeText(buildingEl).replace(/^[【\[]|[】\]]$/g, "").trim();
    const room = normalizeText(roomEl).replace(/[（(][临莲][）)]/g, "").trim();

    let position = "";
    if (building && room) {
        position = room.includes(building) ? room : `${building} ${room}`;
    } else {
        position = room || building;
    }

    return {
        name,
        teacher,
        position,
        day,
        startSection,
        endSection,
        weeks
    };
}

/**
 * 从 xskb_list.do 的 HTML 中解析所有课程
 */
function parseCoursesFromHtml(html) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, "text/html");
    const table = doc.getElementById("timetable");
    if (!table) {
        throw new Error("未找到课表表格（#timetable），请确认已登录教务系统。");
    }

    const courses = [];
    const seenKeys = new Set();
    const rows = Array.from(table.querySelectorAll("tr"));

    for (const row of rows) {
        const th = row.querySelector("th");
        if (!th) continue;

        const thText = (th.textContent || "").replace(/\s+/g, "");
        const sectionMatch = thText.match(/第(\d+)-(\d+)节/);
        if (!sectionMatch) continue;

        const fallbackStart = parseInt(sectionMatch[1], 10);
        const fallbackEnd = parseInt(sectionMatch[2], 10);

        const tds = Array.from(row.querySelectorAll("td"));
        tds.forEach((td, colIndex) => {
            // 优先取详细视图 div.kbcontent（id 形如 xxx-<day>-2）
            const detailDiv =
                Array.from(td.querySelectorAll("div.kbcontent")).find((div) =>
                    /-[1-7]-2$/.test(div.id || "")
                ) ||
                Array.from(td.querySelectorAll("div.kbcontent")).find(
                    (div) => (div.textContent || "").trim().length > 0
                );

            if (!detailDiv) return;

            const dayMatch = (detailDiv.id || "").match(/-([1-7])-2$/);
            const day = dayMatch ? parseInt(dayMatch[1], 10) : colIndex + 1;

            // 同单元格多门课程以 ----- 分隔
            const blocks = detailDiv.innerHTML.split(/-{5,}/);
            for (const block of blocks) {
                const course = parseCourseBlock(block, day, fallbackStart, fallbackEnd);
                if (!course) continue;

                const key = [
                    course.name,
                    course.teacher,
                    course.position,
                    course.day,
                    course.startSection,
                    course.endSection,
                    course.weeks.join(",")
                ].join("|");

                if (!seenKeys.has(key)) {
                    seenKeys.add(key);
                    courses.push(course);
                }
            }
        });
    }

    return courses;
}

/**
 * 提取学期列表与默认节次模式 ID
 */
function parseFormMeta(html) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, "text/html");

    const termSelect = doc.getElementById("xnxq01id");
    const terms = [];
    let selectedIndex = 0;

    if (termSelect) {
        Array.from(termSelect.options).forEach((opt, idx) => {
            const value = (opt.value || "").trim();
            const label = (opt.textContent || value).trim();
            if (!value) return;
            if (opt.selected || opt.hasAttribute("selected")) {
                selectedIndex = terms.length;
            }
            terms.push({ value, label });
        });
    }

    const kbjcmsSelect = doc.getElementById("kbjcmsid");
    const kbjcmsid = kbjcmsSelect && kbjcmsSelect.value ? kbjcmsSelect.value.trim() : "";

    return { terms, selectedIndex, kbjcmsid };
}

async function fetchXskbHtml(termValue, kbjcmsid) {
    if (!termValue) {
        const res = await fetch(XSKB_URL, {
            method: "GET",
            credentials: "include"
        });
        if (!res.ok) {
            throw new Error(`请求课表页面失败（HTTP ${res.status}）`);
        }
        return await res.text();
    }

    const body = new URLSearchParams();
    body.set("xnxq01id", termValue);
    body.set("zc", "");
    if (kbjcmsid) {
        body.set("kbjcmsid", kbjcmsid);
    }

    const res = await fetch(XSKB_URL, {
        method: "POST",
        credentials: "include",
        headers: {
            "Content-Type": "application/x-www-form-urlencoded"
        },
        body: body.toString()
    });
    if (!res.ok) {
        throw new Error(`获取学期 ${termValue} 课表失败（HTTP ${res.status}）`);
    }
    return await res.text();
}

/**
 * 参考仓库 wiki 强智 2020 后适配案例（XJIE_01）：
 * 从教学周历页面（/jsxsd/jxzl/jxzl_query）获取指定学期的开学日期与最大周次
 */
async function fetchSemesterInfo(semesterId) {
    if (!semesterId) return { startDate: null, totalWeeks: null };
    try {
        const res = await fetch(JXZL_URL, {
            method: "POST",
            credentials: "include",
            headers: {
                "Content-Type": "application/x-www-form-urlencoded"
            },
            body: new URLSearchParams({ xnxq01id: semesterId }).toString()
        });
        if (!res.ok) return { startDate: null, totalWeeks: null };

        const html = await res.text();
        const doc = new DOMParser().parseFromString(html, "text/html");
        const timetable = doc.getElementById("kbtable");
        if (!timetable) return { startDate: null, totalWeeks: null };

        const rows = Array.from(timetable.querySelectorAll("tr")).filter((r) =>
            r.querySelector("td")
        );
        if (rows.length === 0) return { startDate: null, totalWeeks: null };

        const firstDateCell = rows[0].querySelector("td[title]");
        const title = (firstDateCell && firstDateCell.getAttribute("title")) || "";
        const match = title.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日?$/);
        const isoMatch = !match ? title.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/) : null;
        let startDate = null;
        if (match) {
            startDate = `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
        } else if (isoMatch) {
            startDate = `${isoMatch[1]}-${isoMatch[2].padStart(2, "0")}-${isoMatch[3].padStart(2, "0")}`;
        }

        let totalWeeks = null;
        for (const row of rows) {
            const firstTd = row.querySelector("td");
            if (!firstTd) continue;
            const n = parseInt(firstTd.textContent.trim(), 10);
            if (!isNaN(n) && n > 0 && (totalWeeks === null || n > totalWeeks)) {
                totalWeeks = n;
            }
        }

        return { startDate, totalWeeks };
    } catch (err) {
        console.warn("[GDSSPT] 获取教学周历失败，跳过开学日期：", err);
        return { startDate: null, totalWeeks: null };
    }
}

async function runImport() {
    try {
        toast("正在读取教务课表信息...");
        let html = await fetchXskbHtml("", "");

        if (!html.includes('id="timetable"') && !html.includes('id="xnxq01id"')) {
            await alertMsg(
                "未检测到登录状态",
                "请先通过统一身份认证登录广东松山职业技术学院教务系统，进入主页后再点击导入。"
            );
            return;
        }

        const { terms, selectedIndex, kbjcmsid } = parseFormMeta(html);
        let selectedTermId =
            terms[selectedIndex] && terms[selectedIndex].value ? terms[selectedIndex].value : "";

        if (terms.length > 0 && window.shiguangBridgePromise && window.shiguangBridgePromise.showSingleSelection) {
            const labels = terms.map((t) => t.label);
            const pickedIndex = await window.shiguangBridgePromise.showSingleSelection(
                "选择要导入的学期",
                JSON.stringify(labels),
                selectedIndex
            );

            if (pickedIndex === null || pickedIndex === undefined || pickedIndex < 0) {
                toast("已取消导入");
                return;
            }

            const chosenTerm = terms[pickedIndex];
            if (chosenTerm) {
                selectedTermId = chosenTerm.value;
                if (pickedIndex !== selectedIndex) {
                    toast(`正在获取 ${chosenTerm.label} 课表...`);
                    html = await fetchXskbHtml(chosenTerm.value, kbjcmsid);
                }
            }
        }

        const courses = parseCoursesFromHtml(html);
        if (courses.length === 0) {
            await alertMsg("未解析到课程", "当前所选学期下没有找到课程数据，请确认课表是否已发布。");
            return;
        }

        const maxWeek = courses.reduce((max, c) => {
            const localMax = c.weeks.length ? Math.max(...c.weeks) : 0;
            return Math.max(max, localMax);
        }, 18);

        const semesterInfo = await fetchSemesterInfo(selectedTermId);
        const totalWeeks = Math.max(semesterInfo.totalWeeks || 0, maxWeek, 18);

        const coursesOk = await window.shiguangBridgePromise.saveImportedCourses(
            JSON.stringify(courses)
        );
        if (!coursesOk) {
            toast("课程保存失败，请重试");
            return;
        }

        await window.shiguangBridgePromise.savePresetTimeSlots(
            JSON.stringify(PRESET_TIME_SLOTS)
        );

        const courseConfig = {
            semesterTotalWeeks: totalWeeks,
            defaultClassDuration: 40,
            defaultBreakDuration: 5,
            firstDayOfWeek: 1
        };
        if (semesterInfo.startDate) {
            courseConfig.semesterStartDate = semesterInfo.startDate;
        }
        await window.shiguangBridgePromise.saveCourseConfig(JSON.stringify(courseConfig));

        toast(
            semesterInfo.startDate
                ? `导入成功，共 ${courses.length} 条课程（开学：${semesterInfo.startDate}）`
                : `导入成功，共导入 ${courses.length} 条课程记录`
        );
        window.shiguangBridge.notifyTaskCompletion();
    } catch (error) {
        console.error("[GDSSPT Import Error]", error);
        await alertMsg("导入失败", error && error.message ? error.message : String(error));
    }
}

runImport();
