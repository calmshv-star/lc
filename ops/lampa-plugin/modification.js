(function () {
  'use strict';

  var INSTALL_MARKER = '__lampacVoicePriorityV1';
  var RETRY_LIMIT = 120;
  var retryCount = 0;

  function normalize(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/&(?:nbsp|amp);/g, ' ')
      .replace(/[^a-zа-я0-9]+/g, ' ')
      .replace(/^\s+|\s+$/g, '')
      .replace(/\s+/g, ' ');
  }

  function compact(value) {
    return normalize(value).replace(/\s+/g, '');
  }

  function voiceRank(title) {
    var normalized = normalize(title);
    var joined = compact(title);

    // Explicitly ad-heavy studios always go below neutral entries.
    if (
      joined.indexOf('coldfilm') !== -1 ||
      joined.indexOf('колдфильм') !== -1 ||
      joined.indexOf('rudub') !== -1 ||
      joined.indexOf('рудуб') !== -1 ||
      joined.indexOf('рудаб') !== -1 ||
      joined.indexOf('ultradox') !== -1 ||
      joined.indexOf('ультрадокс') !== -1
    ) {
      return 1000;
    }

    if (joined.indexOf('lostfilm') !== -1 || joined.indexOf('лостфильм') !== -1) return 0;
    if (joined.indexOf('hdrezka') !== -1 || joined.indexOf('хдрезка') !== -1) return 10;
    if (joined.indexOf('tvshows') !== -1 || joined.indexOf('твшоус') !== -1) return 20;

    if (
      /(^| )(дубляж|дублированный|дублированная|дублированное|дублировано)( |$)/.test(normalized) ||
      normalized.indexOf('официальный дубляж') !== -1 ||
      normalized.indexOf('полное дублирование') !== -1
    ) {
      return 30;
    }

    return 500;
  }

  function isVoiceMenu(object) {
    if (!object || !Array.isArray(object.items) || object.items.length < 2) return false;

    var title = normalize(object.title);
    return (
      title.indexOf('перевод') !== -1 ||
      title.indexOf('озвуч') !== -1 ||
      title === 'voice' ||
      title.indexOf('translation') !== -1
    );
  }

  function isFixedItem(item) {
    return !item || item.separator || item.reset || item.noenter || typeof item.title !== 'string';
  }

  function sortItems(items) {
    var result = items.slice();
    var positions = [];
    var movable = [];

    for (var i = 0; i < items.length; i++) {
      if (isFixedItem(items[i])) continue;
      positions.push(i);
      movable.push({ item: items[i], position: i, rank: voiceRank(items[i].title) });
    }

    movable.sort(function (left, right) {
      if (left.rank !== right.rank) return left.rank - right.rank;
      return left.position - right.position;
    });

    for (var j = 0; j < positions.length; j++) result[positions[j]] = movable[j].item;
    return result;
  }

  function install() {
    if (!window.Lampa || !Lampa.Select || typeof Lampa.Select.show !== 'function') return false;
    if (Lampa.Select.show[INSTALL_MARKER]) return true;

    var originalShow = Lampa.Select.show;
    var wrappedShow = function (object) {
      try {
        if (isVoiceMenu(object)) object.items = sortItems(object.items);
      } catch (error) {
        if (window.console && console.warn) console.warn('VoicePriority', error);
      }

      return originalShow.call(this, object);
    };

    wrappedShow[INSTALL_MARKER] = true;
    wrappedShow.original = originalShow;
    Lampa.Select.show = wrappedShow;
    window[INSTALL_MARKER] = true;
    return true;
  }

  if (!install()) {
    var timer = setInterval(function () {
      retryCount++;
      if (install() || retryCount >= RETRY_LIMIT) clearInterval(timer);
    }, 250);
  }
})();
