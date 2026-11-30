// 伊犁师范大学(jwgl.ylnu.edu.cn) 强智教务 拾光课程表适配脚本
// 登录教务系统后直接点击导入即可，无需先进入课表页面
// 作息时间为硬编码，学校调整作息后请提交 PR 更新 saveAppTimeSlots 中的数据

const BASE_URL = "https://jwgl.ylnu.edu.cn";
const URL_SEMESTER = `${BASE_URL}/jsxsd/jxzl/jxzl_query`;   // 教学周历（学期列表 + 开学日期 + 周数）
const URL_COURSE   = `${BASE_URL}/jsxsd/xskb/xskb_list.do`; // 学期理论课表

/**
 * 解析周次，形如 "1-18(周)" 或 "2,4,6,8(周)"，二者可混合
 * 本校周次为显式列举或连续区间，无单双周标记
 * @param {string} weekStr 周次(节次) 文本，如 "1,3,5(周)[03-04节]"
 * @returns {number[]} 升序周次数组
 */
function parseWeeks(weekStr) {
    const m = String(weekStr || "").match(/^([\d,\-]+)\(周\)/);
    if (!m) return [];
    const weeks = [];
    m[1].split(",").forEach(seg => {
        const range = seg.split("-").map(Number);
        for (let n = range[0]; n <= range[range.length - 1]; n++) {
            if (n > 0) weeks.push(n);
        }
    });
    return [...new Set(weeks)].sort((a, b) => a - b);
}

/**
 * 从 "1,3,5(周)[03-04节]" 中取出小节范围
 * @param {string} weekStr 周次(节次) 文本
 * @returns {[number, number]|null}
 */
function parseSections(weekStr) {
    const m = String(weekStr || "").match(/\[(\d{1,2})-(\d{1,2})节\]/);
    return m ? [+m[1], +m[2]] : null;
}

/**
 * 解析课表页为课程数组
 *
 * 课表页结构：表头「周/节次 + 星期一~星期日」，
 * 数据行首格为「第一大节」~「第五大节」，其后 7 个 td 依次为周一至周日。
 * 每个 td 内有多个 div.kbcontent，只有一个带 [title="教师"]，即完整课程块，
 * 其余为缩略副本或空块。完整块内若有多位老师接力上课，以长横线分隔多段，
 * 每段各带教师与周次。课程名位于不带 title 的 <font>，其余字段各带 title。
 *
 * @param {Document} doc 课表页文档
 * @returns {Array<Object>}
 */
function parseTimetable(doc) {
    const table = doc.getElementById("timetable");
    if (!table) return [];

    const raw = [];
    for (const row of table.querySelectorAll("tr")) {
        const label = (row.querySelector("th")?.textContent || "").replace(/\s/g, "");
        const big = label.match(/^第([一二三四五六七八九十]+)大节$/);
        if (!big) continue;

        const bigIndex = "一二三四五六七八九十".indexOf(big[1]) + 1;
        const cells = row.querySelectorAll("td");

        for (let di = 0; di < 7; di++) {
            const cell = cells[di];
            if (!cell) continue;

            // 带教师节点的块即完整块，天然排除缩略副本与空块
            const block = [...cell.querySelectorAll("div.kbcontent")]
                .find(b => b.querySelector('[title="教师"]'));
            if (!block) continue;

            // 多位老师接力上课时，块内以长横线分隔多段，每段各带教师与周次
            for (const part of block.innerHTML.split(/-{5,}/)) {
                const seg = doc.createElement("div");
                seg.innerHTML = part;
                if (!seg.querySelector('[title="教师"]')) continue;

                const weekText = seg.querySelector('[title="周次(节次)"]')?.textContent.trim() || "";
                // 节次取段内 [NN-NN节]，缺失时按大节推算（每大节含 2 小节）
                const section = parseSections(weekText) || [2 * bigIndex - 1, 2 * bigIndex];
                const name = [...seg.children].find(c => c.tagName === "FONT" && !c.title)?.textContent.trim();
                if (!name) continue;

                raw.push({
                    name,
                    teacher: seg.querySelector('[title="教师"]').textContent.trim(),
                    position: seg.querySelector('[title="教室"]')?.textContent.trim() || "",
                    day: di + 1,
                    startSection: section[0],
                    endSection: section[1],
                    weeks: parseWeeks(weekText)
                });
            }
        }
    }

    return mergeAndDistinctCourses(raw);
}

/**
 * 节次与周次合并去重函数（来自仓库参考案例）
 * @param {Array<Object>} courses 原始解析课程数组
 * @returns {Array<Object>} 合并去重后的课程数组
 */
function mergeAndDistinctCourses(courses) {
    if (courses.length <= 1) return courses;

    const list = courses.map(c => ({ ...c, weeks: [...c.weeks].sort((a, b) => a - b) }));

    // 阶段 1：合并连续节次与完全重复记录
    list.sort((a, b) =>
        a.name.localeCompare(b.name) || a.teacher.localeCompare(b.teacher) ||
        a.position.localeCompare(b.position) || a.day - b.day ||
        a.weeks.join(",").localeCompare(b.weeks.join(",")) || a.startSection - b.startSection);

    const step1 = [];
    let cur = list[0];
    for (let i = 1; i < list.length; i++) {
        const next = list[i];
        const same = cur.name === next.name && cur.teacher === next.teacher &&
            cur.position === next.position && cur.day === next.day &&
            cur.weeks.join(",") === next.weeks.join(",");
        if (same && cur.endSection + 1 === next.startSection) {
            cur.endSection = next.endSection;
        } else if (same && cur.startSection === next.startSection && cur.endSection === next.endSection) {
            continue;
        } else {
            step1.push(cur);
            cur = next;
        }
    }
    step1.push(cur);

    // 阶段 2：合并同节次的周次
    step1.sort((a, b) =>
        a.name.localeCompare(b.name) || a.teacher.localeCompare(b.teacher) ||
        a.position.localeCompare(b.position) || a.day - b.day ||
        a.startSection - b.startSection || a.endSection - b.endSection);

    const step2 = [];
    cur = step1[0];
    for (let i = 1; i < step1.length; i++) {
        const next = step1[i];
        const sameSlot = cur.name === next.name && cur.teacher === next.teacher &&
            cur.position === next.position && cur.day === next.day &&
            cur.startSection === next.startSection && cur.endSection === next.endSection;
        if (sameSlot) {
            cur.weeks = [...new Set([...cur.weeks, ...next.weeks])].sort((a, b) => a - b);
        } else {
            step2.push(cur);
            cur = next;
        }
    }
    step2.push(cur);

    return step2;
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
    body
});

// 业务逻辑

/**
 * 获取学期列表，以当前选中项为原点上下各取 3 个
 * @returns {Promise<{list: Array<{value:string,label:string}>, defaultIndex:number}>}
 */
async function fetchSemesterList() {
    const doc = new DOMParser().parseFromString(
        await request(URL_SEMESTER, { method: "GET" }), "text/html");
    const select = doc.getElementById("xnxq01id");
    if (!select) return { list: [], defaultIndex: -1 };

    const all = [...select.querySelectorAll("option")]
        .filter(opt => opt.value.trim())
        .map(opt => ({
            value: opt.value.trim(),
            label: opt.textContent.trim(),
            selected: opt.hasAttribute("selected")
        }));
    if (all.length === 0) return { list: [], defaultIndex: -1 };

    let selected = all.findIndex(o => o.selected);
    if (selected === -1) selected = 0;

    const start = Math.max(0, selected - 3);
    return { list: all.slice(start, selected + 4), defaultIndex: selected - start };
}

/**
 * 获取指定学期的开学日期 + 周数
 *
 * 周历表格：表头 1 行 + 每周 1 行 + 末尾「周历编制」页脚 1 行。
 * 第 1 周（第 2 行）首个带 title 的日期即开学日期；周数 = 总行数 - 2。
 * 表头行可能残留其它学期的日期，故不从表头取。
 *
 * @param {string} semesterId 形如 "2026-2027-1"
 * @returns {Promise<{startDate:string|null, totalWeeks:number|null}>}
 */
async function fetchSemesterInfo(semesterId) {
    const doc = new DOMParser().parseFromString(
        await request(URL_SEMESTER, formOptions(`xnxq01id=${encodeURIComponent(semesterId)}`)),
        "text/html");
    const table = doc.getElementById("kbtable");
    const rows = table ? [...table.querySelectorAll("tr")] : [];
    if (rows.length < 3) return { startDate: null, totalWeeks: null };

    const title = rows[1].querySelector("[title]")?.getAttribute("title") || "";
    const m = title.match(/^(\d{4})年(\d{1,2})月(\d{1,2})/);
    const startDate = m
        ? `${m[1]}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`
        : null;

    return { startDate, totalWeeks: rows.length - 2 };
}

/**
 * 获取并解析指定学期的课程
 * @param {string} semesterId 形如 "2026-2027-1"
 * @returns {Promise<Array<Object>>}
 */
async function fetchCourses(semesterId) {
    const doc = new DOMParser().parseFromString(
        await request(URL_COURSE, formOptions(`jx0404id=&cj0701id=&zc=&demo=&xnxq01id=${encodeURIComponent(semesterId)}`)),
        "text/html");
    return parseTimetable(doc);
}

// 配置保存

async function saveAppConfig(semesterStartDate, totalWeeks) {
    const config = { firstDayOfWeek: 1 };
    if (semesterStartDate) config.semesterStartDate = semesterStartDate;
    if (totalWeeks > 0) config.semesterTotalWeeks = totalWeeks;
    return await window.shiguangBridgePromise.saveCourseConfig(JSON.stringify(config));
}

/**
 * 作息时间（硬编码，第 1~10 节）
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
        if (semesters.length === 0) {
            window.shiguangBridge.showToast("未获取到学期列表，请检查登录状态。");
            return;
        }

        // 3. 用户选择学期
        const selectedIndex = await window.shiguangBridgePromise.showSingleSelection(
            "选择学期", JSON.stringify(semesters.map(s => s.label)), defaultIndex
        );
        if (selectedIndex === null) return;
        const semesterId = semesters[selectedIndex].value;

        // 4. 获取开学日期 + 周数
        window.shiguangBridge.showToast("正在获取学期信息...");
        const { startDate, totalWeeks } = await fetchSemesterInfo(semesterId);

        // 5. 获取课程
        window.shiguangBridge.showToast("正在请求课程数据...");
        const courses = await fetchCourses(semesterId);
        if (courses.length === 0) {
            window.shiguangBridge.showToast("未发现课程，请检查学期选择或登录状态。");
            return;
        }

        // 6. 保存配置 / 作息 / 课程
        await saveAppConfig(startDate, totalWeeks);
        await saveAppTimeSlots();
        await window.shiguangBridgePromise.saveImportedCourses(JSON.stringify(courses));

        // 7. 完成
        window.shiguangBridge.showToast(`成功导入 ${courses.length} 条课程`);
        window.shiguangBridge.notifyTaskCompletion();
    } catch (error) {
        window.shiguangBridge.showToast("异常: " + (error && error.message ? error.message : error));
    }
}

// 启动
if (window.shiguangBridgePromise && window.shiguangBridge) {
    runImportFlow();
}
