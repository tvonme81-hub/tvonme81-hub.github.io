'use strict';

(function () {
  var screen = document.getElementById('screen');
  var nav = document.getElementById('nav');
  var settingsShortcut = document.getElementById('settingsShortcut');
  var status = document.getElementById('status');
  var playback = document.getElementById('playback');
  var video = document.getElementById('video');
  var hint = document.getElementById('playHint');
  var caption = document.getElementById('caption');
  var controls = document.getElementById('playControls');
  var trackPanel = document.getElementById('trackPanel');
  var seek = document.getElementById('seek');
  var playTime = document.getElementById('playTime');
  var playDuration = document.getElementById('playDuration');
  var actions = document.getElementById('playActions');
  var labels = { home: 'Home', live: 'Live TV', movies: 'Movies', series: 'Series', favourites: 'Favourites', search: 'Search', settings: 'Settings' };
  var settings = read('profile', null);
  var locks = read('locks', {});
  var favourites = read('favourites', {});
  var pin = read('pin', '');
  var history = read('history', {});
  var aspect = read('aspect', 'fit');
  var skipOptions = [10, 30, 60];
  var forwardStep = Number(read('forwardStep', 30));
  if (skipOptions.indexOf(forwardStep) < 0) forwardStep = 30;
  var activeItem = null;
  var sampleBlob;
  var resumeAt = 0;
  var lastCheckpoint = 0;
  var categoryOrders = read('categoryOrders', {});
  var appendCatalogue;
  var focusItemId = '';
  var kind = 'home';
  var favKind = 'live';
  var group = '';
  var selectedGroups = { live: '', movies: '', series: '' };
  var focusCategory = false;
  var selected = null;
  var view = '';
  var revision = 0;
  var cache = {};
  var searchText = '';
  var searchTimer;
  var activeEditor = null;
  var player;
  var liveTimer;
  var nativeLive = false;
  var browserPlaybackAttempt = 0;
  var playing = false;
  var streamReady = false;
  var paused = false;
  var activeTicket = 0;
  var returnFocus;
  var hintTimer;
  var captionTimer;
  var controlTimer;
  var positionTimer;
  var trackTimer;
  var queuedAudio = null;
  var scrubbing = false;
  var pendingSeek = false;
  var seekTicket = 0;
  var canSeek = false;
  var subtitlesOn = false;
  var pinEntry = '';
  var wrong = 0;
  var waitUntil = 0;
  var CATALOGUE_BATCH = 24;
  var sampleTitles = {
    live: ['Summit News', 'Pulse Sport', 'Vista Entertainment'],
    movies: ['The Last Expedition', 'City of Echoes', 'Orbital Dawn'],
    series: ['Lakewood Mysteries', 'The Outriders', 'Northstar']
  };

  function read(key, fallback) {
    try { return JSON.parse(localStorage.getItem('tvPlayer.' + key)) || fallback; }
    catch (error) { return fallback; }
  }

  function save(key, value) {
    try { localStorage.setItem('tvPlayer.' + key, JSON.stringify(value)); } catch (error) { message('Browser storage is unavailable; changes may not survive closing the page.'); }
  }

  function node(tag, label, parent, className) {
    var element = document.createElement(tag);
    if (label) element.textContent = label;
    if (className) element.className = className;
    parent.appendChild(element);
    return element;
  }

  function button(label, parent, action) {
    var control = node('button', label, parent);
    control.type = 'button';
    control.addEventListener('click', action);
    return control;
  }

  function message(label) { status.textContent = label; }

  function reset(name, title) {
    view = name;
    revision += 1;
    clearTimeout(searchTimer);
    appendCatalogue = null;
    screen.textContent = '';
    screen.scrollTop = 0;
    message('Arrow keys to move  ·  OK to select  ·  Back to return');
    node('h1', title, screen);
    if (kind === 'settings') settingsShortcut.setAttribute('aria-current', 'page');
    else settingsShortcut.removeAttribute('aria-current');
    Array.prototype.forEach.call(nav.children, function (tab) {
      if (tab.dataset.kind === kind) tab.setAttribute('aria-current', 'page');
      else tab.removeAttribute('aria-current');
    });
    return revision;
  }

  function choose(next) {
    kind = next;
    group = selectedGroups[next] || '';
    focusCategory = false;
    browse();
  }

  settingsShortcut.addEventListener('click', function () { choose('settings'); });
  Object.keys(labels).filter(function (key) { return key !== 'settings'; }).forEach(function (key) {
    button(labels[key], nav, function () { choose(key); }).dataset.kind = key;
  });

  function demo(type) {
    var groups = type === 'movies' ? [{ id: 'adventure', title: 'Adventure' }, { id: 'science', title: 'Science fiction' }] :
      type === 'series' ? [{ id: 'drama', title: 'Drama' }, { id: 'science', title: 'Science fiction' }] :
      [{ id: 'news', title: 'News' }, { id: 'channels', title: 'Sport and entertainment' }];
    return { groups: groups, items: sampleTitles[type].map(function (title, index) {
      return { title: title, id: String(index + 1), kind: type, sample: true, group: groups.length ? groups[index === 0 ? 0 : 1].id : '',
        art: type === 'live' ? '' : 'art-' + type + '-' + (index + 1) + '.png' };
    }) };
  }

  function id(item) {
    return JSON.stringify([item.sample ? 'demo' : settings.server, item.sample ? '' : settings.user, item.kind, item.id]);
  }

  function browse() {
    if (kind === 'settings') return settingsScreen();
    if (kind === 'home') return homeScreen();
    if (kind === 'search') return searchScreen();
    var ticket = reset('browse', labels[kind]);
    if (kind === 'favourites') return showFavourites();
    if (!settings) {
      node('p', 'Sample catalogue. Add your TV service in Settings.', screen);
      return list(demo(kind), kind);
    }
    if (cache[kind]) return list(cache[kind], kind);
    node('p', 'Loading your catalogue…', screen);
    var category = kind;
    Provider.catalogue(settings, category).then(function (data) {
      if (ticket !== revision) return;
      cache[category] = data;
      var updated = false;
      data.items.forEach(function (item) {
        var key = id(item);
        if (favourites[key] && favourites[key].art !== item.art) { favourites[key] = item; updated = true; }
      });
      if (updated) save('favourites', favourites);
      browse();
    }).catch(function (error) {
      if (ticket !== revision) return;
      reset('browse', labels[category]);
      node('p', error.message, screen);
      button('Retry', screen, browse).focus();
    });
  }

  function picture(item, parent) {
    var kind = item.kind;
    var frame = node('span', '', parent, 'artwork artwork-' + kind);
    var symbols = { live: ['▣', '◉', '▰'], movies: ['▲', '▥', '◐'], series: ['⌂', '◆', '✦'], episode: ['▶'] };
    var choices = symbols[kind] || symbols.episode;
    var index = item.sample && Number(item.id) ? (Number(item.id) - 1) % choices.length : 0;
    frame.setAttribute('aria-hidden', 'true');
    frame.classList.add('artwork-theme-' + index);
    node('span', choices[index], frame, 'artwork-placeholder');
    var source = item.art;
    if (!source && item.sample && (kind === 'movies' || kind === 'series')) source = 'art-' + kind + '-' + item.id + '.png';
    if (!source) return;
    var img = node('img', '', frame);
    img.alt = '';
    img.referrerPolicy = 'no-referrer';
    img.onload = function () { frame.classList.add('has-artwork'); };
    img.onerror = function () { img.remove(); };
    img.src = source;
  }

  function tile(item, parent, action) {
    var label = (item.kind !== 'episode' && locks[id(item)] ? '🔒 ' : '') +
      (item.kind !== 'episode' && favourites[id(item)] ? '★ ' : '') + item.title;
    var control = button('', parent, action);
    control.classList.add('media-tile');
    picture(item, control);
    node('span', label, control, 'media-title');
    return control;
  }

  function categoryOrderKey() {
    return JSON.stringify([settings ? settings.server : '', settings ? settings.user : '', kind]);
  }

  function orderedGroups(groups) {
    var saved = categoryOrders[categoryOrderKey()] || [];
    var rank = Object.create(null);
    saved.forEach(function (value, index) { rank[value] = index; });
    return groups.map(function (entry, index) {
      return { entry: entry, rank: rank[entry.id] === undefined ? saved.length + index : rank[entry.id] };
    }).sort(function (a, b) { return a.rank - b.rank; }).map(function (row) { return row.entry; });
  }

  function categoryRail(groups, parent) {
    var rail = node('aside', '', parent, 'category-rail');
    node('h2', 'Categories', rail);
    if (groups.length > 1) {
      button('Arrange categories', rail, function () {
        if (group) arrangeCategory(groups, group);
        else chooseCategoryToArrange(groups);
      }).className = 'arrange-categories';
    }
    var choices = node('div', '', rail, 'category-options');
    var active;
    var allLabel = kind === 'live' ? 'All channels' : 'All titles';
    [{ id: '', title: allLabel }].concat(groups).forEach(function (entry) {
      var option = button(entry.title, choices, function () {
        if (group === entry.id) return;
        group = entry.id;
        selectedGroups[kind] = group;
        focusCategory = true;
        browse();
      });
      option.setAttribute('aria-pressed', String(group === entry.id));
      if (group === entry.id) active = option;
    });
    return active || choices.firstElementChild;
  }

  function backToCategories() {
    focusCategory = true;
    browse();
  }

  function chooseCategoryToArrange(groups) {
    reset('category-picker', 'Arrange categories');
    node('p', 'Choose a category to move.', screen);
    var choices = node('div', '', screen, 'rows');
    groups.forEach(function (entry) {
      button(entry.title, choices, function () { arrangeCategory(groups, entry.id); });
    });
    button('Back', screen, backToCategories);
    choices.firstElementChild.focus();
  }

  function arrangeCategory(groups, idToMove) {
    var position = groups.map(function (entry) { return entry.id; }).indexOf(idToMove);
    if (position < 0) return backToCategories();
    reset('category-order', 'Arrange categories');
    node('p', groups[position].title + ' · Position ' + (position + 1) + ' of ' + groups.length, screen);
    function place(next) {
      var order = groups.map(function (entry) { return entry.id; });
      order.splice(next, 0, order.splice(position, 1)[0]);
      categoryOrders[categoryOrderKey()] = order;
      save('categoryOrders', categoryOrders);
      group = idToMove;
      selectedGroups[kind] = group;
      backToCategories();
    }
    if (position > 0) {
      button('Move to top', screen, function () { place(0); });
      button('Move up one', screen, function () { place(position - 1); });
    }
    if (position < groups.length - 1) {
      button('Move down one', screen, function () { place(position + 1); });
      button('Move to bottom', screen, function () { place(groups.length - 1); });
    }
    button('Back', screen, backToCategories);
    screen.querySelector('button').focus();
  }

  function list(data, type) {
    var groups = orderedGroups(data.groups);
    var content = screen;
    var activeCategory;
    if (kind !== 'favourites' && groups.length) {
      if (group && !groups.some(function (entry) { return entry.id === group; })) {
        group = '';
        selectedGroups[kind] = '';
      }
      var layout = node('div', '', screen, 'catalogue-layout');
      activeCategory = categoryRail(groups, layout);
      content = node('section', '', layout, 'catalogue-content');
    }
    var entries = data.items.filter(function (item) {
      return kind === 'favourites' || !group || item.group === group;
    });
    if (!entries.length) node('p', 'Nothing in this list yet.', content);
    var cards = node('div', '', content, type === 'live' ? 'rows catalogue-cards' : 'grid catalogue-cards');
    var columns = type === 'live' ? 1 : 4;
    cards.dataset.columns = String(columns);
    var shown = 0;
    var preferred;
    function append() {
      var end = Math.min(shown + CATALOGUE_BATCH, entries.length);
      while (shown < end) {
        (function (item) {
          var card = tile(item, cards, function () {
            selected = item;
            itemScreen();
          });
          if (id(item) === focusItemId) preferred = card;
          card.addEventListener('focus', function () {
            var index = Array.prototype.indexOf.call(cards.children, card);
            if (index + columns * 2 >= shown) append();
          });
        }(entries[shown]));
        shown += 1;
      }
    }
    appendCatalogue = append;
    append();
    if (focusItemId) {
      var wanted = entries.findIndex(function (item) { return id(item) === focusItemId; });
      while (wanted >= shown) append();
    }
    if (content !== screen) content.addEventListener('scroll', function () {
      if (content.scrollHeight - content.scrollTop - content.clientHeight < 500) append();
    });
    var focus = preferred || focusCategory && activeCategory || cards.firstElementChild || activeCategory ||
      screen.querySelector('button') || nav.querySelector('[aria-current]');
    focusCategory = false;
    focusItemId = '';
    if (focus) focus.focus();
  }

  screen.addEventListener('scroll', function () {
    if (appendCatalogue && !screen.querySelector('.catalogue-content') &&
        screen.scrollHeight - screen.scrollTop - screen.clientHeight < 500) appendCatalogue();
  });

  function searchKey(value) {
    return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()
      .replace(/[\s!"#$%&'()*+,\-.\/:;<=>?@\[\]\\^_`{|}~\u2000-\u206f]+/g, ' ').trim();
  }

  function findTitles(items, query) {
    var words = query.split(' ');
    return items.map(function (item, index) {
      var title = searchKey(item.title);
      var rank = title === query ? 0 : title.indexOf(query) === 0 ? 1 :
        title.indexOf(query) !== -1 ? 2 : words.every(function (word) { return title.indexOf(word) !== -1; }) ? 3 : -1;
      return { item: item, rank: rank, index: index };
    }).filter(function (row) { return row.rank >= 0; }).sort(function (a, b) {
      return a.rank - b.rank || a.index - b.index;
    }).map(function (row) { return row.item; });
  }

  function loadSearchCatalogue(profile, targetCache) {
    return Promise.all(['live', 'movies', 'series'].map(function (type) {
      var request = !profile ? Promise.resolve(demo(type)) :
        targetCache[type] ? Promise.resolve(targetCache[type]) : Provider.catalogue(profile, type);
      return request.then(function (data) {
        if (profile) targetCache[type] = data;
        return { items: data.items };
      }).catch(function () { return { items: [], unavailable: labels[type] }; });
    }));
  }

  function selectToType(input, label) {
    var trigger = button('', input.parentNode, activate);
    input.parentNode.insertBefore(trigger, input);
    trigger.className = 'text-field-trigger';
    input.classList.add('on-demand-input');
    input.setAttribute('aria-label', label);
    input.hidden = true;
    function refresh() {
      var value = input.value;
      if (value && input.type === 'password') value = '\u2022'.repeat(Math.min(value.length, 12));
      trigger.textContent = value || input.placeholder || label;
      trigger.setAttribute('aria-label', label + (value ? ', edit value' : ', select to type'));
    }
    function activate() {
      if (activeEditor) return;
      var draft = input.value, cursor = draft.length, upper = false, symbols = false;
      var letters = '1234567890qwertyuiopasdfghjkl.zxcvbnm-_/'.split('');
      var symbolKeys = '1234567890!@#$%^&*()[]{}<>+=|\\;:\"\',.?/~`-_'.split('');
      var shade = node('section', '', document.body, 'fire-keyboard');
      shade.setAttribute('role','dialog'); shade.setAttribute('aria-modal','true'); shade.setAttribute('aria-label',label+' keyboard');
      var panel = node('div', '', shade, 'fire-keyboard-panel');
      node('h2', 'Enter ' + label, panel);
      var display = node('div', '', panel, 'fire-keyboard-value');
      display.setAttribute('aria-live','polite');
      var grid = node('div', '', panel, 'fire-keyboard-grid');
      var keys = [];
      function redrawValue() {
        display.textContent = '';
        var value = draft;
        if (input.type === 'password') value = '\u2022'.repeat(value.length);
        var start = Math.max(0, cursor - 42), end = Math.min(value.length, Math.max(cursor+16, start+42));
        node('span', (start ? '\u2026' : '') + value.slice(start,cursor), display);
        node('span', '', display, 'fire-keyboard-caret');
        node('span', value.slice(cursor,end) + (end<value.length ? '\u2026' : ''), display);
      }
      function finish(cancel, focusTrigger) {
        if (!activeEditor || activeEditor.input !== input) return;
        activeEditor = null;
        if (!cancel && input.value !== draft) {
          input.value = draft;
          input.dispatchEvent(new Event('input',{bubbles:true}));
        }
        shade.parentNode.removeChild(shade);
        refresh();
        if (focusTrigger) trigger.focus();
      }
      function insert(text) {
        var max = input.maxLength > 0 ? input.maxLength : 1024;
        if (draft.length + text.length > max) return;
        draft = draft.slice(0,cursor)+text+draft.slice(cursor); cursor+=text.length; redrawValue();
      }
      function erase() { if (cursor>0) { draft=draft.slice(0,cursor-1)+draft.slice(cursor);cursor--;redrawValue(); } }
      function action(text, fn, name) {
        var control = button(text,grid,fn);
        control.setAttribute('aria-label',name || text); keys.push(control); return control;
      }
      function render(focusIndex) {
        grid.textContent=''; keys=[];
        var charset = symbols ? symbolKeys : letters;
        charset.forEach(function(ch) { var c=upper && !symbols?ch.toUpperCase():ch; action(c,function(){insert(c);}); });
        while (keys.length % 10) { var empty=node('span','',grid); empty.setAttribute('aria-hidden','true'); keys.push(null); }
        action(upper?'abc':'ABC',function(){upper=!upper;render(keys.indexOf(document.activeElement));},'Switch case');
        action(symbols?'Letters':'Symbols',function(){symbols=!symbols;render(Math.max(0,keys.indexOf(document.activeElement)));},'Switch keyboard layout');
        action('Space',function(){insert(' ');});
        action('\u2190',function(){cursor=Math.max(0,cursor-1);redrawValue();},'Move cursor left');
        action('\u2192',function(){cursor=Math.min(draft.length,cursor+1);redrawValue();},'Move cursor right');
        action('\u232b',erase,'Delete character');
        action('Clear',function(){draft='';cursor=0;redrawValue();});
        action('Done',function(){finish(false,true);}).classList.add('keyboard-done');
        action('Cancel',function(){finish(true,true);});
        if (keys[focusIndex]) keys[focusIndex].focus(); else keys[0].focus();
      }
      function handle(event) {
        var key=event.key, index=keys.indexOf(document.activeElement), next=index;
        if (index<0) index=next=0;
        if (key==='Enter') { if(keys[index])keys[index].click(); }
        else if (key==='Escape' || (event.keyCode===10009||event.keyCode===461) || event.keyCode===65376) finish(false,true);
        else if (event.keyCode===65385) finish(true,true);
        else if (key==='Backspace') erase();
        else if (key==='ArrowUp') { next=index>=10?index-10:index; while(next>=0&&!keys[next])next--; }
        else if (key==='ArrowDown') { next=index+10; if(next>=keys.length)next=index; while(next>index&&!keys[next])next--; }
        else if (key==='ArrowLeft') { next=index%10?index-1:index; while(next>=0&&!keys[next])next--; }
        else if (key==='ArrowRight') { next=index%10<9?index+1:index; while(next<keys.length&&!keys[next])next++; if(next>=keys.length||Math.floor(next/10)!==Math.floor(index/10))next=index; }
        else if (key==='Tab') { next=index+(event.shiftKey?-1:1); if(next<0)next=keys.length-1; if(next>=keys.length)next=0; while(!keys[next])next=(next+1)%keys.length; }
        else if (key && key.length===1 && !event.ctrlKey && !event.altKey && !event.metaKey) insert(key);
        else return;
        event.preventDefault();event.stopImmediatePropagation();
        if (/^Arrow/.test(key)||key==='Tab') { if(keys[next])keys[next].focus(); }
      }
      activeEditor={input:input,finish:finish,handle:handle};
      redrawValue();render(0);
    }
    input.addEventListener('input',refresh);
    refresh();return {trigger:trigger,refresh:refresh};
  }

  function searchScreen() {
    var ticket = reset('search', 'Search');
    var form = node('form', '', screen, 'search-form');
    var input = node('input', '', form);
    input.type = 'search';
    input.autocomplete = 'off';
    input.maxLength = 100;
    input.placeholder = 'Channel, movie or series name';
    input.setAttribute('aria-label', 'Search for a channel, movie or series');
    input.value = searchText;
    var searchEditor = selectToType(input, 'Search');
    var submit = node('button', 'Search', form);
    var results = node('div', '', screen, 'search-results');
    var profile = settings;
    var targetCache = cache;
    var pending;
    var sequence = 0;

    function run(focusResult, retry) {
      clearTimeout(searchTimer);
      var query = searchKey(input.value);
      searchText = input.value;
      var runId = ++sequence;
      appendCatalogue = null;
      results.textContent = '';
      if (!query) return;
      node('p', 'Searching…', results);
      if (!pending || retry) pending = loadSearchCatalogue(profile, targetCache);
      pending.then(function (parts) {
        if (ticket !== revision || runId !== sequence) return;
        results.textContent = '';
        var unavailable = parts.filter(function (part) { return part.unavailable; })
          .map(function (part) { return part.unavailable; });
        if (unavailable.length) {
          node('p', 'Could not search ' + unavailable.join(', ') + '.', results);
          button('Retry', results, function () { run(true, true); });
        }
        var items = Array.prototype.concat.apply([], parts.map(function (part) { return part.items; }));
        var matches = findTitles(items, query);
        if (!matches.length) {
          if (unavailable.length < parts.length) node('p', 'No matching titles.', results);
          if (focusResult) submit.focus();
          return;
        }
        node('p', matches.length + (matches.length === 1 ? ' result' : ' results'), results);
        var cards = node('div', '', results, 'rows catalogue-cards');
        cards.dataset.columns = '1';
        var shown = 0;
        var preferred;
        function append() {
          var end = Math.min(shown + CATALOGUE_BATCH, matches.length);
          matches.slice(shown, end).forEach(function (item) {
            var card = tile(item, cards, function () {
              selected = item;
              itemScreen();
            });
            node('span', labels[item.kind], card, 'search-kind');
            if (focusItemId && id(item) === focusItemId) preferred = card;
            card.addEventListener('focus', function () {
              if (Array.prototype.indexOf.call(cards.children, card) + 2 >= shown) append();
            });
          });
          shown = end;
        }
        appendCatalogue = append;
        append();
        if (focusItemId) {
          var wanted = matches.findIndex(function (item) { return id(item) === focusItemId; });
          while (wanted >= shown) append();
        }
        focusItemId = '';
        if (preferred) preferred.focus();
        else if (focusResult) cards.firstElementChild.focus();
      });
    }

    form.addEventListener('submit', function (event) {
      event.preventDefault();
      run(true, false);
    });
    input.addEventListener('input', function () {
      searchText = input.value;
      sequence += 1;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () { run(false, false); }, 240);
    });
    searchEditor.trigger.focus();
    if (searchText) run(false, false);
  }

  function historyScope() {
    return JSON.stringify(settings ? [settings.server, settings.user] : ['sample']);
  }

  function historyKey(item) {
    return JSON.stringify([historyScope(), item.kind, item.id]);
  }

  function checkHistory(items, predicate) {
    return items.filter(function (entry) { return entry.scope === historyScope() && predicate(entry); })
      .sort(function (a, b) { return b.watchedAt - a.watchedAt; });
  }

  function writeHistory() {
    Object.keys(history).sort(function (a, b) {
      return history[b].watchedAt - history[a].watchedAt;
    }).slice(150).forEach(function (key) { delete history[key]; });
    save('history', history);
  }

  function homeScreen(focusKey, focusSection, oldIndex) {
    reset('home', 'Home');
    var heading = screen.firstElementChild;
    heading.className = 'home-brand';
    var logo = node('img', '', heading);
    logo.alt = 'TvOnME';
    heading.setAttribute('aria-label', 'Home');
    heading.firstChild.nodeValue = '';
    logo.addEventListener('error', function () {
      heading.className = '';
      heading.textContent = 'Home';
    });
    logo.src = 'art-tvonme-wordmark.png';
    var log = Object.keys(history).map(function (key) { return history[key]; });
    var recent = checkHistory(log, function (entry) { return entry.recent; });
    var resume = checkHistory(log, function (entry) { return entry.progress >= 3; });
    var saved = Object.keys(favourites).filter(function (key) {
      var item = favourites[key];
      return Boolean(item.sample) === !settings && key === id(item);
    }).map(function (key) { return favourites[key]; });
    var columns = node('div', '', screen, 'home-columns');
    function shelf(title, entries, empty, render) {
      var section = node('section', '', columns, 'home-section');
      node('h2', title, section);
      if (!entries.length) node('p', empty, section);
      var rail = node('div', '', section, 'home-rail');
      entries.forEach(function (entry, index) { render(entry, rail, index); });
      return section;
    }
    function watched(entry, rail, index, continuing) {
      var row = node('div', '', rail, 'home-card');
      var item = entry.item;
      var key = historyKey(item);
      var section = continuing ? 'resume' : 'recent';
      var play = tile(item, row, function () {
        if (item.kind === 'live' && locks[id(item)]) {
          selected = item;
          return askPin('Channel locked · enter PIN', function () { start(item); });
        }
        start(item, continuing ? entry.progress : 0);
      });
      play.dataset.historyKey = key;
      play.dataset.shelf = section;
      play.dataset.index = String(index);
      if (continuing) node('span', 'Resume at ' + clock(entry.progress), play.querySelector('.media-title'), 'resume-time');
      var remove = button(continuing ? 'Remove' : 'Delete', row, function () {
        if (continuing) entry.progress = 0;
        else entry.recent = false;
        if (!entry.recent && !entry.progress) delete history[key];
        writeHistory();
        homeScreen(key, section, index);
      });
      remove.setAttribute('aria-label', (continuing ? 'Remove from Continue Watching: ' : 'Delete from Recently Watched: ') + item.title);
    }
    shelf('Recently Watched', recent, 'Titles you play will appear here.', function (entry, rail, index) {
      watched(entry, rail, index, false);
    });
    shelf('Continue Watching', resume, 'Unfinished movies and episodes will appear here.', function (entry, rail, index) {
      watched(entry, rail, index, true);
    });
    var favouriteSection = shelf('Favourites', saved.slice(0, 12), 'Add a channel, movie or series to see it here.', function (item, rail) {
      tile(item, node('div', '', rail, 'home-card'), function () {
        selected = item;
        itemScreen();
      });
    });
    if (saved.length) button('View all favourites', favouriteSection, function () { choose('favourites'); });
    var matching = Array.prototype.filter.call(screen.querySelectorAll('[data-shelf]'), function (control) {
      return control.dataset.shelf === focusSection;
    });
    var next = matching.filter(function (control) { return control.dataset.historyKey === focusKey; })[0] ||
      matching[Math.min(oldIndex || 0, matching.length - 1)] || screen.querySelector('button') || nav.querySelector('[aria-current]');
    if (next) next.focus();
  }

  function recordStart(item) {
    var key = historyKey(item);
    var entry = history[key] || { scope: historyScope(), progress: 0 };
    entry.item = item;
    entry.recent = true;
    entry.watchedAt = Date.now();
    entry.progress = resumeAt;
    history[key] = entry;
    writeHistory();
  }

  function checkpoint(completed) {
    if (!activeItem || !streamReady) return;
    var entry = history[historyKey(activeItem)];
    if (!entry) return;
    var total = duration();
    var current = position();
    if (!canSeek) return;
    var progress;
    if (completed || (isFinite(total) && total > 0 && current >= total - Math.min(10, total * .05))) {
      progress = 0;
    } else if (!pendingSeek && current >= 3 && isFinite(total) && total > 0) {
      progress = Math.floor(current);
    } else return;
    if (entry.progress === progress) return;
    entry.progress = progress;
    writeHistory();
  }

  function showFavourites() {
    var tabs = node('div', '', screen, 'toolbar');
    ['live', 'movies', 'series'].forEach(function (type) {
      var tab = button(labels[type], tabs, function () { favKind = type; browse(); });
      if (type === favKind) tab.setAttribute('aria-current', 'page');
    });
    var items = Object.keys(favourites).filter(function (key) {
      var item = favourites[key];
      return item.kind === favKind && Boolean(item.sample) === !settings && key === id(item);
    }).map(function (key) { return favourites[key]; });
    var restoringItem = Boolean(focusItemId);
    list({ groups: [], items: items }, favKind);
    if (!restoringItem) tabs.querySelector('[aria-current]').focus();
    if (!settings || cache[favKind] || !items.some(function (item) { return typeof item.art === 'undefined'; })) return;
    var ticket = revision;
    var category = favKind;
    Provider.catalogue(settings, category).then(function (data) {
      if (ticket !== revision) return;
      cache[category] = data;
      data.items.forEach(function (item) {
        var key = id(item);
        if (favourites[key]) favourites[key] = item;
      });
      save('favourites', favourites);
      browse();
    }).catch(function () { /* Saved items remain available with placeholders. */ });
  }

  function sampleDetails(item) {
    var plots = {
      'The Last Expedition': 'A mountain rescue team follows a missing explorer’s last signal into an uncharted pass.',
      'City of Echoes': 'An investigator follows a trail of strange recordings through a city that never sleeps.',
      'Orbital Dawn': 'A stranded crew races to repair its spacecraft before the next sunrise.',
      'Lakewood Mysteries': 'A small-town detective investigates a disappearance near a secluded lakeside cabin.',
      'The Outriders': 'A displaced crew crosses a remote frontier in search of a place to start again.',
      'Northstar': 'A navigator discovers an unexplained signal while charting the edge of known space.'
    };
    if (item.kind === 'live') return { programme: 'Sample broadcast', plot: 'A short test of live channel playback.', runtime: '1 min' };
    return { plot: plots[item.title.split(' · ')[0]] || 'A short sample episode for testing playback.',
      cast: 'Alex Morgan, Jamie Rivera', genre: item.group === 'science' ? 'Science fiction' :
        item.kind === 'movies' ? 'Adventure' : 'Drama', runtime: '1 min' };
  }

  function showDetails(item, parent, ticket) {
    var box = node('section', '', parent, 'title-details');
    box.setAttribute('aria-label', item.kind === 'live' ? 'Now playing' : 'About this title');
    function display(details, loading) {
      box.textContent = '';
      if (details.programme) node('h2', 'Now playing · ' + details.programme, box);
      else if (item.kind !== 'live') node('h2', 'About this title', box);
      var hasDetails = details.plot || details.cast || details.genre || details.runtime || details.programme;
      if (details.genre || details.runtime) {
        var facts = node('div', '', box, 'title-facts');
        if (details.genre) node('span', details.genre, facts);
        if (details.runtime) node('span', details.runtime + (item.kind === 'series' ? ' per episode' : ''), facts);
      }
      if (details.plot) node('p', details.plot, box, 'title-plot');
      if (details.cast) {
        var cast = node('p', '', box, 'title-cast');
        node('strong', 'Cast ', cast);
        node('span', details.cast, cast);
      }
      if (!hasDetails) node('p', loading ? 'Loading details…' :
        item.kind === 'live' ? 'No current programme details supplied.' : 'No title details supplied.', box);
    }
    if (item.sample) return display(sampleDetails(item), false);
    var basic = item.meta || {};
    display(basic, true);
    Provider.details(settings, item).then(function (details) {
      if (ticket !== revision) return;
      var merged = {};
      Object.keys(basic).concat(Object.keys(details)).forEach(function (key) {
        merged[key] = details[key] || basic[key];
      });
      display(merged, false);
    }).catch(function () {
      if (ticket === revision) display(basic, false);
    });
  }

  function itemScreen() {
    var item = selected;
    var key = id(item);
    var ticket = reset('detail', item.title);
    var layout = node('div', '', screen, 'title-layout');
    picture(item, node('div', '', layout, 'detail-artwork'));
    var information = node('div', '', layout, 'title-information');
    var itemActions = node('div', '', information, 'toolbar');
    button(item.kind === 'series' ? 'Browse episodes' : 'Play', itemActions, function () {
      if (item.kind === 'series') return showEpisodes(item);
      if (locks[key]) return askPin('Channel locked · enter PIN', function () { start(item); });
      start(item);
    }).focus();
    button(favourites[key] ? 'Remove from favourites' : 'Add to favourites', itemActions, function () {
      if (favourites[key]) delete favourites[key];
      else favourites[key] = item;
      save('favourites', favourites);
      itemScreen();
    });
    if (item.kind === 'live') {
      button(locks[key] ? 'Remove channel lock' : 'Lock channel', itemActions, function () {
        var changeLock = function () {
          if (locks[key]) delete locks[key]; else locks[key] = true;
          save('locks', locks);
          itemScreen();
        };
        if (pin) askPin('Enter your PIN', changeLock);
        else createPin(changeLock);
      });
    }
    button('Back', itemActions, backToItemList);
    showDetails(item, information, ticket);
  }

  function backToItemList() {
    if (selected && selected.kind === 'episode' && selected.parentSeries) {
      selected = selected.parentSeries;
      return showEpisodes(selected);
    }
    if (selected && kind !== 'home') focusItemId = id(selected);
    browse();
  }

  function showEpisodes(item) {
    var ticket = reset('episodes', item.title);
    button('Back', screen, itemScreen).focus();
    var listArea = node('div', '', screen, 'rows');
    var loading = node('p', 'Loading episodes…', listArea);
    var episodes = item.sample ? Promise.resolve([{ kind: 'episode', sample: true, id: item.id + '-1', title: item.title + ' · S1 E1', art: item.art }]) :
      Provider.episodes(settings, item);
    episodes.then(function (entries) {
      if (ticket !== revision) return;
      loading.remove();
      if (!entries.length) node('p', 'No episodes available.', listArea);
      entries.forEach(function (episode) {
        tile(episode, listArea, function () {
          selected = Object.assign({}, episode, { parentSeries: item });
          itemScreen();
        });
      });
    }).catch(function (error) {
      if (ticket === revision) loading.textContent = error.message;
    });
  }

  function keypad(title, accept, exit) {
    reset('pin', title);
    pinEntry = '';
    var dots = node('p', '○ ○ ○ ○', screen);
    var keys = node('div', '', screen, 'keypad');
    function digit(value) {
      if (value === 'Delete') pinEntry = pinEntry.slice(0, -1);
      else if (pinEntry.length < 4) pinEntry += value;
      dots.textContent = ('●'.repeat(pinEntry.length) + '○'.repeat(4 - pinEntry.length)).split('').join(' ');
      if (pinEntry.length === 4) accept(pinEntry, function () { pinEntry = ''; dots.textContent = '○ ○ ○ ○'; });
    }
    ['1','2','3','4','5','6','7','8','9','Delete','0'].forEach(function (value) {
      var key = button(value, keys, function () { digit(value); });
      key.dataset.digit = value;
    });
    button('Cancel', screen, exit);
    keys.firstChild.focus();
  }

  function createPin(done) {
    var exit = selected && view === 'detail' ? itemScreen : settingsScreen;
    keypad('Choose a four-digit PIN', function (first) {
      keypad('Confirm your PIN', function (second, clear) {
        if (first !== second) { clear(); message('PINs did not match. Re-enter your confirmation.'); return; }
        pin = first;
        save('pin', pin);
        done();
      }, exit);
    }, exit);
  }

  function askPin(title, done) {
    var exit = view === 'settings' ? settingsScreen : view === 'home' ? homeScreen : itemScreen;
    keypad(title, function (entry, clear) {
      if (Date.now() < waitUntil) { clear(); message('Please wait 30 seconds after too many attempts.'); return; }
      if (entry !== pin) {
        wrong += 1;
        if (wrong >= 5) { wrong = 0; waitUntil = Date.now() + 30000; }
        clear();
        message('Incorrect PIN.');
        return;
      }
      wrong = 0;
      exit();
      done();
    }, exit);
  }

  function maskedValue(value) {
    var characters = Array.from(String(value || ''));
    var visible = Math.min(4, Math.max(0, characters.length - 1));
    return '••••••' + (visible ? characters.slice(-visible).join('') : '');
  }

  function settingsScreen(edit) {
    var ticket = reset('settings', 'Settings');
    if (document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen) {
      button(document.fullscreenElement || document.webkitFullscreenElement ? 'Exit full screen' : 'Full screen', screen, toggleFullscreen);
    }
    var current = settings;
    var editing = edit === true;
    if (current && !editing) {
      var fields = node('dl', '', screen, 'saved-connection');
      [['Server URL', 'server'], ['Username', 'user'], ['Password', 'password']].forEach(function (field) {
        node('dt', field[0], fields);
        node('dd', maskedValue(current[field[1]]), fields);
      });
      button('Edit connection', screen, function () { settingsScreen(true); }).focus();
      button('Disconnect and open sample catalogue', screen, function () {
        settings = null;
        cache = {};
        save('profile', null);
        choose('live');
      });
      pinSetting();
      return;
    }
    if (editing && current) node('p', 'Leave a field blank to keep its saved value.', screen);
    node('p', 'Use an HTTPS TV service that permits browser access. Login details are saved only in this browser; disconnect to clear them.', screen);
    var form = node('form', '', screen);
    form.autocomplete = 'off';
    function field(label, mode) {
      var block = node('div', '', form, 'connection-field');
      node('div', label, block, 'connection-label');
      var input = node('input', '', block);
      input.type = mode;
      input.autocomplete = 'off';
      input.placeholder = current ? 'Keep saved value' : label;
      input.editor = selectToType(input, label);
      return input;
    }
    var server = field('Server URL', 'url');
    var user = field('Username', 'text');
    var pass = field('Password', 'password');
    var showPassword = button('Show password', form, function () {
      setPasswordVisible(pass.type === 'password');
    });
    showPassword.setAttribute('aria-pressed', 'false');
    function setPasswordVisible(visible) {
      pass.type = visible ? 'text' : 'password';
      showPassword.textContent = visible ? 'Hide password' : 'Show password';
      showPassword.setAttribute('aria-pressed', String(visible));
      pass.editor.refresh();
    }
    var connect = node('button', current ? 'Save connection' : 'Connect TV service', form);
    form.addEventListener('submit', function (event) {
      event.preventDefault();
      if (connect.disabled) return;
      setPasswordVisible(false);
      try {
        var profile = Provider.settings(server.value.trim() || (current && current.server) || '',
          user.value.trim() || (current && current.user) || '', pass.value || (current && current.password) || '');
        connect.disabled = true;
        message('Checking your connection…');
        Provider.signIn(profile).then(function (verified) {
          if (ticket !== revision) return;
          save('profile', verified);
          settings = verified;
          cache = {};
          choose('live');
          message('TV service connected.');
        }).catch(function (error) {
          if (ticket !== revision) return;
          connect.disabled = false;
          message(error.message);
        });
      } catch (error) { message(error.message); connect.disabled = false; }
    });
    if (current) button('Cancel', screen, function () { settingsScreen(); });
    else pinSetting();
    server.editor.trigger.focus();
  }

  function pinSetting() {
    button(pin ? 'Change channel PIN' : 'Set channel PIN', screen, function () {
      if (pin) askPin('Enter your current PIN', function () { createPin(settingsScreen); });
      else createPin(settingsScreen);
    });
  }

  function showHint(label, keep) {
    clearTimeout(hintTimer);
    hint.textContent = label;
    hint.hidden = false;
    if (!keep) hintTimer = setTimeout(function () { hint.hidden = true; }, 3500);
  }

  function start(item, resume) {
    var url;
    try { url = Provider.stream(settings, item); }
    catch (error) { message(error.message); return; }
    var ticket = ++activeTicket;
    activeItem = item;
    resumeAt = Number(resume) || 0;
    lastCheckpoint = Date.now();
    returnFocus = document.activeElement;
    playing = true;
    streamReady = false;
    paused = false;
    canSeek = item.kind !== 'live';
    subtitlesOn = false;
    queuedAudio = null;
    subtitles.hidden = false;
    audio.hidden = true;
    pendingSeek = false;
    scrubbing = false;
    playback.hidden = false;
    document.body.classList.add('playing');
    showHint('Opening ' + item.title + '…', true);
    player = null;
    playback.classList.remove('native');
    video.hidden = false;
    video.textContent = '';
    if (item.sample) {
      var sampleTrack = node('track', '', video);
      sampleTrack.kind = 'subtitles';
      sampleTrack.label = 'English';
      sampleTrack.srclang = 'en';
      sampleTrack.src = 'sample-en.vtt';
    }
    playPause.textContent = 'Pause';
    refreshPosition();
    revealControls(true);
    var urls = item.kind === 'live' && !item.sample ? Provider.liveAlternatives(settings, item) : [url];
    var next = 0;
    function tryNext() {
      if (ticket !== activeTicket) return;
      clearTimeout(liveTimer);
      var attempt = ++browserPlaybackAttempt;
      video.onerror = null;
      video.onplaying = null;
      video.onended = null;
      video.pause();
      video.removeAttribute('src');
      video.load();
      if (next >= urls.length) {
        stop();
        message('Playback unavailable in this browser. Check HTTPS, stream format and TV codec support.');
        return;
      }
      var value = urls[next++];
      var failed = function () {
        if (ticket !== activeTicket || attempt !== browserPlaybackAttempt) return;
        if (streamReady) { stop(); message('Playback was interrupted or this format is unsupported.'); return; }
        tryNext();
      };
      var started = function () {
        if (ticket !== activeTicket || attempt !== browserPlaybackAttempt || streamReady) return;
        clearTimeout(liveTimer);
        ready(item);
      };
      video.onerror = failed;
      video.onplaying = started;
      video.onended = function () { if (ticket === activeTicket && attempt === browserPlaybackAttempt) stop(true); };
      video.muted = false;
      video.volume = 1;
      video.src = value;
      liveTimer = setTimeout(function () { if (!streamReady) failed(); }, 25000);
      try {
        var result = video.play();
        if (result && typeof result.then === 'function') result.then(started).catch(failed);
      } catch (error) { failed(); }
    }
    tryNext();
  }

  function stop(completed) {
    clearTimeout(liveTimer);
    browserPlaybackAttempt += 1;
    video.onplaying = null;
    checkpoint(completed === true);
    activeItem = null;
    activeTicket += 1;
    playing = false;
    streamReady = false;
    clearTimeout(hintTimer);
    clearTimeout(controlTimer);
    clearInterval(positionTimer);
    clearInterval(trackTimer);
    queuedAudio = null;
    clearCaption();
    controls.hidden = true;
    trackPanel.hidden = true;
    if (player) {
      try { player.close(); } catch (error) { /* Already closed. */ }
      player = null;
    }
    video.onerror = null;
    video.onended = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    if (sampleBlob) { URL.revokeObjectURL(sampleBlob); sampleBlob = null; }
    document.body.classList.remove('playing');
    playback.hidden = true;
    if (kind === 'home' && view === 'home') homeScreen();
    else if (returnFocus) returnFocus.focus();
  }

  function togglePlayback() {
    if (!streamReady) return;
    try {
      if (paused) {
        if (player) {
          player.play();
          if (queuedAudio !== null) {
            try { player.setSelectTrack('AUDIO', queuedAudio); }
            catch (error) { showHint('This stream could not switch audio.'); }
            queuedAudio = null;
          }
        } else { var result = video.play(); if (result && result.catch) result.catch(function () { showHint('Unable to resume playback.', true); }); }
      } else if (player) player.pause();
      else video.pause();
      paused = !paused;
      playPause.textContent = paused ? 'Play' : 'Pause';
      revealControls(true);
    } catch (error) { showHint('Playback control unavailable for this stream.', true); }
  }

  function clearCaption() {
    clearTimeout(captionTimer);
    caption.hidden = true;
    caption.textContent = '';
  }

  function ready(item) {
    clearTimeout(liveTimer);
    streamReady = true;
    refreshPosition();
    recordStart(item);
    applyAspect(aspect);
    if (resumeAt > 0) jump(resumeAt);
    positionTimer = setInterval(function () {
      refreshPosition();
      if (Date.now() - lastCheckpoint >= 5000) {
        checkpoint(false);
        lastCheckpoint = Date.now();
      }
    }, 500);
    refreshTrackButtons();
    trackTimer = setInterval(refreshTrackButtons, 2000);
    showHint(item.title + ' · Back to list');
    revealControls(true);
  }

  function clock(seconds) {
    var total = Math.max(0, Math.floor(seconds || 0));
    var minutes = Math.floor(total / 60);
    var rest = String(total % 60);
    return minutes + ':' + (rest.length < 2 ? '0' : '') + rest;
  }

  function duration() {
    try { return player ? player.getDuration() / 1000 : video.duration; }
    catch (error) { return 0; }
  }

  function position() {
    try { return player ? player.getCurrentTime() / 1000 : video.currentTime; }
    catch (error) { return 0; }
  }

  function refreshPosition() {
    var total = streamReady ? duration() : 0;
    var enabled = canSeek && isFinite(total) && total > 0;
    seek.disabled = !enabled;
    backTen.disabled = !enabled;
    forwardButton.disabled = !enabled;
    intervalButton.hidden = !enabled;
    seek.max = enabled ? String(total) : '0';
    playDuration.textContent = enabled ? clock(total) : (canSeek ? '—' : 'LIVE');
    if (!scrubbing && !pendingSeek) {
      var current = streamReady ? position() : 0;
      seek.value = enabled ? String(current) : '0';
      playTime.textContent = clock(current);
    }
  }

  function jump(target) {
    var total = duration();
    if (!streamReady || !canSeek || !isFinite(total) || total <= 0) {
      showHint('Seeking is unavailable for this stream.');
      return;
    }
    var next = Math.min(Math.max(0, target), Math.max(0, total - 0.25));
    var ticket = activeTicket;
    var request = ++seekTicket;
    seek.value = String(next);
    playTime.textContent = clock(next);
    clearCaption();
    function failed() {
      if (ticket !== activeTicket || request !== seekTicket) return;
      pendingSeek = false;
      refreshPosition();
      showHint('This stream could not seek to that position.');
    }
    try {
      if (player) {
        pendingSeek = true;
        player.seekTo(Math.round(next * 1000), function () {
          if (ticket !== activeTicket || request !== seekTicket) return;
          pendingSeek = false;
          refreshPosition();
        }, failed);
      } else video.currentTime = next;
    } catch (error) { failed(); }
    revealControls(false);
  }

  function revealControls(focus) {
    controls.hidden = false;
    clearTimeout(controlTimer);
    if (focus) playPause.focus();
    controlTimer = setTimeout(function () {
      if (!paused && trackPanel.hidden && !scrubbing && streamReady) controls.hidden = true;
    }, 7000);
  }

  function getTracks(type) {
    if (player) return (player.getTotalTrackInfo() || []).filter(function (track) { return track.type === type; });
    var list = type === 'TEXT' ? video.textTracks : video.audioTracks;
    return list ? Array.prototype.slice.call(list) : [];
  }

  function refreshTrackButtons() {
    if (!streamReady) return;
    try {
      var available = player ? player.getTotalTrackInfo() || [] : [];
      subtitles.hidden = false;
      audio.hidden = !(player ? available.some(function (track) { return track.type === 'AUDIO'; }) :
        video.audioTracks && video.audioTracks.length);
      if (document.activeElement === audio && audio.hidden) playPause.focus();
    } catch (error) { /* Some streams report tracks only after playback starts. */ }
  }

  function trackLabel(track, index, type) {
    var info = {};
    if (track.extra_info) {
      try { info = typeof track.extra_info === 'string' ? JSON.parse(track.extra_info) : track.extra_info; }
      catch (error) { info = {}; }
    }
    var language = track.label || track.language || info.track_lang || info.language;
    var names = { en:'English', eng:'English', es:'Spanish', spa:'Spanish', fr:'French', fra:'French',
      fre:'French', de:'German', deu:'German', ger:'German', ar:'Arabic', ara:'Arabic',
      ur:'Urdu', urd:'Urdu', hi:'Hindi', hin:'Hindi', it:'Italian', ita:'Italian' };
    if (language && !/^(und|unknown)$/i.test(language)) return names[String(language).toLowerCase()] || language;
    return (type === 'TEXT' ? 'Subtitle track ' : 'Audio track ') + (index + 1);
  }

  var trackOrigin;
  function closeTracks() {
    trackPanel.hidden = true;
    if (trackOrigin) trackOrigin.focus();
    revealControls(false);
  }

  function openTracks(type, origin) {
    if (!streamReady) return;
    var tracks;
    var current = [];
    trackOrigin = origin;
    trackPanel.textContent = '';
    trackPanel.hidden = false;
    node('h2', type === 'TEXT' ? 'Subtitles' : 'Audio language', trackPanel).id = 'trackTitle';
    try {
      tracks = getTracks(type);
    } catch (error) { tracks = []; }
    try {
      if (player) current = player.getCurrentStreamInfo() || [];
    } catch (error) { /* Track choices may still be available while paused. */ }
    var choices = node('div', '', trackPanel, 'track-choices');
    function chooseTrack(track) {
      try {
        if (player) {
          if (type === 'TEXT') {
            if (track) player.setSelectTrack('TEXT', track.index);
            player.setSilentSubtitle(!track);
          } else {
            if (paused) {
              queuedAudio = track.index;
              showHint('Audio will switch when playback resumes.');
              closeTracks();
              return;
            }
            player.setSelectTrack('AUDIO', track.index);
          }
        } else {
          tracks.forEach(function (entry) {
            if (type === 'TEXT') entry.mode = entry === track ? 'showing' : 'disabled';
            else entry.enabled = entry === track;
          });
        }
        if (type === 'TEXT') { subtitlesOn = Boolean(track); clearCaption(); }
        closeTracks();
      } catch (error) {
        showHint('This stream could not switch tracks.');
        closeTracks();
      }
    }
    if (type === 'TEXT' && tracks.length) {
      button('Off', choices, function () { chooseTrack(null); }).setAttribute('aria-pressed', String(!subtitlesOn));
    }
    tracks.forEach(function (track, index) {
      var active = player && type === 'AUDIO' && queuedAudio !== null ? queuedAudio === track.index :
        player ? (type !== 'TEXT' || subtitlesOn) && current.some(function (entry) {
        return entry.type === type && entry.index === track.index;
      }) : type === 'TEXT' ? track.mode === 'showing' : track.enabled;
      button(trackLabel(track, index, type), choices, function () {
        chooseTrack(track);
      }).setAttribute('aria-pressed', String(Boolean(active)));
    });
    if (!tracks.length) node('p', type === 'TEXT' ? 'No subtitle tracks available.' : 'No selectable audio tracks available.', choices);
    button('Close', choices, closeTracks);
    choices.querySelector('button').focus();
  }

  var aspects = {
    fit: ['Fit to screen', 'PLAYER_DISPLAY_MODE_LETTER_BOX', 'contain'],
    original: ['Original aspect ratio', 'PLAYER_DISPLAY_MODE_AUTO_ASPECT_RATIO', 'contain'],
    full: ['Fill screen', 'PLAYER_DISPLAY_MODE_FULL_SCREEN', 'fill'],
    classic: ['4:3 frame', 'PLAYER_DISPLAY_MODE_LETTER_BOX', 'contain']
  };

  function applyAspect(mode) {
    var setting = aspects[mode];
    if (!setting) return false;
    try {
      if (player) {
        if (mode === 'classic') player.setDisplayRect(240, 0, 1440, 1080);
        else player.setDisplayRect(0, 0, 1920, 1080);
        player.setDisplayMethod(setting[1]);
      } else {
        video.style.objectFit = setting[2];
        video.style.width = mode === 'classic' ? '75%' : '100%';
        video.style.marginLeft = mode === 'classic' ? '12.5%' : '0';
      }
      return true;
    } catch (error) {
      showHint('This stream could not change screen size.');
      return false;
    }
  }

  function openAspect() {
    if (!streamReady) return;
    trackOrigin = size;
    trackPanel.textContent = '';
    trackPanel.hidden = false;
    node('h2', 'Screen size', trackPanel).id = 'trackTitle';
    var choices = node('div', '', trackPanel, 'track-choices');
    var current;
    Object.keys(aspects).forEach(function (mode) {
      var option = button(aspects[mode][0], choices, function () {
        if (applyAspect(mode)) {
          aspect = mode;
          save('aspect', aspect);
        }
        closeTracks();
      });
      option.setAttribute('aria-pressed', String(aspect === mode));
      if (mode === aspect) current = option;
    });
    button('Close', choices, closeTracks);
    (current || choices.firstElementChild).focus();
  }

  function skipBy(seconds) {
    jump((pendingSeek ? Number(seek.value) : position()) + seconds);
  }

  function openSkipInterval() {
    trackOrigin = intervalButton;
    trackPanel.textContent = '';
    trackPanel.hidden = false;
    node('h2', 'Forward skip interval', trackPanel).id = 'trackTitle';
    var choices = node('div', '', trackPanel, 'track-choices');
    var active;
    skipOptions.forEach(function (seconds) {
      var option = button(seconds + ' seconds', choices, function () {
        forwardStep = seconds;
        save('forwardStep', seconds);
        forwardButton.textContent = '+' + seconds + ' s';
        closeTracks();
      });
      option.setAttribute('aria-pressed', String(seconds === forwardStep));
      if (seconds === forwardStep) active = option;
    });
    button('Close', choices, closeTracks);
    (active || choices.firstElementChild).focus();
  }

  function toggleFullscreen() {
    try {
      var doc = document;
      var element = doc.documentElement;
      var result;
      if (doc.fullscreenElement || doc.webkitFullscreenElement) {
        if (doc.exitFullscreen) result = doc.exitFullscreen();
        else if (doc.webkitExitFullscreen) result = doc.webkitExitFullscreen();
      } else if (element.requestFullscreen) result = element.requestFullscreen();
      else if (element.webkitRequestFullscreen) result = element.webkitRequestFullscreen();
      else { message('This browser does not support full-screen mode.'); return; }
      if (result && result.catch) result.catch(function () { showHint('Full-screen mode is not available.'); });
    } catch (error) { showHint('Full-screen mode is not available.'); }
  }
  button('Back', actions, function () { stop(); });
  var backTen = button('−10 s', actions, function () { skipBy(-10); });
  var playPause = button('Pause', actions, togglePlayback);
  var forwardButton = button('+' + forwardStep + ' s', actions, function () { skipBy(forwardStep); });
  var intervalButton = button('Skip interval', actions, openSkipInterval);
  var subtitles = button('Subtitles', actions, function () { openTracks('TEXT', subtitles); });
  var audio = button('Audio language', actions, function () { openTracks('AUDIO', audio); });
  var size = button('Screen size', actions, openAspect);
  if (document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen) button('Full screen', actions, toggleFullscreen);
  seek.addEventListener('input', function () {
    scrubbing = true;
    playTime.textContent = clock(Number(seek.value));
    revealControls(false);
  });
  seek.addEventListener('change', function () { scrubbing = false; jump(Number(seek.value)); });
  seek.addEventListener('blur', function () { scrubbing = false; });
  seek.addEventListener('touchcancel', function () { scrubbing = false; refreshPosition(); });
  playback.addEventListener('mousemove', function () { if (playing) revealControls(false); });

  function playbackKeys(event) {
    var key = event.key;
    var code = event.keyCode;
    if (code === 412 || code === 417) {
      event.preventDefault();
      skipBy(code === 412 ? -10 : forwardStep);
      return;
    }
    if (code === 10252 || code === 19 || code === 415) {
      event.preventDefault();
      if (code === 10252 || (code === 19 && !paused) || (code === 415 && paused)) togglePlayback();
      return;
    }
    if (controls.hidden && (/^Arrow/.test(key) || key === 'Enter')) {
      event.preventDefault();
      revealControls(true);
      return;
    }
    if (/^Arrow/.test(key)) {
      event.preventDefault();
      revealControls(false);
      var here = document.activeElement;
      if (here === seek && (key === 'ArrowLeft' || key === 'ArrowRight')) {
        skipBy(key === 'ArrowLeft' ? -10 : forwardStep);
        return;
      }
      var horizontal = key === 'ArrowLeft' || key === 'ArrowRight';
      var options = Array.prototype.slice.call((trackPanel.hidden ? actions : trackPanel).querySelectorAll('button:not([disabled]):not([hidden])'));
      if (!trackPanel.hidden || horizontal) {
        var index = options.indexOf(here);
        var next = options[Math.max(0, Math.min(options.length - 1, index +
          (key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1)))];
        if (next) next.focus();
      } else if (key === 'ArrowUp' && !seek.disabled) seek.focus();
      else playPause.focus();
    }
  }

  function moveInCatalogue(direction, here) {
    var rail = screen.querySelector('.category-options');
    var arrange = screen.querySelector('.arrange-categories');
    var cards = screen.querySelector('.catalogue-cards');
    if (!cards) return false;
    var searchForm = screen.querySelector('.search-form');
    if (searchForm && searchForm.contains(here) && direction === 'ArrowDown') {
      cards.firstElementChild.focus();
      return true;
    }
    var active = rail && (rail.querySelector('[aria-pressed="true"]') || rail.firstElementChild);
    if (rail && (rail.contains(here) || here === arrange)) {
      var target;
      if (direction === 'ArrowUp') {
        target = here === arrange ? nav.querySelector('[aria-current]') : here.previousElementSibling || arrange || nav.querySelector('[aria-current]');
      }
      if (direction === 'ArrowDown') target = here === arrange ? rail.firstElementChild : here.nextElementSibling;
      if (direction === 'ArrowLeft' && here !== arrange) target = arrange;
      if (direction === 'ArrowRight') target = here === arrange ? active : cards.firstElementChild;
      if (target) target.focus();
      return true;
    }
    if (rail && nav.contains(here) && direction === 'ArrowDown') {
      active.focus();
      return true;
    }
    if (here.parentNode !== cards) return false;
    var columns = Number(cards.dataset.columns);
    var index = Array.prototype.indexOf.call(cards.children, here);
    var column = index % columns;
    var next;
    if (direction === 'ArrowLeft') next = column ? cards.children[index - 1] : active;
    if (direction === 'ArrowRight' && column + 1 < columns) next = cards.children[index + 1];
    if (direction === 'ArrowUp') {
      next = index >= columns ? cards.children[index - columns] :
        (searchForm && searchForm.querySelector('button')) || screen.querySelector('.toolbar [aria-current]') || nav.querySelector('[aria-current]');
    }
    if (direction === 'ArrowDown') {
      if (appendCatalogue && index + columns >= cards.children.length) appendCatalogue();
      next = cards.children[index + columns];
      if (!next && index + columns - column < cards.children.length) next = cards.lastElementChild;
    }
    if (next) next.focus();
    return true;
  }

  function move(direction) {
    var controls = Array.prototype.slice.call(document.querySelectorAll('header button, main button:not([disabled]):not([hidden]), main input:not([hidden])'));
    var here = document.activeElement;
    if (moveInCatalogue(direction, here)) return;
    if (controls.indexOf(here) === -1) { if (controls.length) controls[0].focus(); return; }
    var rect = here.getBoundingClientRect();
    var x = rect.left + rect.width / 2;
    var y = rect.top + rect.height / 2;
    var horizontal = direction === 'ArrowLeft' || direction === 'ArrowRight';
    var sign = direction === 'ArrowLeft' || direction === 'ArrowUp' ? -1 : 1;
    var nearest;
    var best = Infinity;
    controls.forEach(function (control) {
      var bounds = control.getBoundingClientRect();
      var dx = bounds.left + bounds.width / 2 - x;
      var dy = bounds.top + bounds.height / 2 - y;
      var main = sign * (horizontal ? dx : dy);
      var cross = Math.abs(horizontal ? dy : dx);
      if (main <= 4) return;
      var score = main + 3 * cross;
      if (score < best) { nearest = control; best = score; }
    });
    if (nearest) nearest.focus();
  }

  document.addEventListener('keydown', function (event) {
    var key = event.key || ({37:'ArrowLeft',38:'ArrowUp',39:'ArrowRight',40:'ArrowDown',13:'Enter',27:'Escape',461:'Escape',10009:'Escape'}[event.keyCode] || '');
    if (!event.key && key) { try { Object.defineProperty(event, 'key', {value:key}); } catch (error) {} }
    if (activeEditor && activeEditor.handle) { activeEditor.handle(event); return; }
    if (activeEditor && (event.keyCode === 65376 || event.keyCode === 65385 ||
        key === 'Enter' || key === 'Escape' || (event.keyCode === 10009 || event.keyCode === 461))) {
      event.preventDefault();
      activeEditor.finish(event.keyCode === 65385, true);
      return;
    }
    if (key === 'Escape' || (event.keyCode === 10009 || event.keyCode === 461)) {
      event.preventDefault();
      if (playing) { if (trackPanel.hidden) stop(); else closeTracks(); }
      else if (view === 'pin') {
        screen.lastElementChild.click();
      } else if (view === 'episodes') itemScreen();
      else if (view === 'category-picker' || view === 'category-order') backToCategories();
      else if (view === 'detail') backToItemList();
      else if (kind === 'settings' && settings && screen.querySelector('form')) settingsScreen();
      else if (kind !== 'home') choose('home');
      else if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen();
      return;
    }
    if (playing) { playbackKeys(event); return; }
    if (view === 'pin' && /^[0-9]$/.test(key)) {
      event.preventDefault();
      var digit = screen.querySelector('[data-digit="' + key + '"]');
      if (digit) digit.click();
    } else if (/^Arrow/.test(key)) {
      var tag = document.activeElement.tagName;
      if (tag === 'INPUT' && (key === 'ArrowLeft' || key === 'ArrowRight')) return;
      event.preventDefault();
      move(key);
    }
  });

  window.addEventListener('pagehide', function () { checkpoint(false); });
  document.addEventListener('visibilitychange', function () { if (document.hidden) checkpoint(false); });

  browse();
}());
