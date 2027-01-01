// 广东理工职业学院(gdpi.edu.cn) 拾光课程表适配脚本
// 基于正方教务 v9 接口适配（教学管理信息服务平台，根路径部署）
// 教务系统：https://jwgl.gdpi.edu.cn/
// 学校已关闭教务本地密码登录，请先通过服务大厅进入「理工教务管理系统」后再导入。

/**
 * 教务系统基础地址（正方 v9，部署在根路径，不带 /jwglxt）
 */
const BASE_URL = "https://jwgl.gdpi.edu.cn";

/**
 * 学校作息时间表（教务作息接口无数据时使用）
 * 上午 08:40 开始，每节 40 分钟；晚上第 9 节 18:30 开始，第 10 节 19:50 开始
 */
const FALLBACK_TIME_SLOTS = [
    { number: 1, startTime: "08:40", endTime: "09:20" },
    { number: 2, startTime: "09:30", endTime: "10:10" },
    { number: 3, startTime: "10:25", endTime: "11:05" },
    { number: 4, startTime: "11:15", endTime: "11:55" },
    { number: 5, startTime: "14:30", endTime: "15:10" },
    { number: 6, startTime: "15:20", endTime: "16:00" },
    { number: 7, startTime: "16:15", endTime: "16:55" },
    { number: 8, startTime: "17:05", endTime: "17:45" },
    { number: 9, startTime: "18:30", endTime: "19:10" },
    { number: 10, startTime: "19:50", endTime: "20:30" }
];

/**
 * 教务页面会改写 Array.prototype.filter / String.prototype.trim 等原生方法，
 * 这里统一用不依赖被改写方法的方式处理字符串与数组。
 */
function safeTrim(value) {
    return String(value == null ? '' : value).replace(/^\s+|\s+$/g, '');
}

/**
 * 合并连续节次、完全重复记录，并合并同节次的周次
 */
function mergeAndDistinctCourses(courses) {
    if (!Array.isArray(courses) || courses.length <= 1) return courses;

    const list = courses.map(c => ({
        ...c,
        name: c.name || '',
        teacher: c.teacher || '',
        position: c.position || '',
        weeks: Array.isArray(c.weeks) ? [...c.weeks].sort((a, b) => a - b) : []
    }));

    list.sort((a, b) => {
        return a.name.localeCompare(b.name) ||
            a.teacher.localeCompare(b.teacher) ||
            a.position.localeCompare(b.position) ||
            (a.day || 0) - (b.day || 0) ||
            a.weeks.join(',').localeCompare(b.weeks.join(',')) ||
            (a.startSection || 0) - (b.startSection || 0);
    });

    const step1Merged = [];
    let current = list[0];

    for (let i = 1; i < list.length; i++) {
        const next = list[i];
        const isSameCourseAndWeeks =
            current.name === next.name &&
            current.teacher === next.teacher &&
            current.position === next.position &&
            current.day === next.day &&
            current.weeks.join(',') === next.weeks.join(',');

        const isContinuous = current.endSection + 1 === next.startSection;
        const isDuplicate = current.startSection === next.startSection && current.endSection === next.endSection;

        if (isSameCourseAndWeeks && isContinuous) {
            current.endSection = next.endSection;
        } else if (isSameCourseAndWeeks && isDuplicate) {
            continue;
        } else {
            step1Merged.push(current);
            current = next;
        }
    }
    step1Merged.push(current);

    step1Merged.sort((a, b) => {
        return a.name.localeCompare(b.name) ||
            a.teacher.localeCompare(b.teacher) ||
            a.position.localeCompare(b.position) ||
            (a.day || 0) - (b.day || 0) ||
            (a.startSection || 0) - (b.startSection || 0) ||
            (a.endSection || 0) - (b.endSection || 0);
    });

    const step2Merged = [];
    let cur = step1Merged[0];

    for (let i = 1; i < step1Merged.length; i++) {
        const nxt = step1Merged[i];
        const isSameCourseAndSection =
            cur.name === nxt.name &&
            cur.teacher === nxt.teacher &&
            cur.position === nxt.position &&
            cur.day === nxt.day &&
            cur.startSection === nxt.startSection &&
            cur.endSection === nxt.endSection;

        if (isSameCourseAndSection) {
            cur.weeks = Array.from(new Set([...cur.weeks, ...nxt.weeks])).sort((a, b) => a - b);
        } else {
            step2Merged.push(cur);
            cur = nxt;
        }
    }
    step2Merged.push(cur);

    return step2Merged;
}

/**
 * 解析周次字符串，处理单双周和多段周次，如 "5-7周(单),8-18周"
 */
function parseWeeks(weekStr) {
    if (!weekStr) return [];

    const cleaned = String(weekStr)
        .replace(/周数[:：]/g, '')
        .replace(/第/g, '')
        .replace(/周/g, '')
        .replace(/共\s*\d+\s*.*$/g, '');

    const segments = cleaned.split(/[,，、;；]/);
    const weeks = [];
    const segRegex = /(\d+)(?:\s*[-~]\s*(\d+))?\s*(?:[（(]?\s*([单双])\s*周?\s*[)）]?)?/g;

    for (const seg of segments) {
        const s = safeTrim(seg);
        if (!s) continue;
        segRegex.lastIndex = 0;
        let m;
        while ((m = segRegex.exec(s)) !== null) {
            if (m[0] === '') {
                segRegex.lastIndex++;
                continue;
            }
            const start = parseInt(m[1], 10);
            const end = m[2] ? parseInt(m[2], 10) : start;
            const flagStr = m[3] || '';
            let flag = 0;
            if (flagStr.includes('单')) flag = 1;
            else if (flagStr.includes('双')) flag = 2;

            for (let w = start; w <= end; w++) {
                if (flag === 1 && w % 2 === 0) continue;
                if (flag === 2 && w % 2 !== 0) continue;
                weeks.push(w);
            }
        }
    }

    return [...new Set(weeks)].sort((a, b) => a - b);
}

/**
 * 解析节次字符串，如 "1-2"、"3,4"、"9-10"
 */
function parseSections(jcs) {
    const text = String(jcs || '').replace(/节/g, '');
    const matches = text.match(/\d+/g) || [];
    const nums = [];
    for (let i = 0; i < matches.length; i++) {
        const value = Number(matches[i]);
        if (!Number.isNaN(value) && value > 0) nums.push(value);
    }
    if (nums.length === 0) return [];
    let start = nums[0];
    let end = nums[0];
    for (let i = 1; i < nums.length; i++) {
        if (nums[i] < start) start = nums[i];
        if (nums[i] > end) end = nums[i];
    }
    return [start, end];
}

/**
 * 解析课表接口返回的 JSON 数据
 */
function parseJsonData(jsonData) {
    if (!jsonData || !Array.isArray(jsonData.kbList)) {
        return [];
    }

    const initialCourseList = [];
    for (const rawCourse of jsonData.kbList) {
        if (!rawCourse.kcmc || !rawCourse.xqj || !rawCourse.jcs || !rawCourse.zcd) {
            continue;
        }
        const weeksArray = parseWeeks(rawCourse.zcd);
        if (weeksArray.length === 0) continue;

        const sections = parseSections(rawCourse.jcs);
        const day = Number(rawCourse.xqj);
        if (sections.length !== 2 || isNaN(day) || day < 1 || day > 7) continue;

        initialCourseList.push({
            name: safeTrim(rawCourse.kcmc),
            teacher: safeTrim(rawCourse.xm || ''),
            position: safeTrim(rawCourse.cdmc || ''),
            day: day,
            startSection: sections[0],
            endSection: sections[1],
            weeks: weeksArray
        });
    }

    return mergeAndDistinctCourses(initialCourseList);
}

async function promptUserToStart() {
    return await window.shiguangBridgePromise.showAlert(
        "广东理工职业学院课表导入",
        "导入前请确保您已通过服务大厅进入教务系统，并保持登录状态",
        "好的，开始导入"
    );
}

/**
 * 从课表页读取学年学期选项（学年取选中项前后各 2 年，共 5 个）
 */
async function fetchAcademicOptions() {
    const url = `${BASE_URL}/kbcx/xskbcx_cxXskbcxIndex.html?gnmkdm=N2151`;

    try {
        const response = await fetch(url, {
            method: "GET",
            credentials: "include"
        });
        if (!response.ok) return null;

        const htmlText = await response.text();
        const parser = new DOMParser();
        const doc = parser.parseFromString(htmlText, "text/html");

        const allYearOptions = [];
        const yearNodes = doc.querySelectorAll("#xnm option");
        for (let i = 0; i < yearNodes.length; i++) {
            const opt = yearNodes[i];
            if (opt.value === "") continue;
            allYearOptions.push({
                value: opt.value,
                text: safeTrim(opt.textContent),
                selected: opt.selected
            });
        }

        const semesterOptions = [];
        const semesterNodes = doc.querySelectorAll("#xqm option");
        for (let i = 0; i < semesterNodes.length; i++) {
            const opt = semesterNodes[i];
            if (opt.value === "") continue;
            semesterOptions.push({
                value: opt.value,
                text: safeTrim(opt.textContent),
                selected: opt.selected
            });
        }

        if (allYearOptions.length === 0 || semesterOptions.length === 0) {
            return null;
        }

        const selectedIndex = allYearOptions.findIndex(opt => opt.selected);
        const defaultSemesterIndex = semesterOptions.findIndex(opt => opt.selected);

        if (selectedIndex === -1) {
            return {
                yearOptions: allYearOptions.slice(0, 5),
                semesterOptions,
                defaultYearIndex: 0,
                defaultSemesterIndex: defaultSemesterIndex !== -1 ? defaultSemesterIndex : 0
            };
        }

        const start = Math.max(0, selectedIndex - 2);
        const end = Math.min(allYearOptions.length, selectedIndex + 3);
        return {
            yearOptions: allYearOptions.slice(start, end),
            semesterOptions,
            defaultYearIndex: selectedIndex - start,
            defaultSemesterIndex: defaultSemesterIndex !== -1 ? defaultSemesterIndex : 0
        };
    } catch (e) {
        return null;
    }
}

/**
 * 提示用户选择学年和学期
 */
async function selectAcademicYearAndSemester() {
    const optionsData = await fetchAcademicOptions();
    if (!optionsData) {
        window.shiguangBridge.showToast("从教务系统读取学年学期失败，请确保已登录教务系统。");
        return null;
    }

    const { yearOptions, semesterOptions, defaultYearIndex, defaultSemesterIndex } = optionsData;

    const yearIndex = await window.shiguangBridgePromise.showSingleSelection(
        "选择学年",
        JSON.stringify(yearOptions.map(item => item.text)),
        defaultYearIndex
    );
    if (yearIndex === null || yearIndex === -1) return null;
    const selectedYearCode = yearOptions[yearIndex].value;

    const semesterIndex = await window.shiguangBridgePromise.showSingleSelection(
        "选择学期",
        JSON.stringify(semesterOptions.map(item => item.text)),
        defaultSemesterIndex
    );
    if (semesterIndex === null || semesterIndex === -1) return null;
    const selectedSemesterCode = semesterOptions[semesterIndex].value;

    return {
        academicYear: selectedYearCode,
        semesterCode: selectedSemesterCode
    };
}

/**
 * 获取学期开学日期与总周数（校历）
 */
async function fetchSemesterCalendar(academicYear, semesterCode) {
    const url = `${BASE_URL}/kbcx/xskbcxZccx_cxZcByXnxq.html?gnmkdm=N2154`;
    const requestBody = `xnm=${academicYear}&xqm=${semesterCode}`;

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
        if (!response.ok) return { startDate: null, weekCount: null };

        const json = await response.json();
        if (!Array.isArray(json) || json.length === 0) {
            return { startDate: null, weekCount: null };
        }

        const firstWeekObj = json.find(item => String(item.zs) === "1" || String(item.zsmc) === "1") || json[0];
        let startDate = null;
        if (firstWeekObj.rq) {
            const startDateStr = String(firstWeekObj.rq).split('/')[0];
            if (/^\d{4}-\d{2}-\d{2}$/.test(startDateStr)) startDate = startDateStr;
        }
        if (!startDate && firstWeekObj.zcrq) {
            const match = String(firstWeekObj.zcrq).match(/(\d{4}-\d{2}-\d{2})/);
            if (match) startDate = match[1];
        }
        if (!startDate && firstWeekObj.ksrq) {
            const match = String(firstWeekObj.ksrq).match(/(\d{4}-\d{2}-\d{2})/);
            if (match) startDate = match[1];
        }
        return { startDate: startDate, weekCount: json.length };
    } catch (e) {
        return { startDate: null, weekCount: null };
    }
}

/**
 * 尝试从教务获取作息时间表；学校未配置时返回 null，使用内置作息
 */
async function fetchTimeSlots(academicYear, semesterCode) {
    const url = `${BASE_URL}/jzgl/skxxMobile_cxRsdjc.html?gnmkdm=N2154`;
    const requestBody = `xnm=${academicYear}&xqm=${semesterCode}&xqh_id=1`;

    try {
        const response = await fetch(url, {
            method: "POST",
            headers: {
                "accept": "*/*",
                "content-type": "application/x-www-form-urlencoded;charset=UTF-8",
                "x-requested-with": "XMLHttpRequest"
            },
            body: requestBody,
            credentials: "include"
        });
        if (!response.ok) return null;

        const json = await response.json();
        if (!Array.isArray(json) || json.length === 0) return null;

        const seen = {};
        const timeSlots = [];
        for (const item of json) {
            if (!item || !item.jcmc || !item.qssj || !item.jssj) continue;
            const num = Number(item.jcmc);
            if (isNaN(num) || seen[num]) continue;
            seen[num] = true;
            timeSlots.push({
                number: num,
                startTime: String(item.qssj).substring(0, 5),
                endTime: String(item.jssj).substring(0, 5)
            });
        }
        timeSlots.sort((a, b) => a.number - b.number);
        return timeSlots.length > 0 ? timeSlots : null;
    } catch (e) {
        return null;
    }
}

/**
 * 请求并解析课程数据
 */
async function fetchAndParseCourses(academicYear, semesterCode) {
    const requestBody = `xnm=${academicYear}&xqm=${semesterCode}&kzlx=ck&xsdm=&kclbdm=`;
    const targetUrl = `${BASE_URL}/kbcx/xskbcx_cxXsgrkb.html?gnmkdm=N2151`;

    const [courseResponse, calendar, fetchedTimeSlots] = await Promise.all([
        fetch(targetUrl, {
            method: "POST",
            headers: {
                "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
                "x-requested-with": "XMLHttpRequest"
            },
            body: requestBody,
            credentials: "include"
        }),
        fetchSemesterCalendar(academicYear, semesterCode),
        fetchTimeSlots(academicYear, semesterCode)
    ]);

    try {
        if (courseResponse.ok) {
            const jsonText = await courseResponse.text();
            const jsonData = JSON.parse(jsonText);
            if (jsonData && jsonData.kbList) {
                const parsedCourses = parseJsonData(jsonData);
                if (parsedCourses.length > 0) {
                    const maxWeek = parsedCourses.reduce((max, c) => Math.max(max, c.weeks[c.weeks.length - 1] || 0), 0);
                    const totalWeeks = calendar.weekCount && calendar.weekCount > 0
                        ? calendar.weekCount
                        : Math.max(1, maxWeek);
                    return {
                        courses: parsedCourses,
                        config: {
                            semesterStartDate: calendar.startDate,
                            semesterTotalWeeks: Math.min(60, totalWeeks),
                            defaultClassDuration: 40,
                            defaultBreakDuration: 10,
                            firstDayOfWeek: 1
                        },
                        timeSlots: fetchedTimeSlots
                    };
                }
            }
        }
    } catch (e) {
        // 解析失败按无数据处理
    }

    window.shiguangBridge.showToast("未能获取课表数据，请检查网络环境或登录状态。");
    return null;
}

async function saveCourses(parsedCourses) {
    try {
        await window.shiguangBridgePromise.saveImportedCourses(JSON.stringify(parsedCourses));
        return true;
    } catch (error) {
        window.shiguangBridge.showToast(`课程保存失败: ${error.message}`);
        return false;
    }
}

async function importPresetTimeSlots(timeSlots) {
    const finalTimeSlots = timeSlots && timeSlots.length > 0 ? timeSlots : FALLBACK_TIME_SLOTS;
    try {
        await window.shiguangBridgePromise.savePresetTimeSlots(JSON.stringify(finalTimeSlots));
    } catch (error) {
        window.shiguangBridge.showToast("导入时间段失败: " + error.message);
    }
}

async function runImportFlow() {
    const alertConfirmed = await promptUserToStart();
    if (!alertConfirmed) {
        window.shiguangBridge.showToast("用户取消了导入。");
        return;
    }

    const selection = await selectAcademicYearAndSemester();
    if (!selection) {
        window.shiguangBridge.showToast("未选择学年学期，导入流程终止。");
        return;
    }

    const { academicYear, semesterCode } = selection;
    const result = await fetchAndParseCourses(academicYear, semesterCode);
    if (result === null) {
        return;
    }

    const { courses, config, timeSlots } = result;

    await importPresetTimeSlots(timeSlots);

    try {
        await window.shiguangBridgePromise.saveCourseConfig(JSON.stringify(config));
    } catch (error) {
        window.shiguangBridge.showToast(`课表配置保存失败: ${error.message}`);
    }

    const saveResult = await saveCourses(courses);
    if (!saveResult) {
        return;
    }

    window.shiguangBridge.showToast(`课程导入成功，共导入 ${courses.length} 门课程！`);
    window.shiguangBridge.notifyTaskCompletion();
}

runImportFlow();
