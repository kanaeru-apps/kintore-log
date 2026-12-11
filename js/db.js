/* ============================================================
   db.js — データ層（localStorage抽象化）
   キー: kintore_v1
   将来IndexedDBやスプレッドシート同期に差し替えられるよう、
   アプリ側は必ずこのDBオブジェクト経由でデータを操作する。
   ============================================================ */
'use strict';

var DB = (function () {
  var KEY = 'kintore_v1';
  var PARTS = ['胸', '背中', '脚', '肩', '腕', '腹', '体幹', '有酸素', 'その他'];
  /* 記録画面の部位チップ（.p-xxx）と同じ配色。グラフの線色とカレンダーの塗りで共用する。
     app.js と charts.js の両方が使うため、部位の情報を持つここに置く（2か所にコピーすると
     色を変えたとき片方だけ直す事故になる）。有酸素はキーを持たず、使う側でボルトイエローに落ちる。
     配色の実体は style.css の CSS変数で、ここはその写し。ライト/ダークで値が変わるので、
     テーマを切り替えたら refreshThemeColors() で中身を入れ替える */
  var PART_VAR = {
    '胸': '--p-chest', '背中': '--p-back', '脚': '--p-leg', '肩': '--p-shoulder',
    '腕': '--p-arm', '腹': '--p-core', '体幹': '--p-trunk', 'その他': '--p-etc'
  };
  /* CSSが読めなかったときのフォールバック（ダークテーマの値） */
  var PART_COLOR = {
    '胸': '#ff8484', '背中': '#74b6ff', '脚': '#ffbc57', '肩': '#c9a4ff',
    '腕': '#62e3cb', '腹': '#ff9ec4', '体幹': '#85e3cb', 'その他': '#9ba0a8'
  };

  /* CSS変数の実際の値を読む。JS側で色を決める場所（グラフのSVG・カレンダーの塗り）は
     必ずここを通し、色の正本を style.css の1か所に保つ */
  function cssVar(name, fallback) {
    var v = '';
    try {
      v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    } catch (e) { /* 参照できなければフォールバックを返す */ }
    return v || fallback || '';
  }
  /* テーマ切替後に呼ぶ。PART_COLOR は中身だけ差し替える
     （オブジェクトごと作り直すと、起動時に参照を掴んでいる charts.js が古い色を見続ける） */
  function refreshThemeColors() {
    Object.keys(PART_VAR).forEach(function (p) {
      PART_COLOR[p] = cssVar(PART_VAR[p], PART_COLOR[p]);
    });
  }

  /* 相対輝度（WCAG 2.1）。#rgb / #rrggbb を受け取る */
  function relLum(hex) {
    var h = String(hex || '').trim().replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    if (h.length !== 6 || /[^0-9a-fA-F]/.test(h)) return 0;
    var c = [0, 2, 4].map(function (i) {
      var v = parseInt(h.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  /* 色で塗った面の上に載せる文字色を、黒と白のうちコントラストが高い方から選ぶ。
     部位カラーはテーマで明暗が逆転する（ダーク=淡い色／ライト=濃い色）ので、
     カレンダーの塗りつぶし日のように文字を重ねる場所は固定色にできない */
  function textOn(bg) {
    var l = relLum(bg);
    return (l + 0.05) / 0.05 >= 1.05 / (l + 0.05) ? cssVar('--ink', '#0b0c0f') : '#ffffff';
  }
  var EQUIPS = ['バーベル', 'ダンベル', 'マシン', 'ケーブル', '自重', 'アシスト'];
  var CARDIO_PART = '有酸素';
  /* 有酸素セットのフィールド：時間(t/分)・秒(ts/0-59)・距離(d/km)・速度(sp/km/h)・傾斜(inc/%)・カロリー(cal/kcal)・心拍(hr/bpm)
     z はインターバルの強度ラベル（'hi'=WORK / 'rec'=REST / ''=タグなし）。他と違い数値ではなく文字列で、
     実施セットの判定には使わない（強度だけ付いていて中身が空のセッションを「実施した」と数えないため） */
  var CARDIO_KEYS = ['t', 'ts', 'd', 'sp', 'inc', 'cal', 'hr', 'z'];
  var DEFAULTS = [
    ['ベンチプレス', '胸', 'バーベル'], ['ダンベルプレス', '胸', 'ダンベル'], ['インクラインベンチプレス', '胸', 'バーベル'], ['ダンベルフライ', '胸', 'ダンベル'], ['チェストプレス', '胸', 'マシン'],
    ['デッドリフト', '背中', 'バーベル'], ['ラットプルダウン', '背中', 'マシン'], ['ベントオーバーロー', '背中', 'バーベル'], ['シーテッドロー', '背中', 'ケーブル'], ['懸垂', '背中', '自重'],
    ['スクワット', '脚', 'バーベル'], ['レッグプレス', '脚', 'マシン'], ['レッグエクステンション', '脚', 'マシン'], ['レッグカール', '脚', 'マシン'], ['カーフレイズ', '脚', 'マシン'],
    ['ショルダープレス', '肩', 'ダンベル'], ['サイドレイズ', '肩', 'ダンベル'], ['リアレイズ', '肩', 'ダンベル'], ['フロントレイズ', '肩', 'ダンベル'],
    ['バーベルカール', '腕', 'バーベル'], ['ダンベルカール', '腕', 'ダンベル'], ['トライセプスプッシュダウン', '腕', 'ケーブル'], ['ナローベンチプレス', '腕', 'バーベル'],
    ['アブローラー', '腹', '自重'], ['クランチ', '腹', '自重'], ['レッグレイズ', '腹', '自重'], ['プランク', '腹', '自重'],
    ['トレッドミル', '有酸素', 'マシン'], ['エアロバイク', '有酸素', 'マシン'], ['ランニング', '有酸素', '自重'], ['ウォーキング', '有酸素', '自重']
  ];

  var CORE_PART = '体幹';
  var CORE_KEYS = ['seconds', 'reps', 'rightSeconds', 'rightReps'];
  var PRE_CORE_KEY = 'kintore_v1_pre_core_20260923';
  var CORE_DEFAULTS = [
    ['プランク', 'time', false], ['サイドプランク', 'time', false],
    ['ドローイン', 'hold', false], ['デッドバグ', 'reps', false],
    ['バードドッグ', 'hold', false], ['パロフプレス', 'reps', false]
  ];
  function coreConfig(e) {
    return { mode: ['time', 'reps', 'hold'].indexOf(e.coreMode) >= 0 ? e.coreMode : 'time', side: e.coreSide === true };
  }
  function coreValue(v) { var n = Number(v); return Number.isInteger(n) && n > 0 && n <= 86400 ? n : 0; }
  function coreSetStats(e, s) {
    var cfg = coreConfig(e), result = { seconds: 0, reps: 0, longest: 0, complete: 0, pending: false };
    (cfg.side ? ['', 'right'] : ['']).forEach(function (side) {
      var t = coreValue(s[side ? 'rightSeconds' : 'seconds']);
      var r = coreValue(s[side ? 'rightReps' : 'reps']);
      var valid = cfg.mode === 'time' ? t > 0 : cfg.mode === 'reps' ? r > 0 : t > 0 && r > 0;
      if (!valid) { if (cfg.mode === 'hold' && (t || r)) result.pending = true; return; }
      result.complete++;
      result.seconds += cfg.mode === 'reps' ? 0 : t * (cfg.mode === 'hold' ? r : 1);
      result.reps += cfg.mode === 'time' ? 0 : r;
      result.longest = Math.max(result.longest, cfg.mode === 'reps' ? 0 : t);
    });
    return result;
  }
  function coreTotals(e) {
    var out = { seconds: 0, reps: 0, longest: 0, sets: 0, partial: 0, pending: false };
    (e.sets || []).forEach(function (s) {
      var v = coreSetStats(e, s);
      out.seconds += v.seconds; out.reps += v.reps; out.longest = Math.max(out.longest, v.longest);
      if (v.complete) out.sets++;
      if (coreConfig(e).side && v.complete === 1) out.partial++;
      if (v.pending) out.pending = true;
    });
    return out;
  }
  function singleCoreEntry(e) {
    if (e.part !== CORE_PART || !e.coreSide) return;
    // Preserve the original representation; never sum holding durations or discard a side.
    e.legacyCoreSets = JSON.parse(JSON.stringify(e.sets || []));
    var cfg = coreConfig(e);
    var present = function (s, right) {
      return (cfg.mode !== 'reps' && coreValue(s[right ? 'rightSeconds' : 'seconds']) > 0) ||
        (cfg.mode !== 'time' && coreValue(s[right ? 'rightReps' : 'reps']) > 0);
    };
    e.sets = (e.sets || []).reduce(function (out, s) {
      if (present(s, false) || !present(s, true)) out.push({ seconds: cp(s.seconds), reps: cp(s.reps) });
      if (present(s, true)) out.push({ seconds: cp(s.rightSeconds), reps: cp(s.rightReps) });
      return out;
    }, []);
    e.coreSide = false;
  }
  function migrateSingleCore() {
    if (state.coreSingleSchema === 1) return;
    var key = 'kintore_v1_pre_input_b_20260923';
    if (!localStorage.getItem(key)) localStorage.setItem(key, JSON.stringify(state));
    state.exercises.forEach(function (e) {
      if (e.part === CORE_PART) e.coreSide = false;
      if (e.equip === 'チューブ' || e.equip === 'バランスボール') { e.legacyEquip = e.equip; e.equip = ''; }
    });
    Object.keys(state.workouts).forEach(function (date) {
      (state.workouts[date].entries || []).forEach(singleCoreEntry);
    });
    state.coreSingleSchema = 1;
    save();
  }
  function addCoreDefaults() {
    if (state.coreSchema === 1) return;
    // Back up the original state before any additive migration. Never overwrite the rollback copy.
    var priorBackup = localStorage.getItem(PRE_CORE_KEY);
    var priorHasHistory = priorBackup && Object.keys(JSON.parse(priorBackup).workouts || {}).length > 0;
    if (!priorBackup || (!priorHasHistory && Object.keys(state.workouts).length > 0)) localStorage.setItem(PRE_CORE_KEY, JSON.stringify(state));
    CORE_DEFAULTS.forEach(function (d) {
      if (!state.exercises.some(function (x) { return x.part === CORE_PART && x.name === d[0]; })) {
        state.exercises.push({ id: uid(), name: d[0], part: CORE_PART, equip: d[0] === 'パロフプレス' ? '' : '自重', coreMode: d[1], coreSide: d[2] });
      }
    });
    state.coreSchema = 1;
    save();
  }
  var state = null;

  function uid() {
    return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  }

  function isCardioPart(part) { return part === CARDIO_PART; }
  function cp(v) { return v == null ? '' : v; }
  /* 部位に応じた空セット（有酸素は7項目、それ以外は重量×回数）
     筋トレの重量は新規セット時に50kgをデフォルトにする。回数は常に0スタート（前回の回数を引き継がない） */
  function emptySet(part) {
    if (part === CORE_PART) return { seconds: '', reps: '', rightSeconds: '', rightReps: '' };
    if (isCardioPart(part)) {
      var s = {};
      CARDIO_KEYS.forEach(function (k) { s[k] = ''; });
      return s;
    }
    return { w: 50, r: 0 };
  }
  /* 前回値の引き継ぎ・セット追加時に既存セットを複製する（部位で形が異なる）
     筋トレは重量のみ引き継ぎ、回数は毎回0から（前回の回数を誤って使い回さないため） */
  function copySet(part, s) {
    if (part === CORE_PART) return emptySet(part);
    if (isCardioPart(part)) {
      var out = {};
      CARDIO_KEYS.forEach(function (k) { out[k] = cp(s[k]); });
      return out;
    }
    return { w: cp(s.w), r: 0 };
  }

  function save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch (e) {
      console.error('保存に失敗しました', e);
    }
  }

  /* Set menus live in the same state as workouts, including native JSON backups.
     Commit once and roll back memory on storage failure. */
  function commitMenus(change) {
    var before = JSON.stringify(state);
    try {
      var result = change();
      localStorage.setItem(KEY, JSON.stringify(state));
      return result;
    } catch (error) { state = JSON.parse(before); throw error; }
  }
  function cloneMenu(value) { return JSON.parse(JSON.stringify(value)); }
  function menuEntries(entries, includeValues) {
    if (!Array.isArray(entries) || !entries.length || entries.length > 100) throw new Error('種目は1〜100件で登録してください');
    return entries.map(function (item) {
      if (!item || !item.name || PARTS.indexOf(item.part) < 0) throw new Error('種目を選び直してください');
      var count = Number(item.count == null ? (item.sets || []).length : item.count);
      if (!Number.isInteger(count) || count < 1 || count > 100) throw new Error('セット数は1〜100で入力してください');
      var entry = { exId: String(item.exId || item.id || ''), name: String(item.name).slice(0, 200), part: item.part, equip: String(item.equip || ''), sets: [] };
      if (entry.part === CORE_PART) { entry.coreMode = coreConfig(item).mode; entry.coreSide = false; }
      for (var i = 0; i < count; i++) {
        var set = emptySet(entry.part);
        Object.keys(set).forEach(function (key) {
          var v = includeValues && item.sets && item.sets[i] ? item.sets[i][key] : '';
          if (key === 'z') set[key] = ['hi', 'rec'].indexOf(v) >= 0 ? v : '';
          else set[key] = v !== '' && v != null && Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : '';
        });
        entry.sets.push(set);
      }
      return entry;
    });
  }

  function datesWithData() {
    return Object.keys(state.workouts).filter(function (d) {
      var w = state.workouts[d];
      return (w.entries && w.entries.length) || w.memo || w.condition;
    }).sort();
  }

  /* スプレッドシート同期用：前回同期以降に変更された日付を記憶する（クラウド連携機能で使用） */
  function markDirty(date) { state.dirtyDates[date] = true; }
  /* 種目マスタの変更（追加・名称変更・情報更新・削除・並べ替え）も未送信変更として記憶する */
  function markExercisesDirty() { state.dirtyExercises = true; }

  /* 種目の突合キー。スプレッドシート側の「種目」シートには種目IDの列が無く、IDは端末ごとに
     採番されるため、部位+種目名+器具の3点で同一性を判定する（findExerciseと同じ基準） */
  function exKeyOf(part, name, equip) {
    // 区切り文字が種目名に混ざる心配が無いよう、JSON配列の文字列をキーにする
    return JSON.stringify([
      String(part == null ? '' : part),
      String(name == null ? '' : name),
      String(equip == null ? '' : equip)
    ]);
  }
  /* 削除した種目の記録（tombstone）。バックアップはマージ方式（アプリに無い種目はシートに残す）
     のため、「アプリから消えた＝削除された」とはGAS側で判定できない。削除を明示的に送るための控え */
  function markExerciseDeleted(part, name, equip) {
    if (!state.deletedExercises) state.deletedExercises = [];
    var key = exKeyOf(part, name, equip);
    var dup = state.deletedExercises.some(function (d) {
      return exKeyOf(d.part, d.name, d.equip) === key;
    });
    if (!dup) state.deletedExercises.push({ part: part, name: name, equip: equip || '' });
    markExercisesDirty();
  }
  /* 同じ種目が再登録・復元されたら削除の控えを取り消す（登録したのに次の同期で消される事故を防ぐ） */
  function unmarkExerciseDeleted(part, name, equip) {
    if (!state.deletedExercises || !state.deletedExercises.length) return;
    var key = exKeyOf(part, name, equip);
    state.deletedExercises = state.deletedExercises.filter(function (d) {
      return exKeyOf(d.part, d.name, d.equip) !== key;
    });
  }

  /* 既存データを新しいデータ構造に引き上げる */
  function migrate() {
    if (state.version >= 2) return;
    // v2: 種目に器具(equip)フィールド追加・有酸素部位の初期種目追加
    var equipMap = {};
    DEFAULTS.forEach(function (d) { equipMap[d[1] + ':' + d[0]] = d[2]; });
    state.exercises.forEach(function (ex) {
      if (ex.equip === undefined) ex.equip = equipMap[ex.part + ':' + ex.name] || '';
    });
    var hasCardio = state.exercises.some(function (x) { return x.part === '有酸素'; });
    if (!hasCardio) {
      DEFAULTS.forEach(function (d) {
        if (d[1] === '有酸素') state.exercises.push({ id: uid(), name: d[0], part: d[1], equip: d[2] });
      });
    }
    state.version = 2;
    save();
  }

  function load() {
    try {
      var raw = localStorage.getItem(KEY);
      if (raw) {
        var s = JSON.parse(raw);
        if (s && s.exercises && s.workouts) {
          state = s;
          addCoreDefaults();
          migrateSingleCore();
          migrate();
          if (!state.dirtyDates) {
            // 同期機能を導入する前からのデータ：初回同期で全履歴を送れるよう既存の記録日をすべてdirty扱いにする
            state.dirtyDates = {};
            datesWithData().forEach(function (d) { state.dirtyDates[d] = true; });
            save();
          }
          if (state.dirtyExercises === undefined) {
            // 種目dirty追跡の導入前からのデータ：初回同期で種目リストを確実に送れるようdirty扱いにする
            state.dirtyExercises = true;
            save();
          }
          if (!state.deletedExercises) {
            // 削除同期（v0.9.3）導入前からのデータ：控えが無いだけなので空で始める
            state.deletedExercises = [];
            save();
          }
          return;
        }
      }
    } catch (e) { if (state) throw e; /* バックアップ失敗時は既存データを初期化しない */ }
    state = {
      version: 2,
      exercises: DEFAULTS.map(function (d, i) { return { id: 'd' + i, name: d[0], part: d[1], equip: d[2] }; }),
      workouts: {},
      dirtyDates: {},
      dirtyExercises: true,
      deletedExercises: []
    };
    addCoreDefaults();
    migrateSingleCore();
    save();
  }

  function todayStr() {
    var d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }

  function getWorkout(date) { return state.workouts[date] || null; }

  function ensure(date) {
    if (!state.workouts[date]) {
      state.workouts[date] = { date: date, memo: '', entries: [] };
    }
    return state.workouts[date];
  }

  function findEntry(date, entryId) {
    var w = getWorkout(date);
    if (!w) return null;
    for (var i = 0; i < w.entries.length; i++) {
      if (w.entries[i].id === entryId) return w.entries[i];
    }
    return null;
  }

  function getExercise(id) {
    for (var i = 0; i < state.exercises.length; i++) {
      if (state.exercises[i].id === id) return state.exercises[i];
    }
    return null;
  }

  /* 部位・種目名・器具がすべて一致する種目を探す（完全重複チェック用） */
  function findExercise(name, part, equip) {
    var eq = equip || '';
    for (var i = 0; i < state.exercises.length; i++) {
      var x = state.exercises[i];
      if (x.part === part && x.name === name && (x.equip || '') === eq) return x;
    }
    return null;
  }

  /* CSVインポート用：一致する種目が無ければ種目マスタに新規登録する（保存はしない。呼び出し側でまとめてsave） */
  function resolveExercise(name, part, equip) {
    var ex = findExercise(name, part, equip || '');
    if (ex) return ex;
    ex = { id: uid(), name: name, part: part, equip: equip || '' };
    state.exercises.push(ex);
    unmarkExerciseDeleted(part, name, equip || '');
    markExercisesDirty();
    return ex;
  }

  /* 指定日より前の、同じ種目の直近の記録を返す。
     種目を削除→再登録するとIDが変わり過去記録と切れてしまうため、
     IDで一致しない記録は記録時スナップショット（名前+部位+器具）でも同一種目とみなす */
  function prevRecord(exId, beforeDate) {
    var ex = getExercise(exId);
    var dates = Object.keys(state.workouts).filter(function (d) { return d < beforeDate; }).sort().reverse();
    for (var i = 0; i < dates.length; i++) {
      var w = state.workouts[dates[i]];
      var entries = w.entries || [];
      for (var j = 0; j < entries.length; j++) {
        var e = entries[j];
        if (!e.sets || !e.sets.length) continue;
        var same = e.exId === exId ||
          (ex && e.name === ex.name && e.part === ex.part && (e.equip || '') === (ex.equip || ''));
        if (same) {
          if (ex && ex.part === CORE_PART && (coreConfig(ex).mode !== coreConfig(e).mode || coreConfig(ex).side !== coreConfig(e).side)) continue;
          // Unused program rows must not mask an earlier recorded workout.
          // Zero is an entered value (e.g. bodyweight); a cardio zone alone is not a measurement.
          var keys = e.part === CORE_PART ? CORE_KEYS : isCardioPart(e.part) ? CARDIO_KEYS.filter(function (k) { return k !== 'z'; }) : ['w', 'r'];
          if (!e.sets.some(function (s) {
            return s && keys.some(function (k) { return s[k] !== '' && s[k] != null && Number.isFinite(Number(s[k])); });
          })) continue;
          return { date: dates[i], sets: e.sets, coreMode: e.coreMode, coreSide: e.coreSide };
        }
      }
    }
    return null;
  }

  /* 種目ごとに「日付→その日の合計ボリューム(重量×回数の総和)」を集計する（有酸素は対象外） */
  function volumeByDateForExercise(exId) {
    var byDate = {};
    Object.keys(state.workouts).forEach(function (date) {
      var w = state.workouts[date];
      (w.entries || []).forEach(function (e) {
        if (e.exId !== exId || isCardioPart(e.part) || e.part === CORE_PART) return;
        var vol = (e.sets || []).reduce(function (sum, s) {
          return sum + ((+s.w || 0) * (+s.r || 0));
        }, 0);
        if (vol > 0) byDate[date] = (byDate[date] || 0) + vol;
      });
    });
    return byDate;
  }
  function rankedRecords(exId) {
    var byDate = volumeByDateForExercise(exId);
    var list = Object.keys(byDate).map(function (d) { return { date: d, vol: byDate[d] }; });
    list.sort(function (a, b) { return b.vol - a.vol || (a.date < b.date ? -1 : 1); });
    return list;
  }
  /* 種目の合計ボリューム上位N件（日付ごと）を返す */
  function bestRecords(exId, topN) {
    return rankedRecords(exId).slice(0, topN || 3);
  }
  /* 指定日のその種目の順位（1位=1）を返す。TOP3圏外またはその日に記録が無ければnull */
  function rankOnDate(exId, date) {
    var list = rankedRecords(exId);
    for (var i = 0; i < list.length && i < 3; i++) {
      if (list[i].date === date) return i + 1;
    }
    return null;
  }

  load();

  return {
    coreConfig: coreConfig,
    coreSetStats: coreSetStats,
    coreTotals: coreTotals,
    coreValue: coreValue,
    PRE_CORE_KEY: PRE_CORE_KEY,
    PARTS: PARTS,
    PART_COLOR: PART_COLOR,
    EQUIPS: EQUIPS,
    todayStr: todayStr,
    cssVar: cssVar,
    refreshThemeColors: refreshThemeColors,
    textOn: textOn,

    /* ---- 種目マスタ ---- */
    getExercises: function () { return state.exercises.slice(); },
    getExercise: getExercise,
    findExercise: findExercise,
    addExercise: function (name, part, equip, core) {
      var ex = { id: uid(), name: name, part: part, equip: equip || '' };
      if (part === CORE_PART) { var cfg = coreConfig(core || {}); ex.coreMode = cfg.mode; ex.coreSide = false; }
      state.exercises.push(ex);
      // 以前に削除した種目と同じなら、削除の控えを取り消す（登録直後に消される事故を防ぐ）
      unmarkExerciseDeleted(part, name, equip || '');
      markExercisesDirty();
      save();
      return ex;
    },
    renameExercise: function (id, name) {
      var ex = getExercise(id);
      if (!ex) return;
      var oldName = ex.name;
      ex.name = name;
      // 各日の記録は登録時点の種目名をスナップショットとして持っているため、
      // 名称変更時はそれらも合わせて書き換える（削除時は履歴保護のためあえて残す仕様と非対称）
      Object.keys(state.workouts).forEach(function (date) {
        var w = state.workouts[date];
        var changed = false;
        (w.entries || []).forEach(function (e) {
          if (e.exId === id && e.name !== name) { e.name = name; changed = true; }
        });
        if (changed) markDirty(date);
      });
      // スプレッドシート側は部位+種目名+器具で突合するため、改名は「旧名の削除＋新名の追加」になる。
      // 旧名を削除として送らないとシートに旧名が残り、復元で重複して戻ってくる
      if (oldName !== name) {
        markExerciseDeleted(ex.part, oldName, ex.equip);
        unmarkExerciseDeleted(ex.part, name, ex.equip);
      }
      markExercisesDirty();
      save();
    },
    updateExercise: function (id, fields) {
      var ex = getExercise(id);
      if (!ex) return;
      Object.keys(fields).forEach(function (k) { ex[k] = fields[k]; });
      markExercisesDirty();
      save();
    },
    /* 指定部位の種目を orderedIds の順に並べ替える（他部位の位置は保持） */
    reorderWithinPart: function (part, orderedIds) {
      var orderMap = {};
      orderedIds.forEach(function (id, i) { orderMap[id] = i; });
      var partItems = state.exercises.filter(function (x) { return x.part === part; });
      partItems.sort(function (a, b) {
        var ai = (orderMap[a.id] == null) ? 9999 : orderMap[a.id];
        var bi = (orderMap[b.id] == null) ? 9999 : orderMap[b.id];
        return ai - bi;
      });
      var k = 0;
      state.exercises = state.exercises.map(function (x) {
        return x.part === part ? partItems[k++] : x;
      });
      markExercisesDirty();
      save();
    },
    deleteExercise: function (id) {
      var ex = getExercise(id);
      state.exercises = state.exercises.filter(function (x) { return x.id !== id; });
      // 削除をスプレッドシート側にも伝える控えを残す（残さないとシートに残り続け、復元で復活する）
      if (ex) markExerciseDeleted(ex.part, ex.name, ex.equip);
      markExercisesDirty();
      save();
    },

    /* ---- 保存済みセットメニュー ---- */
    getMenus: function () { return cloneMenu(Array.isArray(state.menus) ? state.menus : []); },
    saveMenu: function (id, name, entries, includeValues) {
      name = String(name || '').trim();
      if (!name || name.length > 60) throw new Error('プログラム名を1〜60文字で入力してください');
      var clean = menuEntries(entries, includeValues);
      return commitMenus(function () {
        if (!Array.isArray(state.menus)) state.menus = [];
        var index = state.menus.findIndex(function (m) { return m.id === id; });
        if (id && index < 0) throw new Error('プログラムが見つかりません');
        var menu = { id: id || uid(), name: name, entries: clean, includeValues: !!includeValues };
        if (index < 0) state.menus.push(menu); else state.menus[index] = menu;
        return menu.id;
      });
    },
    deleteMenu: function (id) {
      return commitMenus(function () { state.menus = (state.menus || []).filter(function (m) { return m.id !== id; }); });
    },
    appendMenu: function (date, id) {
      var menu = (state.menus || []).find(function (m) { return m.id === id; });
      if (!menu) throw new Error('プログラムが見つかりません');
      var entries = menuEntries(menu.entries, menu.includeValues);
      return commitMenus(function () {
        var w = ensure(date);
        entries.forEach(function (entry) {
          var ex = getExercise(entry.exId);
          if (!ex) {
            ex = resolveExercise(entry.name, entry.part, entry.equip);
            if (entry.part === CORE_PART) { ex.coreMode = entry.coreMode; ex.coreSide = false; }
          }
          entry.exId = ex.id;
          entry.id = uid();
          w.entries.push(entry);
        });
        markDirty(date);
        return entries.length;
      });
    },

    /* ---- ワークアウト ---- */
    getWorkout: getWorkout,
    deleteWorkout: function (date) { delete state.workouts[date]; markDirty(date); save(); },
    addEntry: function (date, exId) {
      var ex = getExercise(exId);
      if (!ex) return null;
      var w = ensure(date);
      // 種目名・部位・器具は記録時点の値を保持（種目マスタから削除しても履歴が壊れない）
      var entry = { id: uid(), exId: exId, name: ex.name, part: ex.part, equip: ex.equip || '', sets: [] };
      if (ex.part === CORE_PART) { var cfg = coreConfig(ex); entry.coreMode = cfg.mode; entry.coreSide = cfg.side; }
      // 前回の記録があれば引き継ぐ。無ければ既定の行数を用意する
      // 筋トレは前回何セットやっていても上から3セット分だけ引き継ぐ（4セット目以降は「＋セット追加」で）。
      // 有酸素は前回の全セッションを引き継ぐ（インターバル構成を保つため）
      var minRows = isCardioPart(ex.part) ? 1 : 3;
      var prev = prevRecord(exId, date);
      if (prev) {
        var carry = isCardioPart(ex.part) ? prev.sets : prev.sets.slice(0, minRows);
        carry.forEach(function (s) { entry.sets.push(copySet(ex.part, s)); });
      }
      while (entry.sets.length < minRows) {
        var pad = entry.sets.length ? entry.sets[entry.sets.length - 1] : null;
        entry.sets.push(pad ? copySet(ex.part, pad) : emptySet(ex.part));
      }
      w.entries.push(entry);
      markDirty(date);
      save();
      return entry;
    },
    removeEntry: function (date, entryId) {
      var w = getWorkout(date);
      if (!w) return;
      w.entries = w.entries.filter(function (e) { return e.id !== entryId; });
      markDirty(date);
      save();
    },
    addSet: function (date, entryId, duplicate) {
      var e = findEntry(date, entryId);
      if (!e) return;
      var last = e.sets[e.sets.length - 1];
      if (!last) {
        var prev = prevRecord(e.exId, date);
        last = prev ? prev.sets[prev.sets.length - 1] : null;
      }
      if (e.part === CORE_PART && duplicate && last) {
        var copied = emptySet(e.part);
        CORE_KEYS.forEach(function (k) { copied[k] = cp(last[k]); });
        e.sets.push(copied);
      } else e.sets.push(last ? copySet(e.part, last) : emptySet(e.part));
      markDirty(date);
      save();
    },
    getSet: function (date, entryId, idx) {
      var e = findEntry(date, entryId);
      return e ? (e.sets[idx] || null) : null;
    },
    updateSet: function (date, entryId, idx, field, val) {
      var e = findEntry(date, entryId);
      if (e && e.sets[idx]) {
        if (e.part === CORE_PART) {
          if (CORE_KEYS.indexOf(field) < 0) return;
          val = val === '' ? '' : coreValue(val);
        }
        e.sets[idx][field] = val; markDirty(date); save();
      }
    },
    removeSet: function (date, entryId, idx) {
      var e = findEntry(date, entryId);
      if (e) { e.sets.splice(idx, 1); markDirty(date); save(); }
    },
    /* インターバルの一括生成。listは {t,ts,z,…} の配列で、指定が無いフィールドは空のまま。
       replaceAll=true なら既存セットを置き換え、falseなら末尾に足す（入力済みの記録を消さないため）。
       セットを1つずつaddSet+updateSetで作ると保存が本数分走るので、まとめて1回で書き込む */
    addCardioSets: function (date, entryId, list, replaceAll) {
      var e = findEntry(date, entryId);
      if (!e || !list || !list.length) return;
      var made = list.map(function (src) {
        var s = emptySet(e.part);
        Object.keys(src).forEach(function (k) {
          if (Object.prototype.hasOwnProperty.call(s, k)) s[k] = cp(src[k]);
        });
        return s;
      });
      e.sets = replaceAll ? made : e.sets.concat(made);
      markDirty(date);
      save();
    },
    setMemo: function (date, text) { ensure(date).memo = text; markDirty(date); save(); },
    prevRecord: prevRecord,
    bestRecords: bestRecords,
    rankOnDate: rankOnDate,

    /* ---- 集計・ユーティリティ ---- */
    datesWithData: datesWithData,
    sizeKB: function () {
      try { return (JSON.stringify(state).length / 1024).toFixed(1); } catch (e) { return '?'; }
    },
    wipe: function () {
      try { localStorage.removeItem(KEY); } catch (e) { /* noop */ }
      load();
    },

    /* ---- クラウド同期（スプレッドシート） ---- */
    dirtyDates: function () { return Object.keys(state.dirtyDates || {}).sort(); },
    clearDirty: function (dates) {
      (dates || []).forEach(function (d) { delete state.dirtyDates[d]; });
      save();
    },
    exercisesDirty: function () {
      return !!state.dirtyExercises || !!(state.deletedExercises && state.deletedExercises.length);
    },
    clearExercisesDirty: function () { state.dirtyExercises = false; save(); },
    /* 未送信の削除（tombstone）。バックアップ時に同梱し、成功したらクリアする */
    deletedExercises: function () { return (state.deletedExercises || []).slice(); },
    clearDeletedExercises: function () { state.deletedExercises = []; save(); },

    /* ---- CSVインポート（app.js側でCSVをパース・日付ごとにグルーピングした結果を受け取り反映する） ---- */
    /* dateOrder: 対象日付の配列。byDate: { date: { order:[entryKey...], entries:{entryKey:{part,name,equip,sets}}, memo } }
       日付ごとにその日の記録を丸ごと置き換える（CSVに含まれない日付は無変更）。種目マスタに無い種目は自動登録する。 */
    applyImport: function (dateOrder, byDate) {
      dateOrder.forEach(function (date) {
        var dayData = byDate[date];
        if (!dayData) return;
        var w = ensure(date);
        w.entries = dayData.order.map(function (key) {
          var d = dayData.entries[key];
          var ex = resolveExercise(d.name, d.part, d.equip);
          var sets = d.sets.filter(function (s) { return !!s; }); // 歯抜け（セット番号の飛び）を除去
          if (!sets.length) sets = [emptySet(d.part)];
          var entry = { id: uid(), exId: ex.id, name: d.name, part: d.part, equip: d.equip || '', sets: sets };
          if (d.part === CORE_PART) { var cfg = coreConfig(d); entry.coreMode = cfg.mode; entry.coreSide = cfg.side; ex.coreMode = cfg.mode; ex.coreSide = false; }
          singleCoreEntry(entry);
          ex.coreSide = false;
          return entry;
        });
        w.memo = dayData.memo || '';
        markDirty(date);
      });
      save();
    },
    /* 種目リストを取り込む。名前+部位+器具が一致する既存種目はそのまま使い、
       無いものだけ追加する。overwriteMetadata=true はバックアップ復元用で、
       参考動画URL・フォームメモの空欄も含めてバックアップの内容に戻す。 */
    importExercises: function (list, overwriteMetadata) {
      var changed = false;
      (list || []).forEach(function (d) {
        if (!d || !d.name || !d.part) return;
        var ex = findExercise(d.name, d.part, d.equip || '');
        if (!ex) {
          ex = { id: uid(), name: d.name, part: d.part, equip: d.equip || '' };
          state.exercises.push(ex);
          changed = true;
        }
        // 復元した種目が、過去の削除控えによって後から消されないようにする
        unmarkExerciseDeleted(d.part, d.name, d.equip || '');
        if (ex.equip === 'チューブ' || ex.equip === 'バランスボール') { ex.legacyEquip = ex.equip; ex.equip = ''; }
        if (d.part === CORE_PART) { var cfg = coreConfig(d); ex.coreMode = cfg.mode; ex.coreSide = false; changed = true; }
        if (overwriteMetadata) {
          var video = d.video || '';
          var note = d.note || '';
          if ((ex.video || '') !== video || (ex.note || '') !== note) changed = true;
          ex.video = video;
          ex.note = note;
        } else {
          if (d.video && !ex.video) { ex.video = d.video; changed = true; }
          if (d.note && !ex.note) { ex.note = d.note; changed = true; }
        }
      });
      if (changed) markExercisesDirty();
      save();
    },

    /* ---- 取り込み前の自動バックアップ・復元 ---- */
    exportStateJSON: function () {
      try { return JSON.stringify(state); } catch (e) { return null; }
    },
    restoreStateJSON: function (json) {
      var previousState = state;
      try {
        var s = JSON.parse(json);
        if (!s || !s.exercises || !s.workouts) return false;
        if (!s.dirtyDates) s.dirtyDates = {};
        if (!s.deletedExercises) s.deletedExercises = [];
        state = s;
        addCoreDefaults();
        migrateSingleCore();
        migrate();
        save();
        return true;
      } catch (e) { state = previousState; return false; }
    }
  };
})();
