// 长江师范学院 · 强智学期理论课表 · RunRunxka
(async function () {
    const bridge = window.shiguangBridgePromise;
    class ImportError extends Error {}
    const invalid = "课表格式异常，未导入。请确认使用学期理论课表的详细视图。";
    const invalidTime = "无法确认周次或小节，未导入。请检查每条课是否明确标注第 1–8 小节，不支持大节或其他节次。";
    const slots = [
        { number: 1, startTime: "08:20", endTime: "09:05" },
        { number: 2, startTime: "09:15", endTime: "10:00" },
        { number: 3, startTime: "10:20", endTime: "11:05" },
        { number: 4, startTime: "11:15", endTime: "12:00" },
        { number: 5, startTime: "14:20", endTime: "15:05" },
        { number: 6, startTime: "15:15", endTime: "16:00" },
        { number: 7, startTime: "16:10", endTime: "16:55" },
        { number: 8, startTime: "17:15", endTime: "18:00" }
    ];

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
            const section = /^0?([1-8])(?:-0?([1-8]))?$/.exec(range.trim());
            if (!section) throw new ImportError(invalidTime);
            const startSection = Number(section[1]);
            const endSection = Number(section[2] || section[1]);
            if (endSection < startSection) throw new ImportError(invalidTime);
            return { startSection, endSection, weeks: [...weeks] };
        });
    }

    // 同一格可有多门课。按分隔线切开，避免跨课拼接教师、地点或周次。
    function parseBlock(block, day, maxWeek) {
        const parts = [[]];
        for (const node of block.childNodes) {
            const value = node.textContent.trim();
            if (node.nodeName === "BR" || node.nodeType === 8) continue;
            if (node.nodeType === 3 && /^-{3,}$/.test(value)) parts.push([]);
            else if (node.nodeType === 3 && !value) continue;
            else parts[parts.length - 1].push(node);
        }
        return parts.flatMap(nodes => {
            if (!nodes.some(n => n.title === "周次(节次)")) throw new ImportError(invalidTime);
            const fields = nodes.splice(-3);
            if (!nodes.length || nodes.some(n => n.nodeType !== 3) ||
                !["老师", "周次(节次)", "教室"].every((title, i) =>
                    fields[i]?.nodeName === "FONT" && fields[i].title === title)) throw new ImportError(invalid);
            const name = nodes.map(n => n.textContent.trim()).join(" ");
            const [teacher, time, position] = fields.map(n => n.textContent.trim());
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

    function readPage() {
        const frames = Array.from(document.querySelectorAll("iframe,frame")).filter(f => f.getClientRects().length);
        const docs = [
            document,
            ...frames.map(f => {
                if (f instanceof HTMLIFrameElement || f instanceof HTMLFrameElement)
                    return f.contentDocument;
                return null;
            })
        ];
        const pages = docs.filter(d => d && d.location.origin === "https://jwxt.yznu.edu.cn" &&
            d.location.pathname === "/jsxsd/xskb/xskb_list.do" && d.readyState === "complete");
        if (pages.length !== 1) throw new ImportError("请打开「我的课表」，等待学期理论课表加载完成再导入。");
        const doc = pages[0];
        const term = doc.querySelector('select[name="xnxq01id"]')?.selectedOptions[0]?.textContent.trim();
        const week = doc.querySelector('select[name="zc"]');
        if (!term || !week || week.selectedIndex !== 0 || !week.selectedOptions[0].textContent.includes("全部"))
            throw new ImportError("请先选择学年学期，将周次设为「全部」。");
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
                    courses.push(...parseBlock(block, day, week.options.length - 1));
                }
            }
        }
        if (!courses.length) throw new ImportError("当前学期没有课程，未导入。");
        return { term, courses: mergeCourses(courses) };
    }

    let failure;
    try {
        const { term, courses } = readPage();
        const choice = await bridge.showSingleSelection("确认导入 " + term +
            "\n将替换目标课表的作息（每日 8 节）和全部课程，请自行核对开学日期。",
            JSON.stringify(["导入 " + courses.length + " 条排课", "取消导入"]), -1);
        if (choice !== 0) return;
        if (JSON.stringify(readPage()) !== JSON.stringify({ term, courses })) throw new ImportError("课表已变化，请重新导入。");
        if (typeof bridge.saveImportedCourses !== "function" || typeof bridge.savePresetTimeSlots !== "function" ||
            typeof window.shiguangBridge?.notifyTaskCompletion !== "function")
            throw new ImportError("当前环境不支持保存课程和作息，未导入。");
        failure = "作息保存未确认，未提交课程。请检查目标课表。";
        if (await bridge.savePresetTimeSlots(JSON.stringify(slots)) !== true) throw new ImportError(failure);
        failure = "8 节作息已提交，课程保存未确认。请先检查目标课表，避免重复导入。";
        if (await bridge.saveImportedCourses(JSON.stringify(courses)) !== true) throw new ImportError(failure);
        failure = "作息和课程已提交，完成通知失败。请先检查导入结果。";
        await window.shiguangBridge.notifyTaskCompletion();
    } catch (error) {
        await bridge.showAlert("未完成导入", failure || (error instanceof ImportError ? error.message : "读取课表失败，请检查页面及导入环境。"), "确定");
    }
})();
