// 长江师范学院 · 强智学期理论课表 · RunRunxka
(async function () {
    const bridge = window.shiguangBridgePromise;
    class ImportError extends Error {}
    const invalid = "课表格式异常，未导入。请确认使用学期理论课表的详细视图。";
    // 单条课程块（课程名区，或老师、周次(节次)、教室三项）结构不符时使用，与整表结构异常区分开。
    const invalidBlock = "某条课程的信息结构与预期不符，整表未导入。请将该学期的课表页面反馈给维护者。";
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
        const match = /^(\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*)\(([单双]?)周\)\[([^\]]+)节\]$/.exec(text);
        if (!match) throw new ImportError(invalidTime);
        const weeks = new Set();
        for (const part of match[1].split(",")) {
            const [first, last = first] = part.split("-").map(Number);
            if (!first || first > last || last > maxWeek) throw new ImportError(invalid);
            let found = false;
            for (let w = first; w <= last; w++) {
                if (match[2] && w % 2 !== (match[2] === "单" ? 1 : 0)) continue;
                weeks.add(w);
                found = true;
            }
            if (!found) throw new ImportError(invalid);
        }
        // 只读周次后明确列出的小节。逗号分隔的节次之间可能有空课。
        return match[3].split(/[,，、]/).map(range => {
            const section = /^(\d{1,2})(?:-(\d{1,2}))?$/.exec(range.trim());
            if (!section) throw new ImportError(invalidTime);
            const startSection = Number(section[1]);
            const endSection = Number(section[2] || section[1]);
            if (startSection < 1 || endSection < startSection || endSection > slots.length)
                throw new ImportError(invalidTime);
            return { startSection, endSection, weeks: [...weeks] };
        });
    }

    // 课程块解析

    /**
     * 判断课程名区的节点是否为页面实际出现过的写法：文本节点，
     * 或不带任何属性、只含文本和 FONT 的 SPAN 标记（如 <span><font>P</font></span>）。
     * @param {Node} node 课程块里的一个直接子节点
     * @returns {boolean}
     */
    function isNameNode(node) {
        if (node.nodeType === 3) return true;
        if (node.nodeType !== 1 || node.nodeName !== "SPAN" || node.attributes.length) return false;
        // 带字段标注的节点不能被包在 SPAN 里：字段读不到，内容会被当成课程名。
        if (node.querySelector('font[title="老师"], font[title="周次(节次)"], font[title="教室"]')) return false;
        return Array.from(node.querySelectorAll("*")).every(element => element.nodeName === "FONT");
    }

    /**
     * 解析一个课程块（一格里的 .kbcontent），返回块内每门课的排课事件
     * @param {Element} block 课程块
     * @param {number} day 星期几（1–7）
     * @param {number} maxWeek 返回页的最大周次
     * @returns {Array<Object>} 每门课按周次展开的排课事件
     */
    function parseBlock(block, day, maxWeek) {
        // 同一格可有多门课。按分隔线切开，避免跨课拼接教师、地点或周次。
        const parts = [[]];
        for (const node of block.childNodes) {
            const value = node.textContent.trim();
            if (node.nodeName === "BR" || node.nodeType === 8) continue;
            if (node.nodeType === 3 && /^-{3,}$/.test(value)) parts.push([]);
            else if (node.nodeType === 3 && !value) continue;
            else parts[parts.length - 1].push(node);
        }
        return parts.flatMap(nodes => {
            // 把这一门课的节点放进临时容器，按页面自带的标注读取老师、周次(节次)、教室。
            const course = document.createElement("div");
            course.append(...nodes);
            const teacherNode = course.querySelector(':scope > font[title="老师"]');
            const timeNode = course.querySelector(':scope > font[title="周次(节次)"]');
            const positionNode = course.querySelector(':scope > font[title="教室"]');
            if (!timeNode) throw new ImportError(invalidTime);
            // 三项里任何一项缺失，整表不导入。
            if (!teacherNode || !positionNode) throw new ImportError(invalidBlock);
            // 课程名区只允许文本节点和不带属性的 SPAN 标记，其余元素整表拒绝。
            const nameNodes = Array.from(course.childNodes)
                .filter(node => node !== teacherNode && node !== timeNode && node !== positionNode);
            if (!nameNodes.every(isNameNode)) throw new ImportError(invalidBlock);
            // 课程名按页面显示的文字拼接。
            const name = nameNodes.map(node => node.textContent.trim()).filter(Boolean).join(" ");
            if (!name) throw new ImportError(invalidBlock);
            const [teacher, time, position] = [teacherNode, timeNode, positionNode].map(node => node.textContent.trim());
            return time.split(/[;；\n]/).flatMap(event =>
                parseTime(event.trim(), maxWeek).map(period => ({ name, teacher, position, day, ...period })));
        });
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

    const endpoint = "https://jwxt.yznu.edu.cn/jsxsd/xskb/xskb_list.do";
    const loginError = "无法获取本人课表，请确认已登录并重新打开「学期理论课表」。";

    function timetablePage() {
        const frames = Array.from(document.querySelectorAll("iframe,frame")).filter(f => f.getClientRects().length);
        const docs = [
            document,
            ...frames.map(f => {
                if (f instanceof HTMLIFrameElement || f instanceof HTMLFrameElement)
                    return f.contentDocument;
                return null;
            })
        ];
        const pages = docs.filter(d => d && d.location.origin + d.location.pathname === endpoint &&
            d.readyState === "complete");
        if (pages.length !== 1) throw new ImportError(loginError);
        return pages[0];
    }

    /** @param {Document} doc */
    function filters(doc, stage) {
        /** @type {HTMLSelectElement} */
        const term = doc.querySelector('select[name="xnxq01id"]');
        /** @type {HTMLSelectElement} */
        const week = doc.querySelector('select[name="zc"]');
        if (!term || !week || doc.querySelector('input[type="password"]')) throw new ImportError(loginError);
        const options = Array.from(week.options);
        if (options.length < 2) throw new ImportError(stage + "：周次选项不足，未导入。");
        // 按下拉框展示的文字识别，不从选项位置或提交值推断全部周次。
        const labels = ["(全部)"];
        const matches = options.filter(o => labels.includes(o.label.replace(/\s/g, "")));
        if (!matches.length) throw new ImportError(stage + "：未识别到「全部」周次选项，未导入。");
        const all = matches[0];
        if (matches.length !== 1 || options.some(o => o !== all && o.value === all.value))
            throw new ImportError(stage + "：「全部」周次选项或其值重复，未导入。");
        if (all.closest("[disabled], [hidden]"))
            throw new ImportError(stage + "：「全部」周次选项被禁用或隐藏，未导入。");
        return { term, week, all };
    }

    function formParams(form) {
        const params = new URLSearchParams();
        new FormData(form).forEach((value, key) => {
            if (typeof value !== "string") throw new ImportError(invalid);
            params.append(key, value);
        });
        return params;
    }

    // 仅复用「学期理论课表」的查询表单，不假设学期编码、全部周次的值或其他隐藏参数。
    async function querySemester() {
        const doc = timetablePage();
        const { term, week, all } = filters(doc, "查询前");
        const form = term.form;
        if (!form || week.form !== form || form.method !== "post" ||
            form.enctype !== "application/x-www-form-urlencoded" || form.action !== endpoint)
            throw new ImportError("无法确认「学期理论课表」的查询表单，未导入。");
        const terms = Array.from(term.options).filter(o => !o.disabled && o.value.trim() && o.textContent.trim())
            .map(o => ({ value: o.value, label: o.textContent.trim() }));
        if (!terms.length || new Set(terms.map(t => t.value)).size !== terms.length)
            throw new ImportError("无法确认可选学期，未导入。");
        const body = formParams(form);
        if (body.getAll(term.name).length !== 1 || body.getAll(week.name).length !== 1)
            throw new ImportError("无法确认学期和周次参数，未导入。");
        const original = body.toString();
        const allValue = all.value;
        const checkContext = () => {
            if (timetablePage() !== doc || term.form !== form || week.form !== form || !form.isConnected ||
                form.action !== endpoint || form.method !== "post" ||
                formParams(form).toString() !== original)
                throw new ImportError("课表页面已变化，请重新导入。");
        };
        const index = await bridge.showSingleSelection("选择导入学期（全部周次）",
            JSON.stringify(terms.map(t => t.label)), terms.findIndex(t => t.value === term.value));
        if (!Number.isInteger(index) || index < 0 || index >= terms.length) return;
        checkContext();
        const selected = terms[index];
        body.set(term.name, selected.value);
        body.set(week.name, allValue);
        const response = await fetch(endpoint, {
            method: "POST", mode: "same-origin", credentials: "same-origin", redirect: "error", body
        }).catch(() => { throw new ImportError("课表请求失败，请检查网络和登录状态。"); });
        if (response.status === 504) throw new ImportError("教务网关超时，未导入，请稍后重试。");
        if (!response.ok || response.url !== endpoint) throw new ImportError(loginError);
        const result = new DOMParser().parseFromString(await response.text(), "text/html");
        checkContext();
        const returned = filters(result, "查询结果");
        if (returned.term.value !== selected.value)
            throw new ImportError("返回的学期与查询不符，未导入。");
        if (returned.week.selectedOptions.length !== 1 || returned.week.selectedOptions[0] !== returned.all ||
            returned.all.value !== allValue)
            throw new ImportError("查询结果未选中相同的「全部」周次，未导入。");
        return { term: selected.label, courses: parseCourses(result, returned.week.options.length - 1), checkContext };
    }

    function parseCourses(doc, maxWeek) {
        const table = doc.querySelector("#kbtable");
        const header = table?.rows[0]?.cells;
        if (header?.length !== 8 || [..."一二三四五六日"].some((s, i) =>
            header[i + 1].textContent.trim() !== "星期" + s)) throw new ImportError(invalid);
        const courses = [];
        for (const row of Array.from(table.rows).slice(1)) {
            if (row.cells.length === 2 && !row.querySelector(".kbcontent")) continue;
            if (row.cells.length !== 8) throw new ImportError(invalid);
            for (let day = 1; day <= 7; day++) {
                const blocks = row.cells[day].querySelectorAll(".kbcontent");
                if (!blocks.length) throw new ImportError(invalid);
                for (const block of blocks) {
                    if (!block.textContent.trim()) continue;
                    courses.push(...parseBlock(block, day, maxWeek));
                }
            }
        }
        if (!courses.length) throw new ImportError("当前学期没有课程，未导入。");
        return mergeCourses(courses);
    }

    let failure;
    try {
        const query = await querySemester();
        if (!query) return;
        const { term, courses, checkContext } = query;
        const choice = await bridge.showSingleSelection("确认导入 " + term +
            "\n将替换目标课表的作息和全部课程，请自行核对开学日期。",
            JSON.stringify(["导入 " + courses.length + " 条排课", "取消导入"]), -1);
        if (choice !== 0) return;
        checkContext();
        if (typeof bridge.saveImportedCourses !== "function" || typeof bridge.savePresetTimeSlots !== "function" ||
            typeof window.shiguangBridge?.notifyTaskCompletion !== "function")
            throw new ImportError("当前环境不支持保存课程和作息，未导入。");
        failure = "作息保存未确认，未提交课程。请检查目标课表。";
        if (await bridge.savePresetTimeSlots(JSON.stringify(slots)) !== true) throw new ImportError(failure);
        failure = `${slots.length} 节作息已提交，课程保存未确认。请先检查目标课表，避免重复导入。`;
        if (await bridge.saveImportedCourses(JSON.stringify(courses)) !== true) throw new ImportError(failure);
        failure = "作息和课程已提交，完成通知失败。请先检查导入结果。";
        await window.shiguangBridge.notifyTaskCompletion();
    } catch (error) {
        await bridge.showAlert("未完成导入", failure || (error instanceof ImportError ? error.message : "读取课表失败，请检查页面及导入环境。"), "确定");
    }
})();
