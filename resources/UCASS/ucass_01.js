/* 中国社会科学院大学本科所选学期个人课表 · 拾光 v2 */ (async function () {
    'use strict';
    const timeSlots = [
        '08:00-08:45', '08:50-09:35', '09:45-10:30', '10:35-11:20', '11:25-12:10',
        '13:50-14:35', '14:40-15:25', '15:35-16:20', '16:25-17:10', '17:15-18:00',
        '19:00-19:45', '19:50-20:35', '20:40-21:25'
    ].map((range, i) => {
        const [startTime, endTime] = range.split('-');
        return {number: i + 1, startTime, endTime};
    });

    function weeksOf(tp) {
        const mask = String(tp.classWeek || '').trim();
        if (/^[01]+$/.test(mask)) return [...mask].flatMap((v,i) => v === '1' ? [i+1] : []);
        const text = String(tp.weekDescription || mask).replace(/[第周\s()（）]/g,'');
        const weeks = [];
        for (const part of text.split(/[,，、;；]/)) {
            const m = /^(\d+)(?:[-—~～至](\d+))?([单双])?$/.exec(part);
            if (!m) return [];
            const first = +m[1], last = +(m[2] || m[1]);
            if (first < 1 || last < first || last > 53) return [];
            for (let i=first; i<=last; i++) if (!m[3] || i%2 === Number(m[3]==='单')) weeks.push(i);
        }
        return weeks;
    }

    function parse(data) {
        const list = Array.isArray(data.dateList) ? data.dateList.flatMap(p => Object.values(p.selectCourseList || {}))
            : (data.xkxx || []).flatMap(group => Object.values(group || {}));
        const grouped = new Map();
        let skipped = 0;
        for (const c of list) {
            if (!c || !c.timeAndPlaceList?.length) { skipped++; continue; }
            for (const tp of c.timeAndPlaceList) {
                const name = String(c.courseName || '').trim();
                const teacher = String(c.attendClassTeacher || '').replace(/\*/g,'').trim();
                const position = [tp.campusName,tp.teachingBuildingName,tp.classroomName].filter(Boolean).join('');
                const day = Number(tp.classDay), startSection = Number(tp.classSessions);
                const endSection = startSection + Number(tp.continuingSession) - 1;
                const weeks = weeksOf(tp);
                const validSections = [startSection,endSection].every(Number.isInteger) && startSection>=1 && endSection>=startSection && endSection<=13;
                if (!name || !Number.isInteger(day) || day<1 || day>7 ||
                    (!tp.customTime && !validSections) || !weeks.length || weeks.some(w=>w>53)) {
                    skipped++; continue;
                }
                const course = {name,teacher,position,day,...(tp.customTime || {startSection,endSection})};
                const key = JSON.stringify(course);
                const previous = grouped.get(key)?.weeks || [];
                course.weeks = [...new Set(previous.concat(weeks))].sort((a,b)=>a-b);
                grouped.set(key,course);
            }
        }
        const courses = [...grouped.values()];
        if (!courses.length) throw new Error('未识别到有效排课。请检查学期、周次和节次，或改用离线表格转换。');
        const config = {defaultClassDuration:45, defaultBreakDuration:5, firstDayOfWeek:1};
        const last = Math.max(...courses.map(c=>c.weeks[c.weeks.length-1]));
        if (last>20) config.semesterTotalWeeks = last;
        return {payload:{courses,timeSlots,config}, skipped};
    }

    function parseTable(rows) {
        const head = rows.findIndex(row => row.includes('上课安排') && row.some(x=>/^课程名(称)?$/.test(x)));
        if (head < 0) throw Error('请连同“课程名、上课安排”等表头一起复制。');
        const ni=rows[head].findIndex(x=>/^课程名(称)?$/.test(x)), ai=rows[head].indexOf('上课安排');
        const list=[];
        const pattern=/(?:第)?([\d\s,，、单双周()（）~～至—-]+?周(?:[（(]?[单双]周?[）)]?)?)\s*[,，]\s*(?:星期|周)([1-7一二三四五六日天])\s*[,，]\s*(\d{1,2}[:：]\d{2})\s*(?:-+|—|~|～|至)\s*(\d{1,2}[:：]\d{2})/g;
        const clock=s=>s.replace('：',':').padStart(5,'0');
        for(const row of rows.slice(head+1)) {
            const courseName=row[ni]?.trim(), text=row[ai]?.trim() || '';
            if (!courseName || courseName===rows[head][ni]) continue;
            const matches=Array.from(text.matchAll(pattern));
            const timeAndPlaceList=[];
            let detail='';
            if(!matches.length){list.push({courseName});continue;}
            if(matches.length!==(text.match(/(?:星期|周)[1-7一二三四五六日天]/g)||[]).length) throw Error(courseName+' 有未识别的时段，请核对。');
            // 多段时间共用末尾地点和教师，逆序读取，遇到各自的地点时更新。
            for(let i=matches.length-1;i>=0;i--){
                const m=matches[i];
                detail=text.slice(m.index+m[0].length,matches[i+1]?.index).replace(/^[\s;；,，]+|[\s;；,，]+$/g,'') || detail;
                const [classroomName,...teachers]=detail.split(/\s+/);
                const customStartTime=clock(m[3]), customEndTime=clock(m[4]);
                if (![customStartTime,customEndTime].every(t=>/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(t)) || customEndTime<=customStartTime)
                    throw Error(courseName+' 的上课时间无效。');
                const start=timeSlots.find(s=>s.startTime===customStartTime);
                const end=timeSlots.find(s=>s.endTime===customEndTime);
                const timing=start && end ? {classSessions:start.number,continuingSession:end.number-start.number+1}
                    : {customTime:{isCustomTime:true,customStartTime,customEndTime}};
                const classDay=Number(m[2]) || ' 一二三四五六日'.indexOf(m[2].replace('天','日'));
                const tp={classDay,...timing,
                    weekDescription:m[1].trim().replace(/--+/g,'-'),classroomName};
                if(!weeksOf(tp).length) throw Error(courseName+' 的周次无法识别。');
                timeAndPlaceList.unshift({courseName,attendClassTeacher:teachers.join('、'),timeAndPlaceList:[tp]});
            }
            list.push(...timeAndPlaceList);
        }
        return parse({dateList:[{selectCourseList:list}]});
    }

    async function load() {
        if (window.location.hostname === 'ut.ucass.edu.cn') {
            const path = '/Student/CourseTimetable/MyCourseTimeTable.aspx';
            async function request(body) {
                const controller = new AbortController();
                const timer = setTimeout(()=>controller.abort(), 15000);
                try {
                    const response = await fetch(path, {
                        method: body ? 'POST' : 'GET', body, credentials:'same-origin',
                        mode:'same-origin', signal:controller.signal
                    });
                    if (!response.ok) throw Error(`课表查询失败（${response.status}），请重新登录新本科教务。`);
                    const doc = new DOMParser().parseFromString(await response.text(),'text/html');
                    const select = doc.querySelector('select#ddlSemester');
                    if (!select?.options.length) throw Error('未找到学期列表，请确认已登录新本科教务。');
                    return {doc, select};
                } catch (e) {
                    if (e.name==='AbortError') throw Error('查询超时，请检查校园网或 VPN 后重试。');
                    throw e;
                } finally {clearTimeout(timer);}
            }
            let {doc, select} = await request();
            const labels = Array.from(select.options,o=>o.text.trim());
            const current = select.selectedIndex;
            let index;
            if (bridge) {
                index = await bridge.showSingleSelection('选择导入学期',JSON.stringify(labels),current);
            } else {
                const answer = window.prompt('输入学期序号\n'+labels.map((x,i)=>`${i+1}. ${x}`).join('\n'),String(current+1));
                if (answer===null) return null;
                index = Number(answer)-1;
            }
            if (index==null || index===-1) return null;
            if (!Number.isInteger(index) || !labels[index]) throw Error('学期序号无效。');
            const semester = labels[index];
            if (index!==current) {
                const submit = doc.querySelector('#btnConfirm');
                if (!submit?.name || !select.form || submit.form!==select.form) throw Error('学校课表查询表单已变化，已停止导入。');
                select.selectedIndex = index;
                const value = select.value;
                const body = new URLSearchParams(new FormData(select.form));
                body.set(submit.name,submit.value);
                ({doc,select} = await request(body));
                if (select.value!==value || select.options[select.selectedIndex]?.text.trim()!==semester)
                    throw Error('教务系统返回的学期与所选学期不一致，已停止导入。');
            }
            for (const table of doc.querySelectorAll('table')) {
                const rows = Array.from(table.rows,r=>Array.from(r.cells,c=>c.textContent.replace(/\s+/g,' ').trim()));
                if (rows.some(row=>row.includes('上课安排') && row.some(x=>/^课程名(称)?$/.test(x))) && rows.length>1)
                    return {...parseTable(rows),semester};
            }
            throw Error(`${semester} 暂未查到课表，请换一个学期或稍后重试。`);
        }
        const pages=[window];
        for(const page of pages){
            let doc;
            try {doc=page.document;} catch {continue;}
            if(!doc || !/(^|\.)ucass\.edu\.cn$/i.test(page.location.hostname)) continue;
            for(const frame of doc.querySelectorAll('iframe,frame')) {
                if(frame.contentWindow && frame.getClientRects().length && !pages.includes(frame.contentWindow)) pages.push(frame.contentWindow);
            }
            for(const table of doc.querySelectorAll('table')) {
                if(!table.getClientRects().length) continue;
                const rows=Array.from(table.rows,r=>Array.from(r.cells,c=>c.innerText.trim()));
                if(rows.some(row=>row.includes('上课安排') && row.some(x=>/^课程名(称)?$/.test(x)))) return parseTable(rows);
            }
            const text=doc.body?.innerText || '';
            if(/课程名(?:称)?\t课序号\t上课安排/.test(text)) return parseTable(text.split(/\r?\n/).map(line=>line.split('\t').map(x=>x.trim())));
        }
        throw Error('请在校园门户进入“新本科教务”，到达教务首页后再点导入。');
    }

    const bridge = window.shiguangBridgePromise;
    try {
        const result = await load();
        if (!result) return;
        const {payload,skipped,semester='当前列表'} = result;
        const {courses,config,timeSlots:slots} = payload;
        const summary = `${semester}\n共 ${courses.length} 条排课，含 13 节作息。跳过 ${skipped} 条未排课或格式异常的记录。\n` +
            courses.filter(c=>c.isCustomTime).map(c=>`自定义时间：${c.name} ${c.customStartTime}–${c.customEndTime}\n`).join('') +
            [...new Set(courses.map(c=>c.name))].join('、') + '\n请核对课程，导入后按校历设置第一周。';
        if (!bridge) {
            if (!window.confirm(summary)) return;
            const link = document.createElement('a');
            link.href = URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));
            link.download = `UCASS-${semester}.json`;
            link.click();
            setTimeout(()=>URL.revokeObjectURL(link.href),10000);
            return;
        }
        if (!await bridge.showAlert('中国社会科学院大学 · 所选学期',summary,'确认导入')) return;
        for (const [action,value] of [['saveCourseConfig',config],['savePresetTimeSlots',slots],['saveImportedCourses',courses]]) {
            if (await bridge[action](JSON.stringify(value)) !== true) throw new Error('保存失败，请检查课表设置后重试。');
        }
        window.shiguangBridge.notifyTaskCompletion();
    } catch (error) {
        if (bridge) await bridge.showAlert('未完成导入',error.message,'知道了');
        else window.alert(error.message);
    }
})();
