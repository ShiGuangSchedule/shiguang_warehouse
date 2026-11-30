// 伊犁师范大学(jwgl.ylnu.edu.cn) 拾光课程表适配脚本
// 强智教务 2020 后版本（jsxsd），登录入口为 authserver.ylnu.edu.cn 统一认证。
// 出现问题请提交 issue / PR 反馈。

const BASE_URL = "https://jwgl.ylnu.edu.cn";
const URL_CALENDAR = `${BASE_URL}/jsxsd/jxzl/jxzl_query`;    // 教学周历：学期列表 + 开学日期 + 最大周次
const URL_COURSE = `${BASE_URL}/jsxsd/xskb/xskb_list.do`;    // 学期理论课表

const WEEKDAY_LABELS = ["星期一", "星期二", "星期三", "星期四", "星期五", "星期六", "星期日"];

// 伊犁师范大学作息时间（第 1~10 节，每节 45 分钟）。
// 强智课表页的行首节次列通常不携带每节起止时间，因此以本校实际作息作为基准值。
const FALLBACK_TIME_SLOTS = [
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

// ---------------------------------------------------------------------------
// 工具函数
// ---------------------------------------------------------------------------

/**
 * 解析周次字符串，支持 "1-16周"、"1-8周(单)"、"1,3,5-9周"、"2-16周(双)" 等写法。
 * @param {string} weekStr 原始周次文本
 * @returns {number[]} 升序去重后的周次数组
 */
function parseWeeks(weekStr) {
    const weeks = [];
    if (!weekStr) return weeks;

    let text = String(weekStr);

    // 先分离单双周标记，避免干扰后续数字解析
    let oddOnly = false;
    let evenOnly = false;
    if (/单/.test(text)) oddOnly = true;
    else if (/双/.test(text)) evenOnly = true;

    // 剥离节次片段："[01-02节]"、"(1-2节)"、"(第1-2节)"
    text = text
        .replace(/\[[^\]]*节[^\]]*\]/g, "")
        .replace(/[（(][^)）]*节[^)）]*[)）]/g, "");

    // 只保留周次相关的数字与分隔符。
    // 这一步同时处理了「第1-16周」「1-16周(单周)」「1-16(周)」「1~16周」等写法，
    // 无需逐一枚举中文字符与括号残渣。
    text = text.replace(/[^0-9\-~,，、.]/g, "");

    text.split(/[,，、]/).forEach(seg => {
        seg = seg.trim();
        if (!seg) return;

        const rangeMatch = seg.match(/^(\d+)\s*[-~]\s*(\d+)$/);
        if (rangeMatch) {
            const start = Math.min(Number(rangeMatch[1]), Number(rangeMatch[2]));
            const end = Math.max(Number(rangeMatch[1]), Number(rangeMatch[2]));
            for (let i = start; i <= end; i++) {
                if (i > 0) weeks.push(i);
            }
            return;
        }

        const single = parseInt(seg, 10);
        if (!isNaN(single) && single > 0) weeks.push(single);
    });

    let result = [...new Set(weeks)].sort((a, b) => a - b);
    if (oddOnly) result = result.filter(w => w % 2 === 1);
    if (evenOnly) result = result.filter(w => w % 2 === 0);
    return result;
}

/**
 * 节次与周次合并去重函数。
 * 按周拆解后逐周合并连续节次，再按相同节次结构重组，可处理调课造成的跨节次/跨周次重叠。
 * @param {Array<Object>} courses 原始课程数组
 * @returns {Array<Object>} 合并去重后的课程数组
 */
function mergeAndDistinctCourses(courses) {
    if (!Array.isArray(courses) || courses.length <= 1) return courses;

    // 强智同一格常渲染两个内容块，二者「课程名+星期+节次+周次」相同，
    // 但教师与教室可能一块有一块无（或分散在不同块中）。
    // 因此合并键**不能包含 position / teacher**，否则只要其中一项一空一有就合不上，
    // 课程条数会翻倍。合并时逐字段取非空值。
    const preMerged = new Map();
    courses.forEach(c => {
        const name = (c.name || "").trim();
        const day = c.day || 0;
        const teacher = (c.teacher || "").trim();
        const position = (c.position || "").trim();
        const weeksKey = (Array.isArray(c.weeks) ? [...c.weeks].sort((a, b) => a - b) : []).join(",");
        const baseKey = `${day}|${name}|${c.startSection}-${c.endSection}|${weeksKey}`;

        // 同一格的两个块在「课程名+星期+节次+周次」上完全一致，
        // 但可能一块有教师、一块没有；也可能一块有教室、一块没有。
        // 因此合并时按 baseKey 分桶，桶内再判断是否属于同一门课：
        //   - 两边都有教师且不同 → 视为不同课程（分班上课），不合并
        //   - 其余情况（一空一有、两边相同）→ 合并，逐字段取非空值
        const bucket = preMerged.get(baseKey);
        if (!bucket) {
            preMerged.set(baseKey, { ...c, name, teacher, position });
            return;
        }

        const sameTeacher = !bucket.teacher || !teacher || bucket.teacher === teacher;
        if (!sameTeacher) {
            // 不同教师：另建一条，用后缀区分
            const altKey = `${baseKey}|${teacher}`;
            const alt = preMerged.get(altKey);
            if (!alt) {
                preMerged.set(altKey, { ...c, name, teacher, position });
            } else {
                if (!alt.position && position) alt.position = position;
            }
            return;
        }

        if (!bucket.teacher && teacher) bucket.teacher = teacher;
        if (!bucket.position && position) bucket.position = position;
        if (bucket.credit == null && c.credit != null) bucket.credit = c.credit;
    });

    const grouped = {};
    [...preMerged.values()].forEach(c => {
        const name = c.name || "";
        const teacher = c.teacher || "";
        const position = c.position || "";
        const day = c.day || 0;

        const key = `${day}|${name}|${teacher}|${position}`;
        if (!grouped[key]) {
            grouped[key] = { name, teacher, position, day, weeksMap: {} };
        }

        const weeksArr = Array.isArray(c.weeks) ? [...new Set(c.weeks)] : [];
        weeksArr.forEach(w => {
            if (!grouped[key].weeksMap[w]) grouped[key].weeksMap[w] = [];
            grouped[key].weeksMap[w].push({ start: c.startSection, end: c.endSection });
        });
    });

    const finalResult = [];
    Object.values(grouped).forEach(group => {
        const sortedWeeks = Object.keys(group.weeksMap).map(Number).sort((a, b) => a - b);
        const processedWeeksMap = {};

        sortedWeeks.forEach(w => {
            const parts = group.weeksMap[w].slice().sort((a, b) => a.start - b.start || a.end - b.end);
            const mergedParts = [];
            let cur = { start: parts[0].start, end: parts[0].end };
            for (let i = 1; i < parts.length; i++) {
                if (cur.end + 1 >= parts[i].start) {
                    cur.end = Math.max(cur.end, parts[i].end);
                } else {
                    mergedParts.push(cur);
                    cur = { start: parts[i].start, end: parts[i].end };
                }
            }
            mergedParts.push(cur);
            processedWeeksMap[w] = mergedParts;
        });

        const sectionsMap = {};
        sortedWeeks.forEach(w => {
            const parts = processedWeeksMap[w];
            const sig = parts.map(p => `${p.start}-${p.end}`).join("|");
            if (!sectionsMap[sig]) sectionsMap[sig] = { sections: parts, weeks: [] };
            sectionsMap[sig].weeks.push(w);
        });

        Object.values(sectionsMap).forEach(secGroup => {
            secGroup.sections.forEach(sec => {
                finalResult.push({
                    name: group.name,
                    teacher: group.teacher,
                    position: group.position,
                    day: group.day,
                    startSection: sec.start,
                    endSection: sec.end,
                    weeks: secGroup.weeks
                });
            });
        });
    });

    let output = finalResult.sort((a, b) => {
        return (a.day || 0) - (b.day || 0) ||
            (a.startSection || 0) - (b.startSection || 0) ||
            a.name.localeCompare(b.name) ||
            a.weeks[0] - b.weeks[0];
    });

    // 合并会丢掉 credit，按「课程名 + 教师」回填，避免同名不同课的学分串号
    const creditMap = {};
    courses.forEach(c => {
        if (c.credit != null) {
            const key = `${c.name}|${c.teacher || ""}`;
            if (creditMap[key] == null) creditMap[key] = c.credit;
        }
    });
    output = output.map(c => {
        const credit = creditMap[`${c.name}|${c.teacher || ""}`];
        return credit != null ? { ...c, credit } : c;
    });

    return output;
}

/**
 * 从字符串末尾剥离「含学时关键词的括号组」，支持任意嵌套深度。
 *
 * 例：
 *   "马克思主义基本原理((讲课:52,实验:14),讲课:48)" -> "马克思主义基本原理"
 *   "Web开发技术(讲课:36,实验:36)"                  -> "Web开发技术"
 *   "大学英语(上)"                                   -> "大学英语(上)"（无学时关键词，保留）
 *
 * @param {string} text 原始文本
 * @returns {string} 剥离后的文本
 */
function stripSuffixGroups(text) {
    const HOUR_KEYWORDS = /讲课|实验|上机|实践|理论/;
    let result = String(text || "").trim();

    for (let guard = 0; guard < 10; guard++) {
        const trimmed = result.replace(/[\s\u00a0]+$/, "");
        if (!trimmed) break;

        const lastChar = trimmed[trimmed.length - 1];
        if (lastChar !== ")" && lastChar !== "）") break;

        // 从末尾反向扫描，找到与之配对的左括号
        let depth = 0;
        let openIndex = -1;
        for (let i = trimmed.length - 1; i >= 0; i--) {
            const ch = trimmed[i];
            if (ch === ")" || ch === "）") {
                depth++;
            } else if (ch === "(" || ch === "（") {
                depth--;
                if (depth === 0) {
                    openIndex = i;
                    break;
                }
            }
        }
        if (openIndex < 0) break;

        const group = trimmed.slice(openIndex);
        // 括号组内不含学时关键词 → 是课程名的一部分，停止剥离
        if (!HOUR_KEYWORDS.test(group)) break;

        result = trimmed.slice(0, openIndex).trim();
    }

    return result;
}

/**
 * 从课程块 HTML 中提取课程名。
 *
 * 伊犁师大真实结构（xskb_list.do）：
 *   <div class="kbcontent">
 *     <div class="item-box"><img src="/jsxsd/jsxx/ewmck?id=..."></div>
 *     <font onmouseover="kbtc(this)">Web开发技术</font><br>
 *     <div class="item-box">...</div>
 *     <font title="周次(节次)">1-18(周)</font><br>
 *     <div class="item-box">...</div>
 *     <font title="教室">惠远楼508</font><br>
 *     <font title="教师">...</font><br>
 *     <font title="教学楼">...</font><br>
 *     <font title="通知单编号">...</font><br>
 *     <font title="班级">...</font><br>
 *     <font title="备注">...</font><br>
 *   </div>
 *
 * 课程名位于**不带 title 的 font** 中，其余字段各自带 title。
 * 因此剥离所有带 title 的节点与二维码容器后，剩余文本即为课程名。
 *
 * @param {Element} blockEl 课程块元素
 * @returns {string}
 */
function extractCourseName(blockEl) {
    // 若模板显式提供了课程名节点，直接采用
    const nameNode = blockEl.querySelector('[title="课程名称"], [title="课程"]');
    if (nameNode) {
        const explicit = (nameNode.textContent || "").replace(/[\u00a0\s]+/g, " ").trim();
        if (explicit) return explicit;
    }

    const clone = blockEl.cloneNode(true);

    // 二维码浮层（纯 UIImage，无文本）与隐藏占位
    clone.querySelectorAll(".item-box, img").forEach(n => n.remove());

    // 所有带 title 的节点都是元信息字段（周次/教室/教师/教学楼/通知单编号/班级/备注）
    clone.querySelectorAll("[title]").forEach(n => n.remove());

    // 部分模板用 name="wkxx" 标记空白占位
    clone.querySelectorAll('[name="wkxx"]').forEach(n => n.remove());

    let name = (clone.textContent || "")
        .replace(/[\u00a0\s]+/g, " ")
        .replace(/[●★○※◆■□▶►]/g, "")
        .trim();

    // 兜底：若元信息被渲染成纯文本（无 title），从「【」或「通知单编号」处截断
    name = name
        .replace(/【[^】]*】.*$/, "")
        .replace(/[（(]?通知单编号.*$/, "")
        .replace(/班级[:：].*$/, "")
        .replace(/备注[:：].*$/, "")
        .trim();

    // 去除教务拼接的学时备注后缀。这类括号只出现在其中一个内容块，
    // 会导致同一门课两个块名称不一致而无法合并（表现为课程条数翻倍）。
    //
    // 真实出现过的形态（同一学期内并存）：
    //   Web开发技术(讲课:36,实验:36)
    //   软件工程(讲课:36)
    //   马克思主义基本原理((讲课:52,实验:14),讲课:48)        ← 嵌套括号
    //   数据库原理与应用((讲课:52,实验:16),讲课:52,实验:16)  ← 嵌套括号
    //
    // 正则无法可靠处理任意嵌套，改用平衡括号扫描：从末尾反复剥离
    // 「以括号结尾、且括号内含学时关键词」的片段。
    name = stripSuffixGroups(name).trim();

    // 部分模板会把周次/节次写在同一段文本里，截断掉
    name = name.replace(/\d+\s*[-~]\s*\d+\s*[（(]?周.*$/, "").trim();
    return name;
}

/**
 * 从课程块中按 title 取值（兼容 innerText 与 textContent）。
 * @param {Element} el 课程块元素
 * @param {string[]} titles 可能出现的 title 值
 * @returns {string}
 */
function pickTitled(el, titles) {
    for (const t of titles) {
        const node = el.querySelector(`[title="${t}"]`);
        if (node) return (node.textContent || "").trim();
    }
    return "";
}

/**
 * 从 "1-16周(1-2节)" / "[01-02节]1-16周" 这类文本中取出节次区间。
 * @param {string} text 周次(节次) 文本
 * @returns {{start:number,end:number}|null}
 */
function parseSectionsFromText(text) {
    if (!text) return null;

    const source = String(text);

    // 优先取带“节”字的区间，如 "(1-2节)"、"[01-02节]"
    const rangeWithUnit = source.match(/(\d{1,2})\s*[-~,，]\s*(\d{1,2})\s*节/);
    if (rangeWithUnit) {
        const start = Math.min(Number(rangeWithUnit[1]), Number(rangeWithUnit[2]));
        const end = Math.max(Number(rangeWithUnit[1]), Number(rangeWithUnit[2]));
        if (start > 0) return { start, end };
    }

    // 单节形式，如 "[3节]"、"第3节"
    const singleWithUnit = source.match(/(\d{1,2})\s*节/);
    if (singleWithUnit) {
        const n = Number(singleWithUnit[1]);
        if (n > 0) return { start: n, end: n };
    }

    return null;
}

/**
 * 从行首单元格推断节次区间（旧版 kbtable 为“第1,2节”，新版可能只有序号）。
 * @param {Element} row 表格行
 * @param {number} rowIndex 数据行序号（0 起）
 * @returns {{start:number,end:number}|null}
 */
function parseSectionsFromRowHeader(row, rowIndex) {
    const labelCell = row.querySelector("th") || row.querySelector("td");
    if (labelCell) {
        const label = (labelCell.textContent || "").replace(/\s/g, "");

        // 区间形式："第1,2节"、"第1-2节"、"1~2节"
        const pair = label.match(/第?(\d{1,2})[，,~\-](\d{1,2})节/);
        if (pair) {
            return {
                start: Math.min(Number(pair[1]), Number(pair[2])),
                end: Math.max(Number(pair[1]), Number(pair[2]))
            };
        }

        // 单节形式，允许行首附带时间（"第1节08:00-08:45"）。
        // 不能锚定 $，也不能在“节”后加数字否定断言——紧跟其后的往往正是时间数字。
        const single = label.match(/^第?(\d{1,2})节/) || label.match(/^(\d{1,2})(?!\d)/);
        if (single) {
            const n = Number(single[1]);
            if (n > 0 && n <= 30) return { start: n, end: n };
        }
    }

    // 兜底：按每行两节估算（强智常见布局）
    if (rowIndex < 0) return null;
    const start = rowIndex * 2 + 1;
    return { start, end: start + 1 };
}

/**
 * 解析课表表格为课程数组。
 * 同时支持新版 #timetable 与旧版 #kbtable 两种强智结构。
 * @param {Document} doc 课表页文档
 * @returns {Array<Object>}
 */
function parseTimetable(doc) {
    const table = doc.getElementById("timetable") || doc.getElementById("kbtable");
    if (!table) return [];

    const rows = Array.from(table.querySelectorAll("tr"));

    // 通过表头文字确定“星期列”的实际列序，避免首列是节次/时间列时错位
    let columnDays = null;
    for (const row of rows) {
        const headerCells = Array.from(row.querySelectorAll("th, td"));
        const days = [];
        headerCells.forEach(cell => {
            const text = (cell.textContent || "").replace(/\s/g, "");
            const idx = WEEKDAY_LABELS.findIndex(l => text === l || text.includes(l));
            if (idx >= 0) days.push(idx + 1);
        });
        // 少数模板会把周六周日合并为一列，此时表头只有 6 个星期名，
        // 因此接受 5~7 列；只有 1~4 列说明识别到的不是课表表头。
        if (days.length >= 5) {
            columnDays = days;
            break;
        }
    }

    const rawCourses = [];
    let dataRowIndex = 0;

    rows.forEach(row => {
        const cells = Array.from(row.querySelectorAll("td"));
        if (cells.length === 0) return;

        // 跳过表头行（星期列名或纯“节次”标题）
        const rowLabel = (row.querySelector("th")?.textContent || cells[0].textContent || "").replace(/\s/g, "");
        if (WEEKDAY_LABELS.some(l => rowLabel.includes(l))) return;
        if (rowLabel.includes("节次") && row.querySelectorAll("div").length === 0) return;

        const rowSections = parseSectionsFromRowHeader(row, dataRowIndex);
        dataRowIndex++;

        // 有表头映射时，按实际识别的星期列数对齐（可能是 5~7 列）；
        // 否则按课表常见布局（首列为节次列）推算偏移。
        const dayCount = columnDays ? columnDays.length : 7;
        let cellOffset = 0;
        if (columnDays) {
            cellOffset = Math.max(0, cells.length - dayCount);
        } else {
            cellOffset = cells.length >= 8 ? 1 : 0;
        }

        for (let i = 0; i < dayCount; i++) {
            const cell = cells[i + cellOffset];
            if (!cell) continue;

            const day = columnDays ? columnDays[i] : i + 1;

            // 每个格子里 .kbcontent（可见完整块）与 .kbcontent1（display:none 缩略副本）并存。
            // 只取可见块，否则同一门课会被解析两次。
            // 判定依据是实际显示状态而非类名：真实页面中 kbcontent1 恒为 display:none。
            // 每个格子里通常同时存在 .kbcontent 与 .kbcontent1 两个块。
            //
            // 不同强智模板对这两块的显示控制不一样：
            //   - 部分模板：.kbcontent 可见、.kbcontent1 为 display:none 缩略副本
            //   - 伊犁师大实测：**两块都可能带 display:none**（由页面脚本控制显隐），
            //     首个单元格即为 display:none 的 kbcontent1
            // 因此不能按显示状态过滤，否则一条课程都拿不到。
            // 改为：保留所有非空块，依赖下方的「内容签名去重」消除重复。
            const allBlocks = Array.from(cell.querySelectorAll("div.kbcontent, div.kbcontent1"));
            const blocks = allBlocks.length > 0
                ? allBlocks
                : Array.from(cell.querySelectorAll("div")).filter(el => (el.textContent || "").trim().length > 2).slice(0, 1);

            // 同一门课的两个块内容可能不完全相同（一个带教师信息、一个不带），
            // 因此用「课程名 + 周次 + 节次」作为签名去重，而不是整段 HTML 比对。
            const seenSignatures = new Set();

            blocks.forEach(blockEl => {
                const rawHtml = (blockEl.innerHTML || "").trim();
                // 空块形如 "&nbsp;"、"" 或仅含二维码占位，直接跳过
                if (!rawHtml) return;
                const plainText = (blockEl.textContent || "").replace(/[\u00a0\s]+/g, "").trim();
                if (!plainText) return;

                // 一个格子里可能挤了多门课，强智用长横线分隔。
                // 分隔符字符与长度各校不一：ASCII 连字符、em-dash、en-dash 均有出现，
                // 长度从 5 个到 20+ 个不等，因此统一放宽。
                const parts = rawHtml.split(/[-—–_=]{5,}/);

                parts.forEach(part => {
                    if (!part.trim()) return;

                    const tempDiv = doc.createElement("div");
                    tempDiv.innerHTML = part;

                    if (!(tempDiv.textContent || "").trim()) return;

                    const name = extractCourseName(tempDiv);
                    if (!name) return;

                    const teacher = pickTitled(tempDiv, ["教师", "老师"])
                        .replace(/任课教师[:：]?/, "")
                        .replace(/[（(][^)）]*[)）]/g, "")
                        .trim();

                    const position = pickTitled(tempDiv, ["教室", "地点", "上课地点"])
                        .replace(/上课地点[:：]?/, "")
                        .trim();

                    const weekText = pickTitled(tempDiv, ["周次(节次)", "周次（节次）", "周次"]);
                    const weeks = parseWeeks(weekText);
                    if (weeks.length === 0) return;

                    // 节次优先取课程块内标注，其次取行首标注
                    const sections = parseSectionsFromText(weekText) || rowSections;
                    if (!sections) return;

                    // 同一门课在 .kbcontent 与 .kbcontent1 中会出现两次
                    // （其中一份可能缺少教师信息），按「课程名+周次+节次」签名去重。
                    // 教师/教室在一份缺失时由 mergeAndDistinctCourses 合并补齐。
                    const sig = `${name}|${day}|${sections.start}-${sections.end}|${weeks.join(",")}`;
                    if (seenSignatures.has(sig)) {
                        // 已存在同签名记录：若新块带了教师而旧记录没有，补上
                        const existing = rawCourses.find(
                            c => `${c.name}|${c.day}|${c.startSection}-${c.endSection}|${c.weeks.join(",")}` === sig
                        );
                        if (existing && !existing.teacher && teacher) existing.teacher = teacher;
                        if (existing && !existing.position && position) existing.position = position;
                        return;
                    }
                    seenSignatures.add(sig);

                    rawCourses.push({
                        name: name,
                        teacher: teacher,
                        position: position,
                        day: day,
                        startSection: sections.start,
                        endSection: sections.end,
                        weeks: weeks
                    });
                });
            });
        }
    });

    return mergeAndDistinctCourses(rawCourses);
}

/**
 * 尝试从课表页提取节次作息时间。
 *
 * 强智各校模板差异较大，这里采取保守策略：只接受「一行明确对应单一节次」且有起止时间的行。
 * 形如「第1,2节 08:00-09:35」的合并行无法拆分出每节时间，直接跳过，
 * 避免把错误的作息写进课表（此时交给 FALLBACK_TIME_SLOTS）。
 *
 * @param {Document} doc 课表页文档
 * @returns {Array<Object>|null} 提取失败返回 null
 */
function extractTimeSlots(doc) {
    const timeRegex = /(\d{1,2})\s*[:：]\s*(\d{2})/g;

    /** 从一行文本中解析出单节作息；不符合规则返回 null */
    const parseRow = text => {
        if (!text) return null;
        const raw = String(text).replace(/[\u00a0]/g, " ");

        // 取第一个时间之前的文本作为节次描述，避免把时间里的数字当成节次
        const firstTimeIndex = raw.search(/\d{1,2}\s*[:：]\s*\d{2}/);
        if (firstTimeIndex < 0) return null;

        const sectionPart = raw.slice(0, firstTimeIndex);
        const timePart = raw.slice(firstTimeIndex);

        const times = [...timePart.matchAll(timeRegex)].map(m => ({
            h: Number(m[1]),
            m: Number(m[2])
        }));
        if (times.length < 2) return null;

        // 节次号必须唯一且合法；多节合并行无法拆分，跳过
        const numbers = (sectionPart.match(/\d{1,2}/g) || []).map(Number).filter(n => n > 0);
        const unique = [...new Set(numbers)];
        if (unique.length !== 1) return null;

        const number = unique[0];
        if (number < 1 || number > 30) return null;

        const pad = v => String(v).padStart(2, "0");
        const startTime = `${pad(times[0].h)}:${pad(times[0].m)}`;
        const endTime = `${pad(times[1].h)}:${pad(times[1].m)}`;

        // 合法性：时/分范围、起止先后
        const validTime = t => /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
        if (!validTime(startTime) || !validTime(endTime)) return null;
        if (startTime >= endTime) return null;

        return { number, startTime, endTime };
    };

    const slots = new Map();

    // 只扫描**显式作息表**（表格文本中出现“作息/节次时间/上课时间”字样）。
    //
    // 不能把课表表格 #timetable / #kbtable 纳入扫描范围：
    // 课表行首或单元格里出现的时间属于个别课程的上课时间或教室开放时间，
    // 并不等于全校作息；一旦误采会写入错误作息且难以察觉。
    const scheduleTables = Array.from(doc.querySelectorAll("table")).filter(table => {
        if (table.id === "timetable" || table.id === "kbtable") return false;
        const text = (table.textContent || "").replace(/\s/g, "");
        return /作息|节次时间|上课时间/.test(text);
    });

    for (const table of scheduleTables) {
        for (const row of Array.from(table.querySelectorAll("tr"))) {
            const slot = parseRow(row.textContent);
            if (!slot) continue;
            if (!slots.has(slot.number)) slots.set(slot.number, slot);
        }
    }

    if (slots.size === 0) return null;

    const sorted = [...slots.values()].sort((a, b) => a.number - b.number);

    // savePresetTimeSlots 要求节次从 1 开始连续递增；不连续说明提取不完整，放弃
    const isContinuous = sorted.every((s, i) => s.number === i + 1);
    if (!isContinuous) return null;

    return sorted;
}

// ---------------------------------------------------------------------------
// 网络请求
// ---------------------------------------------------------------------------

async function request(url, options) {
    const response = await fetch(url, {
        credentials: "include",
        ...options
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.text();
}

const formOptions = body => ({
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: body
});

/** 教学周历页（含学期下拉列表） */
async function requestSemesterPage() {
    return await request(URL_CALENDAR, { method: "GET" });
}

/** 指定学期的教学周历（含开学日期与周次） */
async function requestSemesterDetailPage(semesterId) {
    return await request(URL_CALENDAR, formOptions(`xnxq01id=${encodeURIComponent(semesterId)}`));
}

/** 指定学期的理论课表 */
async function requestCoursePage(semesterId) {
    return await request(
        URL_COURSE,
        formOptions(`jx0404id=&cj0701id=&zc=&demo=&xnxq01id=${encodeURIComponent(semesterId)}`)
    );
}

// ---------------------------------------------------------------------------
// 业务逻辑
// ---------------------------------------------------------------------------

/**
 * 获取学期列表，以当前选中项为原点上下各取 3 个。
 * @returns {Promise<{list: Array<{value:string,label:string}>, defaultIndex:number}>}
 */
async function fetchSemesterList() {
    const html = await requestSemesterPage();
    const doc = new DOMParser().parseFromString(html, "text/html");
    const select = doc.getElementById("xnxq01id");
    if (!select) return { list: [], defaultIndex: -1 };

    const allOptions = Array.from(select.querySelectorAll("option"))
        .map(opt => ({
            value: (opt.value || "").trim(),
            label: (opt.textContent || "").trim(),
            selected: opt.hasAttribute("selected")
        }))
        .filter(opt => opt.value && opt.label);

    if (allOptions.length === 0) return { list: [], defaultIndex: -1 };

    let selectedIndex = allOptions.findIndex(o => o.selected);
    if (selectedIndex === -1) selectedIndex = 0;

    const start = Math.max(0, selectedIndex - 3);
    const end = Math.min(allOptions.length, selectedIndex + 4);

    return {
        list: allOptions.slice(start, end),
        defaultIndex: selectedIndex - start
    };
}

/**
 * 获取指定学期的开学日期与总周数。
 * @param {string} semesterId 学期 ID
 * @returns {Promise<{startDate:string|null, totalWeeks:number|null}>}
 */
/**
 * 从周历页文档中解析开学日期与总周数（纯函数，便于测试）。
 *
 * 伊犁师大真实结构（jxzl_query，表格 id=kbtable，layui-table，22 行 × 9 列）：
 *   - 日期单元格带 title="2026年08月31"（不带「日」字）
 *   - **页面中可能残留上一学期的日期**（实际采集到首个 title 是 2020年09月05），
 *     因此不能简单取第一个匹配项，必须结合所选学期的学年学期号筛选。
 *   - 行首为周次序号
 *
 * @param {Document} doc 周历页文档
 * @param {string} semesterId 形如 "2026-2027-1"
 * @returns {{startDate:string|null, totalWeeks:number|null}}
 */
function parseCalendarDoc(doc, semesterId) {
    let startDate = null;
    let totalWeeks = null;

    const table = doc.getElementById("kbtable") || doc.getElementById("timetable");
    const scope = table || doc;

    // 从学期号取学年：2026-2027-1 → 起始年 2026；若为第 2 学期，开学在次年
    const semMatch = String(semesterId || "").match(/^(\d{4})-(\d{4})-(\d)$/);
    const academicStartYear = semMatch ? Number(semMatch[1]) : null;
    const term = semMatch ? Number(semMatch[3]) : null;

    // 收集所有合法日期
    const dates = [];
    for (const cell of Array.from(scope.querySelectorAll("[title]"))) {
        const title = (cell.getAttribute("title") || "").trim();
        const match = title.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日?$/);
        if (!match) continue;

        const year = Number(match[1]);
        const month = Number(match[2]);
        const day = Number(match[3]);
        if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) continue;

        dates.push({
            year,
            month,
            iso: `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
        });
    }

    if (dates.length > 0) {
        let candidates = dates;

        // 依据学期号过滤：第 1 学期开学在起始年 7~11 月，第 2 学期在次年 1~4 月。
        // 只有在能筛出结果时才采用筛选结果；筛不出时不回退到全部日期
        // （全部日期可能包含页面残留的其它学期日期，宁可返回 null 让 App 保留原值）。
        if (academicStartYear && term) {
            const filtered = dates.filter(d => {
                if (term === 1) {
                    return d.year === academicStartYear && d.month >= 7 && d.month <= 11;
                }
                return d.year === academicStartYear + 1 && d.month >= 1 && d.month <= 4;
            });
            if (filtered.length > 0) {
                candidates = filtered;
            } else {
                // 学期号与页面日期完全对不上，说明页面可能不是所选学期的周历，
                // 此时不写入开学日期，避免把残留值写进课表。
                candidates = [];
            }
        }

        // 取最早的合法日期作为开学日期
        if (candidates.length > 0) {
            candidates.sort((a, b) => a.iso.localeCompare(b.iso));
            startDate = candidates[0].iso;
        }
    }

    // 总周数：优先取行首可解析为整数的最大值（周历首列为周次序号）
    const rows = table ? Array.from(table.querySelectorAll("tr")) : [];
    for (const row of rows) {
        const firstTd = row.querySelector("td, th");
        if (!firstTd) continue;
        const n = parseInt((firstTd.textContent || "").trim(), 10);
        if (!isNaN(n) && n > 0 && (totalWeeks === null || n > totalWeeks)) {
            totalWeeks = n;
        }
    }

    if (totalWeeks !== null && (totalWeeks < 8 || totalWeeks > 40)) totalWeeks = null;

    return { startDate, totalWeeks };
}

/**
 * 请求周历页并解析开学日期与总周数。
 * @param {string} semesterId 形如 "2026-2027-1"
 * @returns {Promise<{startDate:string|null, totalWeeks:number|null}>}
 */
async function fetchSemesterInfo(semesterId) {
    const html = await requestSemesterDetailPage(semesterId);
    const doc = new DOMParser().parseFromString(html, "text/html");
    return parseCalendarDoc(doc, semesterId);
}

/**
 * 请求并解析指定学期的课程。
 * @param {string} semesterId 学期 ID
 * @returns {Promise<Array<Object>>}
 */
async function fetchCourses(semesterId) {
    const html = await requestCoursePage(semesterId);
    const doc = new DOMParser().parseFromString(html, "text/html");

    const courses = parseTimetable(doc);
    return { courses, doc };
}

// ---------------------------------------------------------------------------
// 保存与流程
// ---------------------------------------------------------------------------

/**
 * 保存课表配置。
 *
 * 注意：不要为取不到的字段填造数值。
 * App 对「未提供的字段」会沿用当前课表已有配置，而填入假值会把它覆盖掉
 * （曾因总周数兜底 20、开学日期缺失，导致课表被写成 20 周且沿用上一学期的开学日期）。
 * 因此这里只在确实解析到值时才写入对应字段。
 *
 * @param {string|null} semesterStartDate 开学日期 YYYY-MM-DD
 * @param {number|null} totalWeeks 总周数
 * @returns {Promise<boolean>}
 */
async function saveAppConfig(semesterStartDate, totalWeeks) {
    const config = {
        firstDayOfWeek: 1
    };
    if (Number.isInteger(totalWeeks) && totalWeeks > 0) {
        config.semesterTotalWeeks = totalWeeks;
    }
    if (semesterStartDate) {
        config.semesterStartDate = semesterStartDate;
    }

    try {
        await window.shiguangBridgePromise.saveCourseConfig(JSON.stringify(config));
        return true;
    } catch (error) {
        window.shiguangBridge.showToast("课表配置导入失败，已跳过。");
        return false;
    }
}

async function saveAppTimeSlots(doc) {
    const slots = extractTimeSlots(doc) || FALLBACK_TIME_SLOTS;
    if (!slots || slots.length === 0) {
        window.shiguangBridge.showToast("未获取到节次时间，作息保留 App 现有设置。");
        return false;
    }

    try {
        await window.shiguangBridgePromise.savePresetTimeSlots(JSON.stringify(slots));
        return true;
    } catch (error) {
        window.shiguangBridge.showToast("作息导入失败，已跳过。");
        return false;
    }
}

/**
 * 解析失败时输出结构性诊断信息，便于开发者一轮定位真实 DOM 结构。
 * @param {Document} doc 课表页文档
 */
async function reportParseFailure(doc) {
    const table = doc.getElementById("timetable") || doc.getElementById("kbtable");
    const ids = Array.from(doc.querySelectorAll("[id]")).map(el => el.id).slice(0, 12);
    const candidates = Array.from(doc.querySelectorAll("div[class*='kb'], td[class*='kb']"))
        .map(el => el.className)
        .filter((v, i, arr) => v && arr.indexOf(v) === i)
        .slice(0, 6);

    let sample = "（未找到课表表格）";
    if (table) {
        const firstCell = table.querySelector("td div");
        sample = firstCell ? firstCell.outerHTML.slice(0, 300) : "（表格内未找到 div 内容）";
    }

    await window.shiguangBridgePromise.showAlert(
        "未能解析到课程",
        `请确认已选择正确的学年学期且课表已加载完毕。\n\n` +
        `【诊断信息，可反馈给开发者】\n` +
        `表格ID: ${table ? table.id : "无"}\n` +
        `页面主要ID: ${ids.join(", ")}\n` +
        `内容块class: ${candidates.join(", ") || "无"}\n` +
        `首个单元格: ${sample}`,
        "确定"
    );
}

async function runImportFlow() {
    try {
        // 登录态检查：脚本必须在 jwgl.ylnu.edu.cn 下执行才能带上会话
        if (!window.location.host.includes("jwgl.ylnu.edu.cn")) {
            await window.shiguangBridgePromise.showAlert(
                "请先登录教务系统",
                "当前不在教务系统页面。请先完成统一身份认证登录，进入教务首页后再点击执行导入。",
                "知道了"
            );
            return;
        }

        const confirmed = await window.shiguangBridgePromise.showAlert(
            "伊犁师范大学 课表导入",
            "请确保已成功登录教务系统。\n导入将覆盖当前课表的课程与作息设置，是否继续？",
            "开始导入"
        );
        if (!confirmed) return;

        // 1. 学期列表
        window.shiguangBridge.showToast("正在获取学期列表...");
        const { list: semesters, defaultIndex } = await fetchSemesterList();
        if (!semesters || semesters.length === 0) {
            await window.shiguangBridgePromise.showAlert(
                "获取学期列表失败",
                "未能读取学期下拉列表，可能登录状态已失效，请重新登录后重试。",
                "确定"
            );
            return;
        }

        // 2. 选择学期
        const selectedIndex = await window.shiguangBridgePromise.showSingleSelection(
            "选择学期",
            JSON.stringify(semesters.map(s => s.label)),
            defaultIndex
        );
        if (selectedIndex === null || selectedIndex === undefined || selectedIndex < 0) {
            window.shiguangBridge.showToast("已取消导入。");
            return;
        }
        const semesterId = semesters[selectedIndex].value;

        // 3. 学期信息（开学日期 + 总周数）
        window.shiguangBridge.showToast("正在获取学期信息...");
        const { startDate: semesterStartDate, totalWeeks } = await fetchSemesterInfo(semesterId);

        // 4. 课程数据
        window.shiguangBridge.showToast("正在请求课程数据...");
        const { courses, doc } = await fetchCourses(semesterId);
        if (!courses || courses.length === 0) {
            await reportParseFailure(doc);
            return;
        }

        // 5. 保存配置
        await saveAppConfig(semesterStartDate, totalWeeks);

        // 6. 保存作息（失败不阻断主流程）
        await saveAppTimeSlots(doc);

        // 7. 保存课程
        try {
            await window.shiguangBridgePromise.saveImportedCourses(JSON.stringify(courses));
        } catch (saveError) {
            window.shiguangBridge.showToast("课程保存失败：" + (saveError && saveError.message ? saveError.message : saveError));
            return;
        }

        window.shiguangBridge.showToast(`导入成功，共 ${courses.length} 条课程记录`);
        window.shiguangBridge.notifyTaskCompletion();
    } catch (error) {
        const msg = error && error.message ? error.message : String(error);
        window.shiguangBridge.showToast("导入异常：" + msg);
        console.error("[YLNU] 导入异常:", error);
    }
}

// 仅在 App 桥接环境与浏览器测试插件中自动启动
if (typeof window !== "undefined" && window.shiguangBridgePromise) {
    runImportFlow();
}
