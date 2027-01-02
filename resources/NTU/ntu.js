// 南通大学正方教务 V9。个人课表和班级课表均从教务首页导入。
// 南通大学教学作息时间表 https://www.ntu.edu.cn/2018/0228/c763a35845/page.htm
// 拾光 2.0、2.1 会在同一页面重复执行脚本，声明留在每次调用的作用域内。
async function runNtuImport() {
    const supportsCombo = typeof window.shiguangBridgePromise.saveComboSchedule === "function";
    const durations = { defaultClassDuration: 40, defaultBreakDuration: 10 };
    const morning = [
        { number: 1, startTime: "07:50", endTime: "08:30" },
        { number: 2, startTime: "08:40", endTime: "09:20" },
        { number: 3, startTime: "09:35", endTime: "10:15" },
        { number: 4, startTime: "10:30", endTime: "11:10" },
        { number: 5, startTime: "11:20", endTime: "12:00" }
    ];
    const winter = [
        ...morning,
        { number: 6, startTime: "13:30", endTime: "14:10" },
        { number: 7, startTime: "14:20", endTime: "15:00" },
        { number: 8, startTime: "15:20", endTime: "16:00" },
        { number: 9, startTime: "16:10", endTime: "16:50" },
        { number: 10, startTime: "18:30", endTime: "19:10" },
        { number: 11, startTime: "19:20", endTime: "20:00" },
        { number: 12, startTime: "20:10", endTime: "20:50" }
    ];
    const summer = [
        ...morning,
        { number: 6, startTime: "14:00", endTime: "14:40" },
        { number: 7, startTime: "14:50", endTime: "15:30" },
        { number: 8, startTime: "15:50", endTime: "16:30" },
        { number: 9, startTime: "16:40", endTime: "17:20" },
        { number: 10, startTime: "19:00", endTime: "19:40" },
        { number: 11, startTime: "19:50", endTime: "20:30" },
        { number: 12, startTime: "20:40", endTime: "21:20" }
    ];

    // 按所选学期覆盖的日期生成规则。拾光的起止日均包含在内，冬令时跨年。
    function buildSchedule(semesterStartDate, semesterTotalWeeks) {
        const lastDay = new Date(semesterStartDate + "T00:00:00Z");
        lastDay.setUTCDate(lastDay.getUTCDate() + semesterTotalWeeks * 7 - 1);
        const semesterEndDate = lastDay.toISOString().slice(0, 10);
        const publicSchedules = [];
        /** @type {typeof winter} */
        let baseSlots;

        function addSeason(name, startDate, endDate, slots) {
            if (endDate < semesterStartDate || startDate > semesterEndDate) return;
            // 开学时的 12 节作为基础，另一套只覆盖第 6–12 节。
            if (!baseSlots) baseSlots = slots;
            publicSchedules.push({
                name, startDate, endDate, ...durations,
                timeSlots: slots === baseSlots ? [] : slots.slice(morning.length)
            });
        }

        for (let year = Number(semesterStartDate.slice(0, 4)) - 1; year <= lastDay.getUTCFullYear(); year++) {
            addSeason("夏令时", `${year}-05-01`, `${year}-09-30`, summer);
            addSeason("冬令时", `${year}-10-01`, `${year + 1}-04-30`, winter);
        }
        return { baseSlots, combo: { name: "南通大学冬夏作息", publicSchedules } };
    }

    const PERSONAL_PAGE = "kbcx/xskbcx_cxXskbcxIndex.html?gnmkdm=N2151&layout=default";
    const CLASS_PAGE = "kbdy/bjkbdy_cxBjkbdyIndex.html?gnmkdm=N214505&layout=default";

    // 正方页面会改写 trim（删除中间空格）和数组的 filter 回调参数。
    function textOf(value) {
        return String(value ?? "").replace(/^\s+|\s+$/g, "");
    }

    async function request(path, fields) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        try {
            const response = await fetch("/jwglxt/" + path, {
                method: fields ? "POST" : "GET",
                credentials: "same-origin",
                signal: controller.signal,
                headers: fields ? { "X-Requested-With": "XMLHttpRequest", Accept: "application/json" } : {},
                body: fields ? new URLSearchParams(fields) : undefined
            });
            if (response.status === 401 || response.status === 403 || /\/(?:login|sso|authserver)/i.test(response.url)) {
                throw new Error("登录已失效，请重新登录教务系统。");
            }
            if (!response.ok) throw new Error(`教务请求失败（HTTP ${response.status}）。`);
            const text = await response.text();
            if (!fields) return new DOMParser().parseFromString(text, "text/html");
            if (/^\s*</.test(text)) throw new Error("教务返回了网页，请重新登录后再试。");
            return JSON.parse(text);
        } catch (error) {
            if (error.name === "AbortError") throw new Error("教务请求超时，请检查网络后重试。");
            if (error.name === "SyntaxError") throw new Error("教务返回的数据格式异常，请重新查询。");
            throw error;
        } finally {
            clearTimeout(timer);
        }
    }

    async function choose(title, labels, initial = 0) {
        const index = await window.shiguangBridgePromise.showSingleSelection(title, JSON.stringify(labels), initial);
        if (index === null) return null;
        if (!Number.isInteger(index) || index < 0 || index >= labels.length) throw new Error("选择项无效。");
        return index;
    }

    async function selectTermField(page, id, title) {
        const select = page.getElementById(id);
        const values = [];
        const labels = [];
        let initial = 0;
        for (const option of select.options) {
            if (!option.value || option.disabled) continue;
            if (option.selected) initial = values.length;
            values.push(option.value);
            const label = textOf(option.text);
            labels.push(id === "xqm" ? `第${label}学期` : label);
        }
        if (!values.length) throw new Error(`教务未提供${title}列表。`);
        const index = await choose(`选择${title}`, labels, initial);
        return index === null ? null : values[index];
    }

    // 班级下拉框包含数千个选项。默认使用教务选中的班级，改查其他班级时先按名称筛选。
    async function selectClass(page) {
        const select = page.getElementById("bh_id");
        if (!select?.options.length) throw new Error("未获取到班级列表，请检查班级课表打印权限。");
        const current = select.selectedOptions[0];
        const defaultName = current?.value ? textOf(current.text) : "";
        let tip = "可直接确认默认班级，也可输入班级名称的一部分查找。";
        let keyword = defaultName;
        while (true) {
            const input = await window.shiguangBridgePromise.showPrompt("查找班级", tip, keyword);
            if (input === null) return null;
            keyword = textOf(input);
            if (defaultName && keyword === defaultName) return current.value;
            const matches = [];
            for (const option of select.options) {
                if (!option.value || !keyword || !option.text.includes(keyword)) continue;
                matches.push(option);
                if (matches.length > 50) break;
            }
            if (matches.length > 0 && matches.length <= 50) {
                const index = await choose("选择班级", matches.map(option => textOf(option.text)));
                return index === null ? null : matches[index].value;
            }
            tip = matches.length ? "匹配的班级超过 50 个，请补充班名。" : "未找到班级，请重新输入班名。";
        }
    }

    async function fetchTimetable(page, term, classId) {
        if (!classId) {
            return request("kbcx/xskbcx_cxXsgrkb.html?gnmkdm=N2151", {
                ...term, kzlx: "ck", xsdm: "", kclbdm: "", kclxdm: ""
            });
        }
        // 打印页先查询目标班级的排课参数，再用同一学期的参数请求预览数据。
        const params = { ...term, bh_id: classId };
        const result = await request("kbdy/bjkbdy_cxBjkbdyTjkbList.html", params);
        if (!Array.isArray(result?.items)) throw new Error("未识别到班级排课数据。");
        if (!result.items.length) return { kbList: [] };
        const row = result.items.find(item => String(item.bh_id) === classId);
        if (!row) throw new Error("该学期未查到所选班级的课表。");
        const { njdm_id, zyh_id, tjkbzdm, tjkbzxsdm } = row;
        return request("kbdy/bjkbdy_cxBjKb.html", {
            ...params, njdm_id, zyh_id, tjkbzdm, tjkbzxsdm,
            zxszjjs: page.getElementById("zxszjjs").checked
        });
    }

    async function fetchConfig(term, lastCourseWeek) {
        const weeks = await request("kbcx/xskbcxZccx_cxZcByXnxq.html?gnmkdm=N2154", term);
        if (!Array.isArray(weeks) || !weeks.length) throw new Error("未获取到所选学期的校历。");
        const first = weeks.find(row => Number(row.zs) === 1);
        const semesterStartDate = first?.rq?.split("/")[0];
        const date = new Date(semesterStartDate + "T00:00:00Z");
        if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== semesterStartDate) {
            throw new Error("校历第 1 周的起始日期无效。");
        }
        let semesterTotalWeeks = lastCourseWeek;
        for (const row of weeks) {
            const week = Number(row.zs);
            if (!Number.isInteger(week) || week < 1) throw new Error("校历周次无效。");
            semesterTotalWeeks = Math.max(semesterTotalWeeks, week);
        }
        return { semesterStartDate, semesterTotalWeeks, firstDayOfWeek: 1, ...durations };
    }

    function parseNumbers(value, unit) {
        const numbers = new Set();
        const isWeek = unit === "周";
        const pattern = isWeek ? /^第?(\d+)(?:-(\d+))?周(?:\(([单双])\))?$/ : /^(\d+)(?:-(\d+))?$/;
        for (const part of textOf(value).split(",")) {
            const match = part.match(pattern);
            if (!match) throw new Error(`无法识别${unit}次“${value}”。`);
            const start = Number(match[1]);
            const end = Number(match[2] || match[1]);
            if (start < 1 || end < start || end > (isWeek ? 53 : winter.length)) {
                throw new Error(`${unit}次超出范围“${value}”。`);
            }
            for (let n = start; n <= end; n++) {
                if (match[3] === "单" && n % 2 === 0) continue;
                if (match[3] === "双" && n % 2 === 1) continue;
                numbers.add(n);
            }
        }
        if (!numbers.size) throw new Error(`未识别到有效${unit}次。`);
        return numbers;
    }

    function parseCourses(rows) {
        const groups = new Map();
        let lastCourseWeek = 0;
        for (const row of rows) {
            const name = textOf(row.kcmc);
            const day = Number(row.xqj);
            if (!name || !Number.isInteger(day) || day < 1 || day > 7) {
                throw new Error("排课记录缺少有效的课程名或星期，请核对教务课表。");
            }
            const sections = parseNumbers(row.jcs, "节");
            const weeks = parseNumbers(row.zcd, "周");
            const course = { name, day, teacher: textOf(row.xm), position: textOf(row.cdmc) };
            const credit = Number.parseFloat(row.xf);
            if (Number.isFinite(credit) && credit >= 0) course.credit = credit;

            // 同一门课可在不同周拆分或连排，先逐周去重，避免把调课扩展到其他周。
            const key = JSON.stringify(course);
            if (!groups.has(key)) groups.set(key, { course, byWeek: new Map() });
            const { byWeek } = groups.get(key);
            for (const week of weeks) {
                lastCourseWeek = Math.max(lastCourseWeek, week);
                if (!byWeek.has(week)) byWeek.set(week, new Set());
                for (const section of sections) byWeek.get(week).add(section);
            }
        }

        const courses = [];
        for (const { course, byWeek } of groups.values()) {
            const ranges = new Map();
            for (const week of [...byWeek.keys()].sort((a, b) => a - b)) {
                const sections = byWeek.get(week);
                for (let number = 1; number <= winter.length; number++) {
                    if (!sections.has(number)) continue;
                    const startSection = number;
                    // 不跨午休和晚饭合并。
                    while (number !== 5 && number !== 9 && sections.has(number + 1)) number++;
                    const key = `${startSection}-${number}`;
                    if (!ranges.has(key)) ranges.set(key, { ...course, startSection, endSection: number, weeks: [] });
                    ranges.get(key).weeks.push(week);
                }
            }
            courses.push(...ranges.values());
        }
        courses.sort((a, b) => a.day - b.day || a.startSection - b.startSection);
        return { courses, lastCourseWeek };
    }

    async function importTerm(data, term) {
        const { courses, lastCourseWeek } = parseCourses(data.kbList);
        const config = await fetchConfig(term, lastCourseWeek);
        const schedule = buildSchedule(config.semesterStartDate, config.semesterTotalWeeks);
        const bridge = window.shiguangBridgePromise;
        let slots = schedule.baseSlots;
        if (!supportsCombo) {
            const index = await choose("当前版本仅支持固定作息",
                ["冬令时（下午 13:30）", "夏令时（下午 14:00）"], slots === summer ? 1 : 0);
            if (index === null) return;
            slots = index === 1 ? summer : winter;
        }
        if (!await bridge.savePresetTimeSlots(JSON.stringify(slots))) throw new Error("基础作息保存失败。");
        if (!await bridge.saveCourseConfig(JSON.stringify(config))) throw new Error("课表配置保存失败。");
        if (!await bridge.saveImportedCourses(JSON.stringify(courses))) throw new Error("课程保存失败。");

        // 组合作息写入成功后，宿主不再允许改写基础节次。
        const fixed = slots === summer ? "固定夏令时" : "固定冬令时";
        let mode = fixed;
        if (supportsCombo) {
            const saved = await bridge.saveComboSchedule(JSON.stringify(schedule.combo)).catch(() => false);
            mode = saved ? "冬夏作息按日期切换" : `自动切换未生效，当前为${fixed}`;
        }
        const extra = data.sjkList?.length ? "，实践安排请另查教务" : "";
        window.shiguangBridge.showToast(`已导入 ${courses.length} 条排课，${mode}${extra}。`);
        window.shiguangBridge.notifyTaskCompletion();
    }

    try {
        if (window.location.hostname !== "tdjw.ntu.edu.cn") throw new Error("请先登录南通大学教务系统，进入教务首页后再点「执行导入」。");
        const mode = await choose("南通大学 · 导入课表", ["个人课表", "班级课表"]);
        if (mode === null) return;

        // 拾光 2.0、2.1 在页面上设置 currentTableId，2.2 起改由宿主管理。
        if (!supportsCombo || Object.prototype.hasOwnProperty.call(window, "currentTableId")) {
            window.shiguangBridge.showToast("当前版本可继续导入，建议将拾光更新到最新版。");
        }

        const page = await request(mode === 0 ? PERSONAL_PAGE : CLASS_PAGE);
        if (!page.getElementById("xnm") || !page.getElementById("xqm")) {
            throw new Error("未获取到学期选项，请确认已登录并有课表查询权限。");
        }
        const classId = mode === 1 ? await selectClass(page) : null;
        if (mode === 1 && classId === null) return;

        // 教务可能默认选中尚未开放的下一学期，不擅自改选其他学期。
        while (true) {
            const xnm = await selectTermField(page, "xnm", "学年");
            if (xnm === null) return;
            const xqm = await selectTermField(page, "xqm", "学期");
            if (xqm === null) return;
            const term = { xnm, xqm };
            const data = await fetchTimetable(page, term, classId);
            if (!Array.isArray(data?.kbList)) throw new Error("未识别到教务课表数据。");
            if (data.kbList.length) {
                await importTerm(data, term);
                return;
            }
            const retry = await window.shiguangBridgePromise.showAlert(
                "暂无排课", "所选学期尚未开放或暂无排课，本地课表未改动。可重选学期，也可取消后再次点「执行导入」。", "重选学期"
            );
            if (!retry) {
                window.shiguangBridge.showToast("已取消导入。");
                return;
            }
        }
    } catch (error) {
        window.shiguangBridge.showToast(`导入失败：${error?.message || String(error)}`);
    }
}

runNtuImport();
