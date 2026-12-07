/*
 * 重庆电力高等专科学校拾光适配脚本。
 * 改编自 16Mu/classTime 的 CQEPCExtractor.kt 与 WeekParser.kt，原作者 piggy-wind。
 * 原始版本：https://github.com/16Mu/classTime/tree/c6cd961/app/src/main/java/com/wind/ggbond/classtime/util
 *
 * MIT License
 *
 * Copyright (c) 2026 GGBond
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

(async function () {
    const bridge = window.shiguangBridgePromise;
    const native = window.shiguangBridge;
    const api = {
        index: "/jwglxt/kbcx/xskbcx_cxXskbcxIndex.html?gnmkdm=N2151&layout=default",
        courses: "/jwglxt/kbcx/xskbcx_cxXsgrkb.html?gnmkdm=N2151",
        calendar: "/jwglxt/kbcx/xskbcxZccx_cxZcByXnxq.html?gnmkdm=N2154"
    };
    const text = value => String(value ?? "").trim();
    // 本校教学周最多 20 周，标准作息共 12 节，每节 40 分钟。
    const schoolMaxWeeks = 20;
    const timeSlots = [
        { number: 1, startTime: "08:30", endTime: "09:10" },
        { number: 2, startTime: "09:20", endTime: "10:00" },
        { number: 3, startTime: "10:20", endTime: "11:00" },
        { number: 4, startTime: "11:10", endTime: "11:50" },
        { number: 5, startTime: "12:20", endTime: "13:00" },
        { number: 6, startTime: "13:10", endTime: "13:50" },
        { number: 7, startTime: "14:30", endTime: "15:10" },
        { number: 8, startTime: "15:20", endTime: "16:00" },
        { number: 9, startTime: "16:20", endTime: "17:00" },
        { number: 10, startTime: "17:10", endTime: "17:50" },
        { number: 11, startTime: "19:00", endTime: "19:40" },
        { number: 12, startTime: "19:50", endTime: "20:30" }
    ];
    const savedParts = [];
    const pendingRequests = new Map();

    // 同一页面可在取消或失败后重新执行，避免重复点击同时写入两份课表。
    if (window.__cqepcImportRunning) {
        native.showToast("正在导入，请勿重复点击。");
        return;
    }
    window.__cqepcImportRunning = true;

    async function request(path, label, params) {
        const controller = new AbortController();
        let timedOut = false;
        const timer = setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, 20000);
        pendingRequests.set(controller, timer);
        try {
            const options = { credentials: "include", signal: controller.signal };
            if (params) {
                options.method = "POST";
                options.headers = {
                    "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
                    "X-Requested-With": "XMLHttpRequest"
                };
                options.body = new URLSearchParams(params).toString();
            }
            const response = await fetch(path, options).catch(() => {
                throw new Error(`${label}请求失败，请检查网络后重试。`);
            });
            if (!response.ok) throw new Error(`${label}请求失败（HTTP ${response.status}）。`);
            // 等到正文读完再清理计时器，避免收到响应头后仍无限等待。
            if (!params) return await response.text();
            return await response.json().catch(() => {
                throw new Error(`${label}未返回有效数据，请确认登录状态后重试。`);
            });
        } catch (error) {
            if (timedOut) throw new Error(`${label}请求超时（20 秒），请检查网络后重试。`);
            throw error;
        } finally {
            clearTimeout(timer);
            pendingRequests.delete(controller);
        }
    }

    function readOptions(page, selector, pattern, allowHidden) {
        const element = page.querySelector(selector);
        const options = [];
        if (!element) return options;
        for (const option of element.options || []) {
            const value = text(option.value);
            if (!option.disabled && pattern.test(value)) {
                options.push({ value, label: text(option.textContent) || value, selected: option.selected });
            }
        }
        // 旧版页面可能把当前学期存为隐藏字段，仍保留这个可用入口。
        if (allowHidden && !options.length && !element.options && pattern.test(text(element.value))) {
            options.push({ value: text(element.value), label: text(element.value), selected: true });
        }
        return options;
    }

    async function choose(title, options) {
        const selected = options.findIndex(option => option.selected);
        const index = await bridge.showSingleSelection(
            title, JSON.stringify(options.map(option => option.label)), Math.max(0, selected)
        );
        if (index === null) return null;
        return options[index];
    }

    function readSemesterOptions(page, allowHidden = false) {
        return {
            years: readOptions(page, "#xnm", /^\d{4}$/, allowHidden),
            semesters: readOptions(page, "#xqm", /^\d+$/, allowHidden),
            combined: readOptions(page, "#xnxqid", /^\d{4}-\d+$/, allowHidden)
        };
    }

    async function selectSemester() {
        // 当前课表页已有学期下拉列表时直接复用；只有隐藏值或缺少列表时才重新请求。
        let options = readSemesterOptions(document);
        if (!(options.years.length && options.semesters.length) && !options.combined.length) {
            const html = await request(api.index, "学年学期列表");
            const page = new DOMParser().parseFromString(html, "text/html");
            options = readSemesterOptions(page, true);
        }
        function preferCurrent(options, value) {
            if (options.find(option => option.value === value)) {
                for (const option of options) option.selected = option.value === value;
            }
        }
        const { years, semesters, combined } = options;
        // 保留完整列表，同时采用用户已在课表页选中的学期作为默认值。
        preferCurrent(years, text(document.querySelector("#xnm")?.value));
        preferCurrent(semesters, text(document.querySelector("#xqm")?.value));
        if (years.length && semesters.length) {
            const year = await choose("选择学年", years);
            if (!year) return null;
            const semester = await choose("选择学期", semesters);
            return semester ? { xnm: year.value, xqm: semester.value } : null;
        }
        preferCurrent(combined, text(document.querySelector("#xnxqid")?.value));
        if (!combined.length) throw new Error("未读到学年学期列表，请确认已登录教务系统后重试。");
        const term = await choose("选择学年学期", combined);
        if (!term) return null;
        const [xnm, xqm] = term.value.split("-");
        return { xnm, xqm };
    }

    /** @param {string} segment */
    function parseWeekRange(segment) {
        // 节次仅作为片段前缀出现；随后依次识别周次主体和奇偶后缀。
        const value = segment.replace(/^\(\d+(?:-\d+)?节?\)(?=第?\d)/, "");
        const suffix = value.match(/(?:\(([单双])周?\)|([单双])周?)$/);
        const parity = suffix ? suffix[1] || suffix[2] : "";
        const body = suffix ? value.slice(0, suffix.index) : value;
        const match = body.match(/^第?(\d+)周?(?:-第?(\d+)周?)?$/);

        if (!match) throw new Error(`无法解析上课周次：${segment}`);
        const start = Number(match[1]);
        const end = Number(match[2] || match[1]);
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start) {
            throw new Error(`上课周次范围无效：${segment}`);
        }

        const first = parity && start % 2 !== (parity === "单" ? 1 : 0) ? start + 1 : start;
        const last = parity && end % 2 !== (parity === "单" ? 1 : 0) ? end - 1 : end;
        return { start: first, end: last, step: parity ? 2 : 1 };
    }

    /** @param {string} expression @param {number} totalWeeks */
    function parseWeeks(expression, totalWeeks) {
        // 全角字符、空白和列表分隔符先统一，再按同一语法解析所有片段。
        const normalized = expression.normalize("NFKC").replace(/\s/g, "").replace(/[、;]/g, ",");
        const ranges = normalized.split(",").map(parseWeekRange);
        const weeks = new Set();

        for (const { start, end, step } of ranges) {
            if (end > totalWeeks) throw new Error(`课程周次超出所选学期的教学周范围（${totalWeeks} 周），请确认教务数据后重试。`);
            for (let week = start; week <= end; week += step) weeks.add(week);
        }

        return [...weeks].sort((a, b) => a - b);
    }

    function collectCourseRows(data) {
        if (!data || !Array.isArray(data.kbList)) {
            throw new Error("未获取到课表数据，请确认已登录教务系统。");
        }
        const rows = [...data.kbList];
        const practices = [];
        if (data.sjkList != null && !Array.isArray(data.sjkList)) {
            throw new Error("教务实践课数据格式无效，未导入。");
        }
        for (const item of data.sjkList || []) {
            if (!item || typeof item !== "object") throw new Error("教务实践课数据无效，未导入。");
            // 实践课使用自己的教师、周次字段，统一后再校验排课及合并。
            const row = { ...item, xm: text(item.jsxm) || text(item.xm), zcd: text(item.qsjsz) || text(item.zcd) };
            // 本校集中实践按周安排，具体节次由老师另行通知；逐条提醒，不生成课表时段。
            if (!text(row.xqj) || !text(row.jcs) || !row.zcd) {
                practices.push({
                    name: text(row.kcmc) || "未命名实践课程",
                    teacher: row.xm,
                    weeks: row.zcd
                });
                continue;
            }
            rows.push(row);
        }
        return { rows, practices };
    }

    function parseCourses(rows, totalWeeks) {
        return rows.map((item, index) => {
            if (!item || typeof item !== "object") throw new Error(`第 ${index + 1} 条课程数据无效，未导入。`);
            // 沿用旧适配器的课程名清理规则，去掉调课标记和装饰符号。
            const name = String(item.kcmc || "")
                .replace(/【[^】]*】|\[[^\]]*\]/g, "")
                .replace(/[★☆〇■◆\p{So}\p{Cn}]/gu, "")
                .replace(/\s+/g, " ").trim();
            const day = Number(item.xqj);
            const sections = String(item.jcs || "").trim().match(/^(\d+)(?:-(\d+))?$/);
            const startSection = sections ? Number(sections[1]) : 0;
            const endSection = sections ? Number(sections[2] || sections[1]) : 0;
            const weeks = parseWeeks(String(item.zcd || ""), totalWeeks);

            if (!name || !Number.isInteger(day) || day < 1 || day > 7 ||
                startSection < 1 || endSection < startSection || endSection > timeSlots.length || !weeks.length) {
                throw new Error(`第 ${index + 1} 条课程的名称、星期、节次或周次无效，未导入。`);
            }

            const classroom = String(item.cdmc || "").trim();
            /** @type {{name: string, teacher: string, position: string, day: number, startSection: number, endSection: number, weeks: number[], credit?: number}} */
            const course = {
                name,
                teacher: String(item.xm || "").trim(),
                position: classroom === "未排地点" ? "" : classroom,
                day,
                startSection,
                endSection,
                weeks
            };

            const credit = Number.parseFloat(item.xf);
            if (Number.isFinite(credit) && credit >= 0) course.credit = credit;
            return course;
        });
    }

    // 按周合并连续、重叠节次，再归并相同节次；学分不同的记录保持独立。
    function mergeCourses(courses) {
        const groups = new Map();
        for (const course of courses) {
            const key = JSON.stringify([course.name, course.teacher, course.position, course.day, course.credit]);
            if (!groups.has(key)) groups.set(key, { course, weeks: new Map() });
            const group = groups.get(key);
            for (const week of course.weeks) {
                if (!group.weeks.has(week)) group.weeks.set(week, []);
                group.weeks.get(week).push({ start: course.startSection, end: course.endSection });
            }
        }
        const result = [];
        for (const group of groups.values()) {
            const sections = new Map();
            for (const [week, parts] of [...group.weeks].sort((a, b) => a[0] - b[0])) {
                parts.sort((a, b) => a.start - b.start || a.end - b.end);
                const merged = [];
                for (const part of parts) {
                    const last = merged[merged.length - 1];
                    if (last && part.start <= last.end + 1) last.end = Math.max(last.end, part.end);
                    else merged.push({ ...part });
                }
                for (const part of merged) {
                    const key = `${part.start}-${part.end}`;
                    if (!sections.has(key)) {
                        sections.set(key, { ...group.course, startSection: part.start, endSection: part.end, weeks: [] });
                    }
                    sections.get(key).weeks.push(week);
                }
            }
            result.push(...sections.values());
        }
        return result.sort((a, b) => a.day - b.day || a.startSection - b.startSection ||
            a.name.localeCompare(b.name) || a.weeks[0] - b.weeks[0]);
    }

    function parseDate(value) {
        const match = text(value).match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|[T\s/])/);
        if (!match) throw new Error("校历日期格式无效，未导入。");
        const date = `${match[1]}-${match[2].padStart(2, "0")}-${match[3].padStart(2, "0")}`;
        const timestamp = Date.parse(`${date}T00:00:00Z`);
        if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date) {
            throw new Error("校历日期无效，未导入。");
        }
        return { date, timestamp };
    }

    function parseCalendar(rows) {
        if (!Array.isArray(rows) || !rows.length) throw new Error("所选学期尚无校历，未导入。");
        let first = null;
        let totalWeeks = 0;
        for (const row of rows) {
            if (!row || typeof row !== "object") throw new Error("校历数据无效，未导入。");
            const match = (text(row.zs) || text(row.zsmc)).normalize("NFKC").match(/^第?(\d+)周?$/);
            if (!match) throw new Error("校历周次无效，未导入。");
            const week = Number(match[1]);
            // 第 0 周为开学准备周，不计入教学周数。
            if (week === 0) continue;
            if (!Number.isSafeInteger(week)) throw new Error("校历周次无效，未导入。");
            totalWeeks = Math.max(totalWeeks, week);
            // 只需第 1 周日期；其余周用于确定总周数，不要求提供日期。
            if (week === 1) {
                const start = parseDate(row.rq || row.zcrq || row.ksrq);
                if (first && first.date !== start.date) throw new Error("校历第 1 周存在不同起始日期，未导入。");
                first = start;
            }
        }
        if (!first) throw new Error("所选学期校历缺少第 1 周，未导入。");
        return {
            semesterStartDate: first.date,
            // 从所选学期校历读取周数，以本校教学周上限为界，保留没有排课的教学周。
            semesterTotalWeeks: Math.min(schoolMaxWeeks, totalWeeks),
            firstDayOfWeek: new Date(first.timestamp).getUTCDay() || 7
        };
    }

    async function promptValidated(title, tip, defaultValue, parse) {
        // 原生输入框通过全局函数名调用校验；关闭输入框后移除本次回调。
        const validatorName = "__cqepcValidateInput";
        window[validatorName] = value => {
            try {
                parse(text(value));
                return false;
            } catch (error) {
                return error.message;
            }
        };
        try {
            const value = await bridge.showPrompt(title, tip, defaultValue, validatorName);
            return value === null ? null : parse(text(value));
        } finally {
            delete window[validatorName];
        }
    }

    async function inputCalendar(reason, lastCourseWeek) {
        const start = await promptValidated("手动填写第一周开始日期",
            `${reason}\n请输入所选学期第 1 周的起始日期（YYYY-MM-DD）。`, "", value => {
                if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error("请输入 YYYY-MM-DD 格式的有效日期。");
                try {
                    return parseDate(value);
                } catch (_) {
                    throw new Error("请输入真实有效的日期。");
                }
            });
        if (!start) return null;
        const totalWeeks = await promptValidated("手动填写学期总周数",
            `课程已排到第 ${lastCourseWeek} 周，本校教学周最多 ${schoolMaxWeeks} 周。`,
            String(schoolMaxWeeks), value => {
                const count = Number(value);
                if (!/^\d+$/.test(value) || count < lastCourseWeek || count > schoolMaxWeeks) {
                    throw new Error(`请输入 ${lastCourseWeek} 至 ${schoolMaxWeeks} 之间的整数周数。`);
                }
                return count;
            });
        if (totalWeeks === null) return null;
        return {
            semesterStartDate: start.date,
            semesterTotalWeeks: totalWeeks,
            firstDayOfWeek: new Date(start.timestamp).getUTCDay() || 7
        };
    }

    async function save(method, value, label) {
        try {
            await bridge[method](JSON.stringify(value));
        } catch (error) {
            throw new Error(`${label}保存失败：${error.message}`);
        }
        savedParts.push(label);
    }

    try {
        if (window.location.hostname !== "jwxt.cqepc.edu.cn") {
            throw new Error("请先登录重庆电力高等专科学校教务系统，进入课表页面后再导入。");
        }

        const term = await selectSemester();
        if (!term) return;
        native.showToast("正在获取所选学期的课程和校历…");
        const courseTask = request(api.courses, "课程", { ...term, kzlx: "ck", xsdm: "", kclbdm: "" });
        const calendarTask = request(api.calendar, "校历", term).then(parseCalendar)
            .then(config => ({ config }), error => ({ error: error.message }));
        const data = await courseTask;
        const { rows, practices } = collectCourseRows(data);
        const courses = parseCourses(rows, schoolMaxWeeks);
        if (practices.length) {
            const details = practices.map((item, index) =>
                `${index + 1}. ${item.name}${item.teacher ? ` · ${item.teacher}` : ""} · ${item.weeks ? `周次：${item.weeks}` : "周次未注明"}`
            ).join("\n");
            const message = `${details}\n\n以上实践课程尚未提供具体节次信息，本次仅作提醒，不导入课表。请在实训周按老师届时的安排上课。` +
                (courses.length ? "" : "\n所选学期没有固定节次的课程可导入。");
            if (!await bridge.showAlert("实践课程提醒", message, courses.length ? "继续导入" : "知道了") ||
                !courses.length) return;
        }
        if (!courses.length) throw new Error("所选学期没有可导入的课程。");
        let lastCourseWeek = 1;
        for (const course of courses) lastCourseWeek = Math.max(lastCourseWeek, ...course.weeks);
        // 读取课程与展示实践提醒期间，校历请求同时进行；保存前再汇合。
        const calendar = await calendarTask;
        let config = calendar.config;
        if (!config || config.semesterTotalWeeks < lastCourseWeek) {
            config = await inputCalendar(calendar.error || "校历总周数少于课程的上课周次。", lastCourseWeek);
            if (!config) return;
        }
        const firstDay = Number(data.qsxqj);
        if (Number.isInteger(firstDay) && firstDay >= 1 && firstDay <= 7) config.firstDayOfWeek = firstDay;
        const imported = mergeCourses(courses);
        config.defaultClassDuration = 40;
        config.defaultBreakDuration = 10;

        // 先取得并校验全部数据；宿主没有事务接口，课程最后写入，任一步失败都不通知完成。
        await save("saveCourseConfig", config, "学期配置");
        await save("savePresetTimeSlots", timeSlots, "作息时间");
        await save("saveImportedCourses", imported, "课程");
        native.showToast(`导入成功，共 ${imported.length} 条排课记录，${config.semesterTotalWeeks} 周。`);
        native.notifyTaskCompletion();
    } catch (error) {
        if (savedParts.length) {
            await bridge.showAlert("导入未完成", `${savedParts.join("、")}已保存。\n${error.message}`, "知道了");
        } else {
            native.showToast(`导入失败：${error.message}`);
        }
    } finally {
        // 取消或课程失败时，结束仍在等待的校历请求及其计时器。
        for (const [controller, timer] of pendingRequests) {
            clearTimeout(timer);
            controller.abort();
        }
        pendingRequests.clear();
        delete window.__cqepcImportRunning;
    }
})();
