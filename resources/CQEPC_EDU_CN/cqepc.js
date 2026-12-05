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
    const basePath = "/jwglxt/kbcx/";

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
        return { start: first, end, step: parity ? 2 : 1 };
    }

    /** @param {string} expression */
    function parseWeeks(expression) {
        // 全角字符、空白和列表分隔符先统一，再按同一语法解析所有片段。
        const normalized = expression.normalize("NFKC").replace(/\s/g, "").replace(/[、;]/g, ",");
        const ranges = normalized.split(",").map(parseWeekRange);
        const weeks = new Set();

        for (const { start, end, step } of ranges) {
            for (let week = start; week <= end; week += step) weeks.add(week);
        }

        return [...weeks].sort((a, b) => a - b);
    }

    function parseCourses(data) {
        if (!data || !Array.isArray(data.kbList)) {
            throw new Error("未获取到课表数据，请确认已登录教务系统。");
        }

        return data.kbList.map((item, index) => {
            // 沿用旧适配器的课程名清理规则，去掉调课标记和装饰符号。
            const name = String(item.kcmc || "")
                .replace(/【[^】]*】|\[[^\]]*\]/g, "")
                .replace(/[★☆〇■◆\p{So}\p{Cn}]/gu, "")
                .replace(/\s+/g, " ").trim();
            const day = Number(item.xqj);
            const sections = String(item.jcs || "").trim().match(/^(\d+)(?:-(\d+))?$/);
            const startSection = sections ? Number(sections[1]) : 0;
            const endSection = sections ? Number(sections[2] || sections[1]) : 0;
            const weeks = parseWeeks(String(item.zcd || ""));

            if (!name || !Number.isInteger(day) || day < 1 || day > 7 ||
                startSection < 1 || endSection < startSection || !weeks.length) {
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

    /** @param {Document} source */
    function readSemester(source) {
        /** @param {string} selector */
        function readValue(selector) {
            const element = /** @type {HTMLInputElement | HTMLSelectElement | null} */ (source.querySelector(selector));
            return element ? element.value.trim() : "";
        }

        const year = readValue("#xnm");
        const semester = readValue("#xqm");
        if (/^\d{4}$/.test(year) && /^\d+$/.test(semester)) {
            return { year, semester };
        }

        const combined = readValue("#xnxqid").match(/^(\d{4})-(\d+)$/);
        return combined ? { year: combined[1], semester: combined[2] } : null;
    }

    /** @param {string} path @param {RequestInit} [options] */
    async function request(path, options = {}) {
        const response = await fetch(basePath + path, { ...options, credentials: "include" });
        if (!response.ok) throw new Error(`教务系统请求失败（HTTP ${response.status}）。`);
        return response;
    }

    try {
        if (window.location.hostname !== "jwxt.cqepc.edu.cn") {
            throw new Error("请先登录重庆电力高等专科学校教务系统，进入课表页面后再导入。");
        }

        let selection = readSemester(document);
        if (!selection) {
            const response = await request("xskbcx_cxXskbcxIndex.html?gnmkdm=N2151&layout=default");
            const page = new DOMParser().parseFromString(await response.text(), "text/html");
            selection = readSemester(page);
        }
        if (!selection) throw new Error("未读到学年学期，请进入课表页面选择学年学期后再导入。");

        const response = await request("xskbcx_cxXsgrkb.html?gnmkdm=N2151", {
            method: "POST",
            headers: {
                "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
                "X-Requested-With": "XMLHttpRequest"
            },
            body: new URLSearchParams({
                xnm: selection.year,
                xqm: selection.semester,
                kzlx: "ck",
                xsdm: ""
            }).toString()
        });
        const data = await response.json().catch(() => {
            throw new Error("教务系统返回的不是课表数据，请确认登录状态后重试。");
        });
        const courses = parseCourses(data);
        if (!courses.length) throw new Error("当前学期没有可导入的课程。");

        await window.shiguangBridgePromise.saveImportedCourses(JSON.stringify(courses));
        window.shiguangBridge.showToast(`课程导入成功，共导入 ${courses.length} 条课程。`);
        window.shiguangBridge.notifyTaskCompletion();
    } catch (error) {
        window.shiguangBridge.showToast(`导入失败：${error.message}`);
    }
})();
