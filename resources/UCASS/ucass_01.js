// 中国社会科学院大学 · 本科教务
const bridge = window.shiguangBridgePromise;
const timeSlots = [
    '08:00-08:45', '08:50-09:35', '09:45-10:30', '10:35-11:20', '11:25-12:10',
    '13:50-14:35', '14:40-15:25', '15:35-16:20', '16:25-17:10', '17:15-18:00',
    '19:00-19:45', '19:50-20:35', '20:40-21:25'
].map((range, i) => {
    const [startTime, endTime] = range.split('-');
    return { number: i + 1, startTime, endTime };
});

async function query(body) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
        const response = await fetch('/Student/CourseTimetable/MyCourseTimeTable.aspx', {
            method: body ? 'POST' : 'GET', body, mode: 'same-origin', signal: controller.signal
        });
        if (!response.ok) throw Error(`查询课表失败（${response.status}）`);
        const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
        const select = doc.querySelector('#ddlSemester');
        if (!select?.options.length) throw Error('请重新登录本科教务后再导入。');
        return { doc, select };
    } finally {
        clearTimeout(timer);
    }
}

function parseWeeks(text) {
    const weeks = [];
    for (const part of text.replace(/[第周\s()（）]/g, '').split(/[,，、]/)) {
        const match = /^(\d+)(?:(?:-+|[—~～至])(\d+))?([单双])?$/.exec(part);
        if (!match) throw Error(`无法识别周次：${text}`);
        const first = Number(match[1]), last = Number(match[2] || match[1]);
        if (first < 1 || last < first || last > 53) throw Error(`周次范围无效：${text}`);
        for (let week = first; week <= last; week++) {
            if (!match[3] || week % 2 === (match[3] === '单' ? 1 : 0)) weeks.push(week);
        }
    }
    if (!weeks.length) throw Error(`没有有效上课周次：${text}`);
    return weeks;
}

function parseTime(from, to) {
    const customStartTime = from.replace('：', ':').padStart(5, '0');
    const customEndTime = to.replace('：', ':').padStart(5, '0');
    const valid = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    if (!valid.test(customStartTime) || !valid.test(customEndTime) || customStartTime >= customEndTime)
        throw Error(`上课时间无效：${from}–${to}`);
    const start = timeSlots.find(t => t.startTime === customStartTime);
    const end = timeSlots.find(t => t.endTime === customEndTime);
    // 部分晚课上至 22:15，按实际时间保留。
    return start && end ? { startSection: start.number, endSection: end.number }
        : { isCustomTime: true, customStartTime, customEndTime };
}

function parseTable(doc) {
    const header = Array.from(doc.querySelectorAll('tr')).find(row =>
        Array.from(row.cells).some(cell => cell.textContent.trim() === '上课安排'));
    if (!header) throw Error('所选学期暂无课表，请核对学期。');
    const columns = Array.from(header.cells, cell => cell.textContent.trim());
    const nameIndex = columns.findIndex(x => /^课程名(称)?$/.test(x));
    const timeIndex = columns.indexOf('上课安排');
    if (nameIndex < 0) throw Error('未找到课程名列。');
    const courses = new Map();
    const skipped = [];
    const pattern = /([第\d,，、单双周()（）~～至—\s-]+?周(?:[（(]?[单双]周?[）)]?)?)\s*[,，]\s*(?:星期|周)([1-7一二三四五六日天])\s*[,，]\s*(\d{1,2}[:：]\d{2})\s*(?:-+|[—~～至])\s*(\d{1,2}[:：]\d{2})(?!\d)/g;
    for (const row of Array.from(header.closest('table').rows).slice(header.rowIndex + 1)) {
        const name = row.cells[nameIndex]?.textContent.trim();
        const text = row.cells[timeIndex]?.textContent.trim() || '';
        if (!name || name === columns[nameIndex]) continue;
        const matches = Array.from(text.matchAll(pattern));
        // 只统计星期字段，避免将“周一鸣”等姓名当成排课。
        const dayFields = text.match(/(?:星期|周)[1-7一二三四五六日天](?=\s*[,，])/g) || [];
        if (!matches.length || matches.length !== dayFields.length) {
            skipped.push(`${name}（${text && !/^(待定|未排课|暂无|无)$/.test(text) ? '时段不完整' : '未排课'}）`);
            continue;
        }
        // 整行校验后再合并，避免只导入一门课的部分时段。
        let periods;
        try {
            periods = matches.map(m => ({ weeks: parseWeeks(m[1]), time: parseTime(m[3], m[4]) }));
        } catch (error) {
            skipped.push(`${name}（${error.message}）`);
            continue;
        }
        // 同一行多个时段可能仅在最后标注地点和教师，倒序继承。
        const details = matches.map((m, i) => text.slice(m.index + m[0].length, matches[i + 1]?.index).replace(/^[\s;；,，]+|[\s;；,，]+$/g, ''));
        for (let i = details.length - 2; i >= 0; i--) if (!details[i]) details[i] = details[i + 1];
        for (const [i, m] of matches.entries()) {
            const teachers = details[i].split(/\s+/);
            let position = teachers.shift();
            if (/^[A-Za-z]?\d+(?:[-–]\d+)?[A-Za-z]?(?:室|机房)?$/.test(teachers[0])) position += ' ' + teachers.shift();
            const day = Number(m[2]) || ' 一二三四五六日'.indexOf(m[2].replace('天', '日'));
            const course = { name, teacher: teachers.join('、').replace(/\*/g, ''), position, day, ...periods[i].time };
            const key = JSON.stringify(course);
            const weeks = [...(courses.get(key)?.weeks || []), ...periods[i].weeks];
            course.weeks = [...new Set(weeks)].sort((a, b) => a - b);
            courses.set(key, course);
        }
    }
    if (!courses.size) throw Error(['所选学期暂无有效排课。', ...skipped].join('\n'));
    return { courses: [...courses.values()], skipped };
}

async function runImportFlow() {
    if (location.hostname !== 'ut.ucass.edu.cn') throw Error('请进入本科教务首页后再点导入。');
    let { doc, select } = await query();
    const labels = Array.from(select.options, o => o.text.trim());
    const index = await bridge.showSingleSelection('选择导入学期', JSON.stringify(labels), select.selectedIndex);
    if (index == null || index < 0) return;
    if (index !== select.selectedIndex) {
        // 复用教务页面的表单字段，提交所选学期。
        select.selectedIndex = index;
        const value = select.value;
        const submit = doc.querySelector('#btnConfirm');
        const body = new URLSearchParams(new FormData(select.form));
        body.set(submit.name, submit.value);
        ({ doc, select } = await query(body));
        if (select.value !== value || select.selectedOptions[0]?.text.trim() !== labels[index])
            throw Error('返回的学期与所选学期不一致，已停止导入。');
    }
    const { courses, skipped } = parseTable(doc);
    const summary = [labels[index], `${new Set(courses.map(c => c.name)).size} 门课程，${courses.length} 个上课时段，内置作息表。`,
        ...courses.filter(c => c.isCustomTime).map(c => `${c.name} ${c.customStartTime}–${c.customEndTime}`),
        '导入后请按校历设置第一周。'];
    if (skipped.length) summary.push(`以下 ${skipped.length} 条记录未导入`, ...skipped);
    if (!await bridge.showAlert('中国社会科学院大学', summary.join('\n'), skipped.length ? '仅导入已识别课程' : '确认导入')) return;
    const config = { defaultClassDuration: 45, defaultBreakDuration: 5, firstDayOfWeek: 1 };
    const lastWeek = Math.max(...courses.map(c => c.weeks[c.weeks.length - 1]));
    if (lastWeek > 20) config.semesterTotalWeeks = lastWeek;
    for (const [action, data] of [['saveCourseConfig', config], ['savePresetTimeSlots', timeSlots], ['saveImportedCourses', courses]]) {
        if (!await bridge[action](JSON.stringify(data))) throw Error('保存失败，请检查课表设置。');
    }
    window.shiguangBridge.notifyTaskCompletion();
}

runImportFlow().catch(error => {
    return bridge.showAlert('未完成导入', error.name === 'AbortError' ? '查询超时，请检查校园网或 VPN。' : error.message, '知道了');
});
