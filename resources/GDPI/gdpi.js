// 广东理工职业学院（gdpi.edu.cn）正方新版教务（jwgl）课表导入
//
// 教务系统：https://jwgl.gdpi.edu.cn/ （正方软件 教学管理信息服务平台 V9.0）
// 导入读取：信息查询 → 个人课表查询 /kbcx/xskbcx_cxXskbcxIndex.html?gnmkdm=N2151
// 数据接口：POST /kbcx/xskbcx_cxXsgrkb.html?gnmkdm=N2151（xnm 学年、xqm 学期）→ JSON.kbList
// 教务部署在根路径（不是 /jwglxt），接口路径以页面实际地址为准。
// 作息取自学校作息时间表：上午 08:40 开始，每节 40 分钟；第 7-8 节 16:15 开始，
// 第 9 节 18:30 开始，第 10 节 19:50 开始（晚上两节以教务处最新通知为准，可在课表设置里改）。

(function () {
  'use strict';

  var LOG_PREFIX = '[广理职]';

  // 教务可能部署在根路径，也可能带 /jwglxt 前缀；按当前页面地址判断。
  function detectBase() {
    var path = String(window.location.pathname || '');
    return String(window.location.origin || '') + (path.indexOf('/jwglxt') === 0 ? '/jwglxt' : '');
  }

  var BASE = detectBase();
  var INDEX_PATH = '/kbcx/xskbcx_cxXskbcxIndex.html?gnmkdm=N2151';
  var COURSE_API_PATH = '/kbcx/xskbcx_cxXsgrkb.html?gnmkdm=N2151';

  var TIME_SLOTS = [
    { number: 1, startTime: '08:40', endTime: '09:20' },
    { number: 2, startTime: '09:30', endTime: '10:10' },
    { number: 3, startTime: '10:25', endTime: '11:05' },
    { number: 4, startTime: '11:15', endTime: '11:55' },
    { number: 5, startTime: '14:30', endTime: '15:10' },
    { number: 6, startTime: '15:20', endTime: '16:00' },
    { number: 7, startTime: '16:15', endTime: '16:55' },
    { number: 8, startTime: '17:05', endTime: '17:45' },
    { number: 9, startTime: '18:30', endTime: '19:10' },
    { number: 10, startTime: '19:50', endTime: '20:30' }
  ];

  function slotOf(section) {
    return TIME_SLOTS[section - 1] || null;
  }

  // ---------------- 请求 ----------------

  function isLoginPage(url, text) {
    var u = String(url || '');
    var t = String(text || '');
    if (/login_slogin/i.test(u)) return true;
    if (/id\s*=\s*["']yhm["']/.test(t) && /id\s*=\s*["']csrftoken["']/.test(t)) return true;
    if (t.indexOf('请通过学校服务大厅登录') >= 0) return true;
    return false;
  }

  async function fetchText(url, method, body) {
    var res = await fetch(url, {
      method: method || 'GET',
      credentials: 'include',
      headers: {
        'content-type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'x-requested-with': 'XMLHttpRequest',
        'accept': 'application/json, text/javascript, */*; q=0.01'
      },
      body: body
    });
    if (!res.ok) throw new Error('请求失败: HTTP ' + res.status);
    return await res.text();
  }

  async function fetchIndexDoc() {
    var res = await fetch(BASE + INDEX_PATH, { credentials: 'include' });
    if (!res.ok) throw new Error('课表页请求失败: HTTP ' + res.status);
    var html = await res.text();
    if (isLoginPage(res.url, html)) throw new Error('登录已失效，请重新登录教务系统后再试');
    return new DOMParser().parseFromString(html, 'text/html');
  }

  // ---------------- 学年学期 ----------------

  function parseSelectOptions(selectEl) {
    var options = [];
    var defaultIndex = 0;
    if (!selectEl) return { options: options, defaultIndex: defaultIndex };
    var nodes = selectEl.querySelectorAll('option');
    for (var i = 0; i < nodes.length; i++) {
      var value = String(nodes[i].value || '').trim();
      if (!value) continue;
      var text = String(nodes[i].textContent || '').trim() || value;
      if (nodes[i].selected) defaultIndex = options.length;
      options.push({ value: value, text: text });
    }
    return { options: options, defaultIndex: defaultIndex };
  }

  function onTimetablePage() {
    return /xskbcx_cxXskbcxIndex/i.test(String(window.location.pathname || ''));
  }

  function readTermFromDoc(doc) {
    var xnmEl = doc.querySelector('#xnm');
    var xqmEl = doc.querySelector('#xqm');
    if (!xnmEl || !xqmEl) return null;
    var xnm = String(xnmEl.value || '').trim();
    var xqm = String(xqmEl.value || '').trim();
    if (!xnm || !xqm) return null;
    return {
      xnm: xnm, xqm: xqm,
      yearOptions: parseSelectOptions(xnmEl).options,
      termOptions: parseSelectOptions(xqmEl).options
    };
  }

  async function resolveTerm() {
    if (onTimetablePage()) {
      var live = readTermFromDoc(document);
      if (live) return live;
    }
    var doc = await fetchIndexDoc();
    var term = readTermFromDoc(doc);
    if (!term) throw new Error('课表页没有找到学年学期选项，请在「个人课表查询」页面选择学年学期后再试');
    return term;
  }

  // ---------------- 课表解析 ----------------

  function parseWeeks(zcd) {
    var result = [];
    if (!zcd) return result;
    String(zcd).replace(/\s+/g, '').split(/[,，]/).forEach(function (seg) {
      var odd = seg.indexOf('单') >= 0;
      var even = seg.indexOf('双') >= 0;
      var normalized = seg.replace(/周|\(|\)|（|）|单|双|第/g, '');
      var m = normalized.match(/(\d+)(?:-(\d+))?/);
      if (!m) return;
      var start = parseInt(m[1], 10);
      var end = m[2] ? parseInt(m[2], 10) : start;
      if (!(start > 0) || end < start) return;
      for (var w = start; w <= end; w++) {
        if (odd && w % 2 === 0) continue;
        if (even && w % 2 !== 0) continue;
        if (result.indexOf(w) < 0) result.push(w);
      }
    });
    return result.sort(function (a, b) { return a - b; });
  }

  function parseSections(jcs) {
    var text = String(jcs || '').replace(/节/g, '');
    var nums = (text.match(/\d+/g) || []).map(function (n) { return parseInt(n, 10); })
      .filter(function (n) { return n > 0; });
    if (!nums.length) return [];
    return nums.sort(function (a, b) { return a - b; });
  }

  function parseCourses(data) {
    var list = data && data.kbList;
    if (!Array.isArray(list)) return [];
    var courses = [];
    for (var i = 0; i < list.length; i++) {
      var raw = list[i] || {};
      var name = String(raw.kcmc || '').trim();
      var day = parseInt(String(raw.xqj || '').trim(), 10);
      var sections = parseSections(raw.jcs || raw.jc);
      var weeks = parseWeeks(raw.zcd);
      if (!name || !sections.length || !weeks.length || !(day >= 1 && day <= 7)) continue;
      courses.push({
        name: name,
        teacher: String(raw.xm || raw.jsxm || '').trim(),
        position: String(raw.cdmc || raw.cdbh || '').trim(),
        day: day,
        startSection: sections[0],
        endSection: sections[sections.length - 1],
        weeks: weeks
      });
    }
    // 同一门课、同一天、同节次、同地点、同周次只保留一条
    var seen = {};
    return courses.filter(function (c) {
      var key = [c.name, c.teacher, c.position, c.day, c.startSection, c.endSection, c.weeks.join(',')].join('|');
      if (seen[key]) return false;
      seen[key] = true;
      return true;
    });
  }

  async function fetchCourses(xnm, xqm) {
    var body = 'xnm=' + encodeURIComponent(xnm) + '&xqm=' + encodeURIComponent(xqm) +
      '&kzlx=ck&xsdm=&kclbdm=&kclxdm=';
    var text = await fetchText(BASE + COURSE_API_PATH, 'POST', body);
    if (isLoginPage('', text)) throw new Error('登录已失效，请重新登录教务系统后再试');
    try {
      return JSON.parse(text);
    } catch (e) {
      throw new Error('课表接口返回的不是 JSON，请确认已登录教务系统后重试');
    }
  }

  // ---------------- 主流程 ----------------

  async function runImportFlow() {
    if (String(window.location.hostname || '').toLowerCase().indexOf('jwgl.gdpi.edu.cn') < 0) {
      await window.shiguangBridgePromise.showAlert(
        '请先进入教务系统',
        '学校已关闭教务本地密码登录。请先在服务大厅（ehall.ougd.cn）用学号密码登录，' +
          '进入「理工教务管理系统 → 进入服务」，再打开「信息查询 → 个人课表查询」并显示出周课表，然后执行导入。',
        '确定'
      );
      return;
    }

    var confirmed = await window.shiguangBridgePromise.showAlert(
      '广东理工职业学院课表导入',
      '请先通过服务大厅进入教务系统，打开「信息查询 → 个人课表查询」并显示出周课表，再点下面的按钮。\n\n' +
        '导入只读取课表，不会修改教务系统里的任何数据。',
      '开始导入'
    );
    if (!confirmed) {
      window.shiguangBridge.showToast('已取消导入。');
      return;
    }

    try {
      var term = await resolveTerm();
      window.shiguangBridge.showToast('正在读取课表数据...');
      var raw = await fetchCourses(term.xnm, term.xqm);
      var courses = parseCourses(raw);

      if (!courses.length) {
        // 当前默认学期可能还没排课，依次尝试其它学期
        var tried = [term.xqm];
        for (var i = 0; i < term.termOptions.length && !courses.length; i++) {
          var candidate = term.termOptions[i].value;
          if (tried.indexOf(candidate) >= 0) continue;
          tried.push(candidate);
          try {
            var alt = await fetchCourses(term.xnm, candidate);
            var altCourses = parseCourses(alt);
            if (altCourses.length) {
              courses = altCourses;
              term.xqm = candidate;
            }
          } catch (e) {
            console.warn(LOG_PREFIX + ' 尝试学期 ' + candidate + ' 失败：', e);
          }
        }
      }

      if (!courses.length) {
        await window.shiguangBridgePromise.showAlert(
          '没有读到课程',
          '课表接口没有返回课程。\n请确认：\n' +
            '1. 教务系统里已选择正确的学年和学期；\n' +
            '2. 开学初期课表可能还没排出来，过几天再试。',
          '确定'
        );
        return;
      }

      var maxWeek = courses.reduce(function (max, c) {
        return Math.max(max, c.weeks[c.weeks.length - 1] || 0);
      }, 0);

      var timeSlotsSaved = true;
      try {
        timeSlotsSaved = (await window.shiguangBridgePromise.savePresetTimeSlots(
          JSON.stringify(TIME_SLOTS)
        )) === true;
      } catch (error) {
        timeSlotsSaved = false;
        console.warn(LOG_PREFIX + ' 作息时间没有写入成功：', error);
      }

      try {
        await window.shiguangBridgePromise.saveCourseConfig(JSON.stringify({
          semesterTotalWeeks: Math.min(60, Math.max(1, maxWeek)),
          defaultClassDuration: 40,
          defaultBreakDuration: 10,
          firstDayOfWeek: 1
        }));
      } catch (error) {
        console.warn(LOG_PREFIX + ' 课表设置没有写入成功：', error);
      }

      window.shiguangBridge.showToast('正在保存 ' + courses.length + ' 门课程...');
      var saved = await window.shiguangBridgePromise.saveImportedCourses(JSON.stringify(courses));
      if (saved !== true) {
        await window.shiguangBridgePromise.showAlert('导入未完成', '课程没有保存成功，请重新导入一次。', '确定');
        return;
      }

      var overflow = courses.filter(function (c) {
        return !slotOf(c.startSection) || !slotOf(c.endSection);
      }).length;
      var lines = ['已导入 ' + courses.length + ' 门课程（学期 ' + term.xnm + '，学期代码 ' + term.xqm + '）。'];
      lines.push(timeSlotsSaved ? '上课时间已按学校作息设置。' : '作息时间没有写进去，请在「课表设置」里手动填写。');
      if (overflow) lines.push('有 ' + overflow + ' 门课的节次超出了作息表范围，时间可能不准。');

      window.shiguangBridge.showToast('导入完成，共 ' + courses.length + ' 门课程。');
      await window.shiguangBridgePromise.showAlert('导入完成', lines.join('\n'), '确定');
      if (window.shiguangBridge && window.shiguangBridge.notifyTaskCompletion) {
        window.shiguangBridge.notifyTaskCompletion();
      }
      console.log(LOG_PREFIX + ' 导入完成：' + courses.length + ' 门课程，学期 ' + term.xnm + '/' + term.xqm);
    } catch (error) {
      console.error(LOG_PREFIX, error);
      await window.shiguangBridgePromise.showAlert(
        '导入失败',
        (error && error.message ? error.message : String(error)) + '\n请确认已登录教务系统并打开「个人课表查询」后重试。',
        '确定'
      );
    }
  }

  runImportFlow().catch(function (error) {
    console.error(LOG_PREFIX, error);
    window.shiguangBridge.showToast('导入出错：' + (error && error.message ? error.message : error));
  });
})();
