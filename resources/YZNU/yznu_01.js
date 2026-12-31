// 长江师范学院 · 强智学期理论课表 · RunRunxka
async function runImportFlow() {
    const bridge = window.shiguangBridgePromise;
    class ImportError extends Error {}
    const invalid = "课表数据缺失或无效，未导入。";
    const slots = [
        { number: 1, startTime: "08:20", endTime: "09:05" },
        { number: 2, startTime: "09:15", endTime: "10:00" },
        { number: 3, startTime: "10:20", endTime: "11:05" },
        { number: 4, startTime: "11:15", endTime: "12:00" },
        { number: 5, startTime: "14:20", endTime: "15:05" },
        { number: 6, startTime: "15:15", endTime: "16:00" },
        { number: 7, startTime: "16:10", endTime: "16:55" },
        { number: 8, startTime: "17:15", endTime: "18:00" },
        { number: 9, startTime: "19:00", endTime: "19:45" },
        { number: 10, startTime: "19:55", endTime: "20:40" }
    ];
    const invalidTime = `无法确认周次或小节，未导入。请检查每条课是否明确标注第 1–${slots.length} 小节，不支持大节或其他节次。`;

    function parseTime(text, maxWeek) {
        const match = /^([\d,-]+)\(([单双]?)周\)\[([\d,-]+)节\]$/.exec(text);
        if (!match) throw new ImportError(invalidTime);
        function range(part, limit) {
            if (!/^\d{1,2}(?:-\d{1,2})?$/.test(part)) throw new ImportError(invalidTime);
            const [first, last = first] = part.split("-").map(Number);
            if (!first || first > last || last > limit) throw new ImportError(invalidTime);
            return [first, last];
        }
        const weeks = new Set();
        const parity = match[2];
        for (const part of match[1].split(",")) {
            const [first, last] = range(part, maxWeek);
            const skipFirst = parity && first % 2 !== (parity === "单" ? 1 : 0);
            const start = skipFirst ? first + 1 : first;
            if (start > last) throw new ImportError(invalid);
            for (let w = start; w <= last; w += parity ? 2 : 1) weeks.add(w);
        }
        // 只读周次后明确列出的小节。逗号分隔的节次之间可能有空课。
        return match[3].split(",").map(part => {
            const [startSection, endSection] = range(part, slots.length);
            return { startSection, endSection, weeks: [...weeks] };
        });
    }

    function parseBlock(block, day, maxWeek) {
        // 同一格可有多门课。按分隔线切开，避免跨课拼接教师、地点或周次。
        const parts = [];
        const nameParts = [], fields = new Map();
        function finishCourse() {
            const name = nameParts.join(" ");
            if (!name || fields.size !== 3) throw new ImportError(invalid);
            const teacher = fields.get("老师"), position = fields.get("教室");
            for (const period of parseTime(fields.get("周次(节次)"), maxWeek))
                parts.push({ name, teacher, position, day, ...period });
            nameParts.length = 0;
            fields.clear();
        }
        for (const node of block.childNodes) {
            const value = node.textContent.trim();
            if (node.nodeName === "BR" || node.nodeType === 8) continue;
            if (node.nodeType === 3 && /^-{21}$/.test(value)) finishCourse();
            else if (node.nodeName === "FONT") {
                if (!["老师", "周次(节次)", "教室"].includes(node.title) || fields.has(node.title))
                    throw new ImportError(invalid);
                fields.set(node.title, value);
            } else if (node.nodeType === 3 || (node instanceof HTMLSpanElement &&
                !node.attributes.length && !node.querySelector("[title], :not(font)"))) {
                // 保留分段课名和 O、P 调课标记。
                if (value) nameParts.push(value);
            } else throw new ImportError(invalid);
        }
        finishCourse();
        return parts;
    }

    function mergeCourses(courses) {
        const groups = new Map();
        for (const { weeks, startSection, endSection, ...info } of courses) {
            const key = JSON.stringify(info);
            if (!groups.has(key)) groups.set(key, { info, byWeek: new Map() });
            const { byWeek } = groups.get(key);
            for (const week of weeks) {
                if (!byWeek.has(week)) byWeek.set(week, []);
                byWeek.get(week).push({ startSection, endSection });
            }
        }

        const result = [];
        for (const { info, byWeek } of groups.values()) {
            const periods = new Map();
            for (const week of [...byWeek.keys()].sort((a, b) => a - b)) {
                // 只合并本周相交的小节，保留彼此相邻的独立排课。
                const merged = [];
                for (const range of byWeek.get(week).sort((a, b) => a.startSection - b.startSection)) {
                    const last = merged[merged.length - 1];
                    if (last && range.startSection <= last.endSection) {
                        last.endSection = Math.max(last.endSection, range.endSection);
                    } else merged.push(range);
                }
                for (const range of merged) {
                    const key = range.startSection + "-" + range.endSection;
                    if (!periods.has(key)) periods.set(key, { ...info, ...range, weeks: [] });
                    periods.get(key).weeks.push(week);
                }
            }
            result.push(...periods.values());
        }
        return result;
    }

    const origin = "https://jwxt.yznu.edu.cn";
    const timetable = "/jsxsd/xskb/xskb_list.do";
    const loginError = "请登录长江师范学院教务系统后重新导入。";

    async function request(path, params) {
        /** @type {RequestInit} */
        const options = { mode: "same-origin", redirect: "error" };
        if (params) {
            options.method = "POST";
            options.body = new URLSearchParams(params);
        }
        const response = await fetch(origin + path, options).catch(() => {
            throw new ImportError("教务请求失败，请检查网络和登录状态。");
        });
        if (response.status === 504) throw new ImportError("教务网关超时，未导入，请稍后重试。");
        if (!response.ok) throw new ImportError("教务请求失败，请检查登录状态后重试。");
        return new DOMParser().parseFromString(await response.text(), "text/html");
    }

    async function semesterConfig(term) {
        const calendar = await request("/jsxsd/jxzl/jxzl_query", { xnxq01id: term });
        // 下拉框固定显示当前学期，实际查询结果写在正文标题中。
        const heading = calendar.querySelector("center font")?.textContent.replace(/\s/g, "");
        const [startYear, endYear, half] = term.split("-");
        if (heading !== `${startYear}-${endYear}学年第${half}学期教学周历`)
            throw new ImportError("未取得所选学期的教学周历，未导入。");
        /** @type {HTMLTableRowElement[]} */
        const rows = Array.from(calendar.querySelectorAll("#kbtable tr"));
        const header = rows.shift();
        if (!header || header.cells[1]?.textContent.trim() !== "星期一")
            throw new ImportError("无法确认教学周历的星期一列，未导入。");
        if (rows[rows.length - 1]?.cells[0]?.textContent.trim() === "周历编制") rows.pop();
        if (rows.some((row, i) => row.cells[0]?.textContent.trim() !== String(i + 1)))
            throw new ImportError("教学周历周号无效或不连续，未导入。");
        const match = rows[0]?.cells[1]?.title.match(/^(\d{4})年(\d{2})月(\d{2})$/);
        if (!match) throw new ImportError("未取得第一教学周日期，请检查登录状态和所选学期的教学周历。");
        const [, year, month, day] = match;
        const semesterStartDate = [year, month, day].join("-");
        const date = new Date(semesterStartDate);
        if ((year !== startYear && year !== endYear) || date.getUTCDay() !== 1 ||
            date.toISOString().slice(0, 10) !== semesterStartDate)
            throw new ImportError("教学周历日期无效或与所选学期不符，未导入。");
        return { semesterStartDate, semesterTotalWeeks: rows.length, firstDayOfWeek: 1 };
    }

    async function querySemester() {
        if (location.origin !== origin) throw new ImportError(loginError);
        // 本校教学周历只列当前学期，完整学期列表来自本人课表。
        window.shiguangBridge?.showToast?.("正在获取学期列表…");
        const initial = await request(timetable);
        /** @returns {HTMLSelectElement | null} */
        const field = (doc, name) => doc.querySelector(`[name="${name}"]`);
        const select = field(initial, "xnxq01id");
        if (!select?.options) throw new ImportError(loginError);
        const terms = [];
        for (let i = 0; i < select.options.length && terms.length < 13; i++) {
            const option = select.options[i];
            if (option.disabled || !/^\d{4}-\d{4}-[12]$/.test(option.value) || terms.includes(option.value)) continue;
            terms.push(option.value);
        }
        if (!terms.length) throw new ImportError(loginError);
        const index = await bridge.showSingleSelection("选择导入学期（全部周次）",
            JSON.stringify(terms), terms.indexOf(select.value));
        if (!Number.isInteger(index) || !terms[index]) return;
        const term = terms[index];
        const allWeeks = doc => field(doc, "zc")?.value === "";
        let result = initial;
        if (term !== select.value || !allWeeks(initial)) {
            const kbjcmsid = field(initial, "kbjcmsid")?.value;
            if (!kbjcmsid) throw new ImportError("未获取到课表节次模式，未导入。");
            window.shiguangBridge?.showToast?.("正在查询课表…");
            result = await request(timetable, { xnxq01id: term, zc: "", sfFD: "1", kbjcmsid });
            if (field(result, "xnxq01id")?.value !== term || !allWeeks(result))
                throw new ImportError("未取得所选学期的全部周次，请检查登录状态后重试。");
        }
        const table = result.querySelector("#kbtable");
        if (!table) throw new ImportError(invalid);
        const lessons = Array.from(table.querySelectorAll(".kbcontent")).filter(block => block.textContent.trim());
        if (!lessons.length) throw new ImportError("所选学期没有课程，未导入。");
        window.shiguangBridge?.showToast?.("正在获取教学周历…");
        const config = await semesterConfig(term);
        const courses = lessons.flatMap(block => {
            const day = block.closest("td")?.cellIndex;
            if (!(day >= 1 && day <= 7)) throw new ImportError(invalid);
            return parseBlock(block, day, config.semesterTotalWeeks);
        });
        return { term, courses: mergeCourses(courses), config };
    }

    async function save(method, data, message) {
        try {
            if (await bridge[method](JSON.stringify(data)) === true) return;
        } catch {
            // 桥拒绝和未明确返回成功都按当前阶段提示。
        }
        throw new ImportError(message);
    }

    if (!bridge?.showAlert) return;
    try {
        const query = await querySemester();
        if (!query) return;
        const { term, courses, config } = query;
        const choice = await bridge.showSingleSelection("确认导入 " + term +
            "\n开学日期 " + config.semesterStartDate + "，将替换目标课表的配置、作息和全部课程。",
            JSON.stringify(["导入 " + courses.length + " 条排课", "取消导入"]), -1);
        if (choice !== 0) return;
        if (typeof bridge.saveCourseConfig !== "function" || typeof bridge.saveImportedCourses !== "function" ||
            typeof bridge.savePresetTimeSlots !== "function" ||
            typeof window.shiguangBridge?.notifyTaskCompletion !== "function")
            throw new ImportError("当前环境不支持保存课表，未导入。");
        await save("saveCourseConfig", config, "学期配置保存未确认，未提交作息和课程。请检查目标课表。");
        await save("savePresetTimeSlots", slots, "学期配置已提交，作息保存未确认，未提交课程。请检查目标课表。");
        await save("saveImportedCourses", courses,
            `学期配置和 ${slots.length} 节作息已提交，课程保存未确认。请先检查目标课表，避免重复导入。`);
        try {
            await window.shiguangBridge.notifyTaskCompletion();
        } catch {
            throw new ImportError("学期配置、作息和课程已提交，完成通知失败。请先检查导入结果。");
        }
    } catch (error) {
        await bridge.showAlert("未完成导入", error instanceof ImportError ? error.message : "读取课表失败，请检查页面及导入环境。", "确定");
    }
}

runImportFlow();
